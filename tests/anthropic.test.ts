import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/server/env', () => ({
	env: {
		provider: 'anthropic',
		anthropicKey: 'test-key',
		anthropicWorkspaceId: 'test-workspace',
		modelFast: 'claude-haiku-5-5',
		modelJudge: 'claude-haiku-5-5',
		modelCoach: 'claude-opus-5-6',
		priceFast: '0.1/0.5',
		priceJudge: '0.1/0.5',
		priceCoach: '4/20'
	}
}));

import { complete, LlmUnavailable } from '../src/lib/server/llm/provider';
import { env } from '../src/lib/server/env';

afterEach(() => {
	env.modelFast = 'claude-haiku-5-5';
	env.anthropicWorkspaceId = 'test-workspace';
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const FULL: any[] = [
	{ type: 'message_start', message: { model: 'claude-opus-5-6', usage: { input_tokens: 100, output_tokens: 1 } } },
	{ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
	{ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
	{ type: 'ping' },
	{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '{"a"' } },
	{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: ':1}' } },
	{ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } },
	{ type: 'message_stop' }
];
function mockStream(events: any[]) {
	const m = vi.fn().mockResolvedValue(new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 }));
	vi.stubGlobal('fetch', m);
	return m;
}

describe('Anthropic request compatibility', () => {
	function mockReply() {
		const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
			model: 'claude-haiku-5-5',
			content: [{ type: 'thinking', thinking: 'internal' }, { type: 'text', text: '{"ok":true}' }],
			usage: { input_tokens: 100, output_tokens: 20 }
		}), { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		return fetchMock;
	}

	it('Claude 5 requests carry no sampling settings: quick checks switch thinking off, grading thinks adaptively, and a model that always thinks gets room on top of the reply', async () => {
		let fetchMock = mockReply();
		const result = await complete({ role: 'fast', messages: [{ role: 'user', content: 'Check a word.' }], think: false, temperature: 0.1 });
		let body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.thinking).toEqual({ type: 'disabled' });
		expect(body).not.toHaveProperty('temperature');
		expect(fetchMock.mock.calls[0][1].headers['anthropic-workspace-id']).toBe('test-workspace');
		expect(result.text).toBe('{"ok":true}');
		expect(result.costUsd).toBeCloseTo(0.00002);

		fetchMock = mockReply();
		await complete({ role: 'judge', messages: [{ role: 'user', content: 'Grade a sentence.' }], think: true });
		body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.thinking).toEqual({ type: 'adaptive' });
		expect(body.output_config).toEqual({ effort: 'high' });
		expect(body.max_tokens).toBe(6000);
		expect(body).not.toHaveProperty('temperature');

		env.modelFast = 'claude-opus-5-6'; // never told to stop thinking
		fetchMock = mockReply();
		await complete({ role: 'fast', messages: [{ role: 'user', content: 'Check a word.' }], maxTokens: 800 });
		body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body).not.toHaveProperty('thinking');
		expect(body.output_config).toEqual({ effort: 'medium' });
		expect(body.max_tokens).toBe(8800);
	});

	it('keeps legacy Haiku sampling and explicit output limits', async () => {
		env.modelFast = 'claude-haiku-4-5';
		env.anthropicWorkspaceId = '';
		const fetchMock = mockReply();
		await complete({ role: 'fast', messages: [{ role: 'user', content: 'Check a word.' }], temperature: 0.3, maxTokens: 800 });
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.temperature).toBe(0.3);
		expect(body.max_tokens).toBe(800);
		expect(body).not.toHaveProperty('thinking');
		expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('anthropic-workspace-id');
	});

	it('the coach runs on its own model, at its own price and a higher effort', async () => {
		const fetchMock = mockStream(FULL);
		const r = await complete({ role: 'coach', messages: [{ role: 'user', content: 'Review a day.' }], think: true, maxTokens: 16000 });
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body).toMatchObject({ model: 'claude-opus-5-6', max_tokens: 16000, thinking: { type: 'adaptive' }, output_config: { effort: 'high' } });
		expect(body).not.toHaveProperty('temperature');
		expect(body.stream).toBe(true);
		expect(r).toMatchObject({ text: '{"a":1}', tokensIn: 100, tokensOut: 20, truncated: false });
		expect(r.costUsd).toBeCloseTo((100 * 4 + 20 * 20) / 1e6);
	});

	it('a streamed reply that fails before it starts is an error and may be tried again; cut or failed half-way it is paid for and is no answer', async () => {
		const coach = () => complete({ role: 'coach', messages: [{ role: 'user', content: 'x' }] });
		const failure = { type: 'error', error: { type: 'overloaded_error', message: 'busy' } };
		mockStream([failure]);
		await expect(coach()).rejects.toThrow('overloaded');
		for (const events of [FULL.slice(0, -1), [...FULL.slice(0, 5), failure]]) {
			mockStream(events);
			expect(await coach()).toMatchObject({ truncated: true, tokensIn: 100 });
		}
		// a null count in the stream does not wipe the real one
		mockStream(FULL.map((e) => (e.type === 'message_delta' ? { ...e, usage: { input_tokens: null, output_tokens: 20 } } : e)));
		expect(await coach()).toMatchObject({ tokensIn: 100, tokensOut: 20 });
	});

	it('a reply cut off by the limit is marked, so its cost is kept and its text is not used, and a refusal ends the call, streamed or not', async () => {
		const end = (r: string) => FULL.map((e) => (e.type === 'message_delta' ? { ...e, delta: { stop_reason: r } } : e));
		mockStream(end('max_tokens'));
		expect(await complete({ role: 'coach', messages: [{ role: 'user', content: 'x' }] })).toMatchObject({ truncated: true });
		mockStream(end('refusal'));
		await expect(complete({ role: 'coach', messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(LlmUnavailable);
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"verdict":"wrong"}' }] }), { status: 200 })));
		expect(await complete({ role: 'fast', messages: [{ role: 'user', content: 'x' }] })).toMatchObject({ truncated: true });
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ stop_reason: 'refusal', content: [] }), { status: 200 })));
		await expect(complete({ role: 'judge', messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(LlmUnavailable);
	});
});

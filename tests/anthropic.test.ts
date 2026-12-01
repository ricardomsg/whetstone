import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/server/env', () => ({
	env: {
		provider: 'anthropic',
		anthropicKey: 'test-key',
		anthropicWorkspaceId: 'test-workspace',
		modelFast: 'claude-haiku-5-5',
		modelJudge: 'claude-haiku-5-5',
		modelCoach: 'claude-opus-5-5',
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
	{ type: 'message_start', message: { model: 'claude-opus-5-5', usage: { input_tokens: 100, output_tokens: 1 } } },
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

	it('quick checks disable thinking and omit rejected sampling parameters', async () => {
		const fetchMock = mockReply();
		const result = await complete({ role: 'fast', messages: [{ role: 'user', content: 'Check a word.' }], think: false, temperature: 0.1 });
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.thinking).toEqual({ type: 'disabled' });
		expect(body).not.toHaveProperty('temperature');
		expect(fetchMock.mock.calls[0][1].headers['anthropic-workspace-id']).toBe('test-workspace');
		expect(result.text).toBe('{"ok":true}');
		expect(result.costUsd).toBeCloseTo(0.00002);
	});

	it('the coach runs on its own model, at its own price and a higher effort', async () => {
		const fetchMock = mockStream(FULL);
		const r = await complete({ role: 'coach', messages: [{ role: 'user', content: 'Review a day.' }], think: true, maxTokens: 16000 });
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body).toMatchObject({ model: 'claude-opus-5-5', max_tokens: 16000, thinking: { type: 'adaptive' }, output_config: { effort: 'high' } });
		expect(body).not.toHaveProperty('temperature');
		expect(body.stream).toBe(true);
		expect(r).toMatchObject({ text: '{"a":1}', tokensIn: 100, tokensOut: 20, truncated: false });
		expect(r.costUsd).toBeCloseTo((100 * 4 + 20 * 20) / 1e6);
	});

	it('a streamed reply that fails before it starts is an error, and may be tried again', async () => {
		mockStream([{ type: 'error', error: { type: 'overloaded_error', message: 'busy' } }]);
		await expect(complete({ role: 'coach', messages: [{ role: 'user', content: 'x' }] })).rejects.toThrow('overloaded');
	});

	it.each([['cut', FULL.slice(0, -1)], ['failed', [...FULL.slice(0, 5), { type: 'error', error: { type: 'overloaded_error', message: 'busy' } }]]])('a streamed reply that was %s half-way is paid for, and is no answer', async (_, events) => {
		mockStream(events);
		expect(await complete({ role: 'coach', messages: [{ role: 'user', content: 'x' }] })).toMatchObject({ truncated: true, tokensIn: 100 });
	});

	it('a null count in the stream does not wipe the real one', async () => {
		mockStream(FULL.map((e) => (e.type === 'message_delta' ? { ...e, usage: { input_tokens: null, output_tokens: 20 } } : e)));
		expect(await complete({ role: 'coach', messages: [{ role: 'user', content: 'x' }] })).toMatchObject({ tokensIn: 100, tokensOut: 20 });
	});

	it('a streamed reply says when it hit the limit or refused', async () => {
		const end = (r: string) => FULL.map((e) => (e.type === 'message_delta' ? { ...e, delta: { stop_reason: r } } : e));
		mockStream(end('max_tokens'));
		expect(await complete({ role: 'coach', messages: [{ role: 'user', content: 'x' }] })).toMatchObject({ truncated: true });
		mockStream(end('refusal'));
		await expect(complete({ role: 'coach', messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(LlmUnavailable);
	});

	it('a model that always thinks gets room for it on top of the reply, and is never told to stop thinking', async () => {
		env.modelFast = 'claude-opus-5-5';
		const fetchMock = mockReply();
		await complete({ role: 'fast', messages: [{ role: 'user', content: 'Check a word.' }], maxTokens: 800 });
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body).not.toHaveProperty('thinking');
		expect(body.output_config).toEqual({ effort: 'medium' });
		expect(body.max_tokens).toBe(8800);
	});

	it('a reply cut off by the limit is marked, so its cost is kept and its text is not used', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"verdict":"wrong"}' }] }), { status: 200 })));
		expect(await complete({ role: 'fast', messages: [{ role: 'user', content: 'x' }] })).toMatchObject({ truncated: true });
	});

	it('a refusal ends the call instead of being retried', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ stop_reason: 'refusal', content: [] }), { status: 200 })));
		await expect(complete({ role: 'judge', messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(LlmUnavailable);
	});

	it('grading uses adaptive thinking and leaves enough room for reasoning', async () => {
		const fetchMock = mockReply();
		await complete({ role: 'judge', messages: [{ role: 'user', content: 'Grade a sentence.' }], think: true });
		const body = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(body.thinking).toEqual({ type: 'adaptive' });
		expect(body.output_config).toEqual({ effort: 'high' });
		expect(body.max_tokens).toBe(6000);
		expect(body).not.toHaveProperty('temperature');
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
});

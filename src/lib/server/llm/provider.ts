import { createHash } from 'node:crypto';
import { env } from '../env';

export interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

export type Role = 'fast' | 'judge' | 'coach';

const modelFor = (role: Role) => ({ fast: env.modelFast, judge: env.modelJudge, coach: env.modelCoach })[role];

export interface CompleteRequest {
	role: Role;
	messages: ChatMessage[];
	json?: boolean;
	temperature?: number;
	maxTokens?: number;
	/** Let the model reason before answering. Off for quick checks, on for rubric grading. */
	think?: boolean;
	/** How long to wait for the reply, when the caller can wait longer than a drill does. */
	timeoutMs?: number;
}

export interface CompleteResult {
	text: string;
	provider: string;
	model: string;
	tokensIn: number;
	tokensOut: number;
	costUsd: number;
	promptHash: string;
	truncated?: boolean; // stopped at the token limit: paid for, but not an answer
}

export class LlmUnavailable extends Error {}

function price(role: Role): [number, number] {
	const [i, o] = { fast: env.priceFast, judge: env.priceJudge, coach: env.priceCoach }[role].split('/').map(Number);
	return [i || 0, o || 0];
}

export function hashPrompt(messages: ChatMessage[], model: string): string {
	return createHash('sha256').update(model + '\n' + JSON.stringify(messages)).digest('hex').slice(0, 16);
}

async function openaiCompatible(base: string, key: string, model: string, req: CompleteRequest, provider: string) {
	const body: Record<string, unknown> = {
		model,
		messages: req.messages,
		temperature: req.temperature ?? 0.1,
		max_tokens: req.think ? (req.maxTokens ?? 2000) + 4000 : (req.maxTokens ?? 1200)
	};
	if (req.json) body.response_format = { type: 'json_object' };
	if (provider === 'deepseek' && !req.think) body.thinking = { type: 'disabled' };
	const res = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(req.timeoutMs ?? (req.think ? 180_000 : 60_000))
	});
	if (!res.ok) throw new Error(`${provider} ${res.status}: ${(await res.text()).slice(0, 300)}`);
	const d: any = await res.json();
	return {
		text: d.choices?.[0]?.message?.content ?? '',
		tokensIn: d.usage?.prompt_tokens ?? 0,
		tokensOut: d.usage?.completion_tokens ?? 0,
		model: d.model ?? model
	};
}

/** Puts a streamed reply back together. One that does not end is paid for and is not an answer, so it counts as cut off. */
async function fromStream(res: Response): Promise<any> {
	const blocks: { type: string; text: string }[] = [];
	const d: any = { usage: {} };
	const use = (u: any) => ['input_tokens', 'output_tokens'].forEach((k) => typeof u?.[k] === 'number' && (d.usage[k] = u[k]));
	let failed: unknown = new Error('anthropic: the reply was cut off on the way');
	const event = (line: string) => {
		if (!line.startsWith('data:')) return;
		const e = JSON.parse(line.slice(5));
		if (e.type === 'message_start') {
			d.model = e.message?.model;
			use(e.message?.usage);
		} else if (e.type === 'content_block_start') blocks[e.index] = { type: e.content_block?.type, text: e.content_block?.text ?? '' };
		else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') blocks[e.index].text += e.delta.text;
		else if (e.type === 'message_delta') {
			if (e.delta?.stop_reason) d.stop_reason = e.delta.stop_reason;
			use(e.usage);
		} else if (e.type === 'message_stop') failed = null;
		else if (e.type === 'error') throw new Error(`anthropic ${e.error?.type}: ${String(e.error?.message).slice(0, 200)}`);
	};
	try {
		let rest = '';
		const text = new TextDecoder();
		for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
			const lines = (rest + text.decode(chunk, { stream: true })).split('\n');
			rest = lines.pop()!;
			lines.forEach(event);
		}
		event(rest);
	} catch (e) {
		failed = e;
	}
	// nothing was produced, so it may be tried again
	if (failed && !d.usage.input_tokens) throw failed;
	return { ...d, content: blocks.filter(Boolean), stop_reason: failed ? 'max_tokens' : d.stop_reason };
}

async function anthropic(model: string, req: CompleteRequest) {
	const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
	const messages = req.messages.filter((m) => m.role !== 'system');
	// Claude 5 models reject sampling settings. Only Haiku can turn thinking off; the others always think, and what they
	// think counts towards max_tokens, so the caller's limit is the room for the reply and the thinking gets its own.
	const claude5 = /^claude-[a-z]+-5(?:[.-]|$)/.test(model);
	const alwaysThinks = claude5 && !model.startsWith('claude-haiku-');
	const body: Record<string, unknown> = { model, system, messages, max_tokens: (req.maxTokens ?? (req.think ? 6000 : 2000)) + (req.role !== 'coach' && (alwaysThinks || (claude5 && req.think && req.maxTokens)) ? 8000 : 0) };
	if (claude5) {
		if (req.think) body.thinking = { type: 'adaptive' };
		else if (!alwaysThinks) body.thinking = { type: 'disabled' };
		body.output_config = { effort: req.role === 'coach' || req.think ? 'high' : 'medium' };
	} else {
		body.temperature = req.temperature ?? 0.1;
	}
	// The coach's reply takes minutes: streamed, it is not lost to the 300 s Node waits for a first byte.
	const stream = req.role === 'coach';
	if (stream) body.stream = true;
	const res = await fetch('https://api.anthropic.com/v1/messages', {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-api-key': env.anthropicKey,
			'anthropic-version': '2023-06-01',
			...(env.anthropicWorkspaceId ? { 'anthropic-workspace-id': env.anthropicWorkspaceId } : {})
		},
		body: JSON.stringify(body),
		// a drill waits for a quick check, so it gives up soon; Node's own fetch gives up at 300 s without a byte
		signal: AbortSignal.timeout(req.timeoutMs ?? (stream ? 600_000 : (req.think && req.maxTokens) ? 285_000 : req.think ? 120_000 : 40_000))
	});
	if (!res.ok) throw new Error(`anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
	const d: any = stream ? await fromStream(res) : await res.json();
	// A refusal will be refused again, so it ends the call instead of being retried as an unreadable reply.
	if (d.stop_reason === 'refusal') throw new LlmUnavailable(`${model} declined the request`);
	return {
		text: (d.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join(''),
		tokensIn: d.usage?.input_tokens ?? 0,
		tokensOut: d.usage?.output_tokens ?? 0,
		model: d.model ?? model,
		truncated: d.stop_reason === 'max_tokens'
	};
}

export async function complete(req: CompleteRequest): Promise<CompleteResult> {
	const model = modelFor(req.role);
	const promptHash = hashPrompt(req.messages, model);
	let r: { text: string; tokensIn: number; tokensOut: number; model: string; truncated?: boolean };
	switch (env.provider) {
		case 'deepseek':
			if (!env.deepseekKey) throw new LlmUnavailable('WS_DEEPSEEK_API_KEY is not set');
			r = await openaiCompatible(env.deepseekBase, env.deepseekKey, model, req, 'deepseek');
			break;
		case 'ollama':
			r = await openaiCompatible(env.ollamaBase, '', model, req, 'ollama');
			break;
		case 'anthropic':
			if (!env.anthropicKey) throw new LlmUnavailable('WS_ANTHROPIC_API_KEY is not set');
			r = await anthropic(model, req);
			break;
		default:
			throw new LlmUnavailable('No LLM provider configured');
	}
	const [pi, po] = price(req.role);
	return { ...r, provider: env.provider, promptHash, costUsd: (r.tokensIn * pi + r.tokensOut * po) / 1e6 };
}

/** Pull the first JSON object out of a model reply (tolerates code fences and prose). */
export function extractJson(text: string): unknown {
	const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
	try {
		return JSON.parse(t);
	} catch {
		const s = t.indexOf('{'),
			e = t.lastIndexOf('}');
		if (s >= 0 && e > s) return JSON.parse(t.slice(s, e + 1));
		throw new Error('No JSON object in reply');
	}
}

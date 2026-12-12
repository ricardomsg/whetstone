// A stand-in for the Claude Agent SDK in tests. A real session decides its own tool calls; this one plays a script of
// them through the hooks and tools the app registered, exactly as the real one would: a call the app's check refuses
// is not carried out. Use it with: vi.mock('@anthropic-ai/claude-agent-sdk', () => import('./fake-agent'));
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface Step {
	tool: string; // Read, Grep, Glob, Write, Edit, or mcp__whetstone__<name>
	input: Record<string, unknown>;
}

export interface Call {
	prompt: string;
	options: any;
	results: { tool: string; refused?: string; out?: string }[];
}

export const agent = {
	script: [] as Step[], // what the next sessions do
	text: 'ok', // their last message
	fail: null as null | 'ends early' | 'throws',
	calls: [] as Call[]
};

/** Set what the next sessions do and say. */
export function play(steps: Step[], text = 'ok') {
	Object.assign(agent, { script: steps, text, fail: null });
}

export function reset() {
	Object.assign(agent, { script: [], text: 'ok', fail: null, calls: [] });
}

/** The last session's prompt, parsed. */
export const sent = (i = -1) => JSON.parse(agent.calls.at(i)!.prompt);

export const tool = (name: string, about: string, shape: unknown, handler: (args: unknown, extra: unknown) => Promise<{ content: { text: string }[] }>) => ({ name, about, shape, handler });
export const createSdkMcpServer = (o: { name: string; tools: unknown[] }) => ({ type: 'sdk', name: o.name, tools: o.tools });

export function query({ prompt, options }: { prompt: string; options: any }) {
	const call: Call = { prompt, options, results: [] };
	agent.calls.push(call);
	const { script, text, fail } = agent;
	return (async function* () {
		if (fail === 'throws') throw new Error('down');
		const [pre, post] = [options.hooks.PreToolUse[0].hooks[0], options.hooks.PostToolUse[0].hooks[0]];
		for (const s of script) {
			const d = (await pre({ hook_event_name: 'PreToolUse', tool_name: s.tool, tool_input: s.input })).hookSpecificOutput;
			if (d.permissionDecision !== 'allow') {
				call.results.push({ tool: s.tool, refused: d.permissionDecisionReason });
				continue;
			}
			let out = '';
			const file = typeof s.input.file_path === 'string' ? resolve(options.cwd, s.input.file_path) : '';
			if (s.tool === 'Write' || s.tool === 'Edit') {
				mkdirSync(dirname(file), { recursive: true });
				const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
				writeFileSync(file, s.tool === 'Write' ? String(s.input.content) : s.input.old_string ? before.replace(String(s.input.old_string), () => String(s.input.new_string)) : String(s.input.new_string));
			} else if (s.tool === 'Read') out = readFileSync(file, 'utf8');
			else if (s.tool.startsWith('mcp__')) {
				const [, server, ...name] = s.tool.split('__');
				const t = options.mcpServers[server].tools.find((x: { name: string }) => x.name === name.join('__'));
				out = (await t.handler(s.input, {})).content[0].text;
			}
			await post({ hook_event_name: 'PostToolUse', tool_name: s.tool, tool_input: s.input });
			call.results.push({ tool: s.tool, out });
		}
		const modelUsage = { m: { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } };
		if (fail === 'ends early') yield { type: 'result', subtype: 'error_max_turns', is_error: true, total_cost_usd: 0.01, modelUsage };
		else yield { type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.01, modelUsage };
	})();
}

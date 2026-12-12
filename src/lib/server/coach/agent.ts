// A coach session: a real agent (the Claude Agent SDK, which runs Claude Code) started in the coach's own folder. It
// is given the AGENTS.md kept there and its notes, opens the journal and the app's own documentation with file tools,
// and writes its notes itself. Every call it makes is checked first by check(), in this process: what it may read is
// decided by core/agent.ts, what it may write by core/notes.ts, and what it may ask of the app by the tools it is given.
// The chat and the nightly review are both such a session, and nothing of what one reads or says is kept on disk.
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { z } from 'zod';
import { createSdkMcpServer, query, tool, type HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { db, schema } from '../db';
import { env } from '../env';
import { localDate } from '../dates';
import { featureEnabled } from '../settings';
import { journalAvailable } from '../journal/store';
import { newId } from '$lib/core/ids';
import { refuseRead, refuseSearch, safePattern, type Roots } from '$lib/core/agent';
import { refuseNote } from '$lib/core/notes';
import { coachFolder, noteNames, NOTES } from './notes';
import { wordsAvailable } from './words';

const SERVER = 'whetstone';
const FILE_TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'Write'];

/** Something the session may ask of the app. What "run" returns is what the session is told. */
export interface Tool {
	name: string;
	about: string;
	shape: z.ZodRawShape;
	run: (args: Record<string, unknown>) => unknown;
}

export interface Opts {
	run: 'chat' | 'night';
	feature: 'chat' | 'coach-daily';
	brief: (r: Roots) => string;
	prompt: string;
	tools: Tool[];
	day: string; // the day whose log it may write
	gives?: (text: string) => boolean; // whether a line of a note gives something away
	notesClosed?: () => string | null; // why the notes may not be written yet
	opened?: { own: boolean }; // set once the session has opened the journal or the collected texts
	minutes: number;
	turns: number;
	effort: 'medium' | 'high';
	budgetUsd: number;
}

export interface Outcome {
	finished: boolean; // false when it broke off: what its tools did before that stands
	text: string; // its last message: empty when it did not finish
	noted: string[]; // the files of notes it changed, by name
}

/** A path with every link in it followed, also when its last parts do not exist yet. */
function real(p: string): string {
	try {
		return realpathSync(p);
	} catch {
		return dirname(p) === p ? p : join(real(dirname(p)), basename(p));
	}
}

/** The folders a session may open, as they really are on disk. Throws when the coach's folder cannot be used. */
export function roots(): Roots {
	const { dir } = coachFolder();
	return { coach: real(dir), journal: env.journalDir && journalAvailable() ? real(env.journalDir) : null, words: wordsAvailable() ? real(env.ownWordsDir) : null, app: real(env.appDir) };
}

/** Why no session can run here, or null when one can. */
export function unready(): string | null {
	if (env.provider !== 'anthropic' || !env.anthropicKey) return 'The coach runs as an agent session, which needs an Anthropic key (WS_LLM_PROVIDER=anthropic and WS_ANTHROPIC_API_KEY).';
	try {
		roots();
	} catch {
		return "The coach's folder cannot be used.";
	}
	return null;
}

type Checked = Pick<Opts, 'run' | 'day' | 'gives' | 'notesClosed' | 'tools'>;

/**
 * Whether a call may go ahead: "why" is the reason it is refused, and "path" the file or folder it would touch, as it
 * really is on disk. The path is taken as written: Claude Code trims a search path and expands "~" after this check,
 * so one that would change by that is refused, and a search is then run on the path that was checked.
 */
function check(o: Checked, r: Roots, name: string, input: Record<string, unknown>): { why: string | null; path?: string } {
	const at = (p: unknown) => (typeof p === 'string' && p && p === p.trim() && !p.startsWith('~') ? real(resolve(r.coach, p)) : null);
	switch (name) {
		case 'Read': {
			const path = at(input.file_path);
			return path ? { why: refuseRead(path, r), path } : { why: 'Which file? Give its path plainly.' };
		}
		case 'Grep':
		case 'Glob': {
			if (name === 'Glob' && !safePattern(input.pattern)) return { why: 'Give the folder in "path" and a pattern relative to it.' };
			const path = input.path == null ? r.coach : at(input.path);
			return path ? { why: refuseSearch(name, path, r), path } : { why: 'Which folder? Give its path plainly, with no "~" and no space around it.' };
		}
		case 'Write':
		case 'Edit': {
			const path = at(input.file_path);
			const notes = join(r.coach, NOTES);
			if (!path || !path.startsWith(`${notes}/`)) return { why: 'You write only your notes: the files in Notes/ of your folder.' };
			const closed = o.notesClosed?.();
			if (closed) return { why: closed };
			if (existsSync(path) && !lstatSync(path).isFile()) return { why: 'That is not a file.' };
			const before = existsSync(path) ? readFileSync(path, 'utf8') : null;
			let after: string;
			if (name === 'Write') after = String(input.content ?? '');
			else {
				const [from, to] = [String(input.old_string ?? ''), String(input.new_string ?? '')];
				// only an edit whose result is known here goes through
				if (!from) {
					if (before) return { why: 'Give the text to replace, or write the file whole.' };
					after = to;
				} else if (!before?.includes(from)) return { why: 'That text is not in the file as it stands: read the file again.' };
				else after = input.replace_all === true ? before.split(from).join(to) : before.replace(from, () => to);
			}
			return { why: refuseNote(path.slice(notes.length + 1), before, after, { run: o.run, day: o.day, files: noteNames(notes).length, gives: o.gives }), path };
		}
		default:
			return { why: o.tools.some((t) => name === `mcp__${SERVER}__${t.name}`) ? null : 'There is no such tool in this session.' };
	}
}

/** Why a call is refused, or null when it may go ahead. Exported for tests. */
export const refuse = (o: Checked, r: Roots, name: string, input: Record<string, unknown>): string | null => check(o, r, name, input).why;

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/**
 * Run one session to its end. Null when none can run: the feature is off, or there is no key or no folder. A session
 * that ends has its use counted; nothing else of it is kept.
 */
export async function session(o: Opts): Promise<Outcome | null> {
	if (!featureEnabled(o.feature) || unready()) return null;
	const r = roots();
	const notes = join(r.coach, NOTES);
	const noted = new Set<string>();
	const own = (p: string) => (!!r.words && (p === r.words || p.startsWith(`${r.words}/`))) || (!!r.journal && (p === r.journal || p.startsWith(`${r.journal}/`)) && !p.startsWith(`${r.coach}/`) && p !== r.coach);
	const pre: HookCallback = async (input) => {
		const i = input as { tool_name?: string; tool_input?: unknown };
		const [name, args] = [String(i.tool_name), obj(i.tool_input)];
		let c: ReturnType<typeof check>;
		try {
			c = check(o, r, name, args);
		} catch (e) {
			console.error('a coach session call could not be checked', e);
			c = { why: 'That could not be checked, so it was not done.' };
		}
		if (c.why) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: c.why } };
		const search = name === 'Grep' || name === 'Glob';
		// what it read from here on may hold someone else's words: the caller can hold back what such words must not set off
		if (o.opened && c.path && (search || name === 'Read') && own(c.path)) o.opened.own = true;
		return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Checked by the app.', ...(search ? { updatedInput: { ...args, path: c.path } } : {}) } };
	};
	const post: HookCallback = async (input) => {
		const i = input as { tool_name?: string; tool_input?: unknown };
		const p = obj(i.tool_input).file_path;
		if ((i.tool_name === 'Write' || i.tool_name === 'Edit') && typeof p === 'string') noted.add(real(resolve(r.coach, p)).slice(notes.length + 1).replace(/\.md$/, ''));
		return {};
	};
	const server = createSdkMcpServer({
		name: SERVER,
		version: '1.0.0',
		tools: o.tools.map((t) =>
			tool(t.name, t.about, t.shape, async (args) => {
				let out: unknown;
				try {
					out = await t.run(args as Record<string, unknown>);
				} catch (e) {
					console.error(`coach session tool ${t.name} failed`, e);
					out = 'That could not be done.';
				}
				return { content: [{ type: 'text' as const, text: typeof out === 'string' ? out : (JSON.stringify(out) ?? 'null') }] };
			})
		)
	});
	// Its own settings folder, thrown away afterwards, and only the variables it needs: no token or hash of the app's.
	const config = mkdtempSync(join(tmpdir(), 'ws-coach-'));
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), o.minutes * 60_000);
	let said = '';
	let text = '';
	let finished = false;
	try {
		const q = query({
			prompt: o.prompt,
			options: {
				cwd: r.coach,
				model: env.modelCoach,
				systemPrompt: `${o.brief(r)}\n\nAGENTS.md, as it stands in your folder:\n\n${agentsMd(r.coach)}`,
				// Nothing is loaded from the folder by Claude Code itself: no settings that could run a command or lift a
				// rule, and no CLAUDE.md of a folder above. The folder is synced from other machines.
				settingSources: [],
				strictMcpConfig: true,
				tools: FILE_TOOLS,
				mcpServers: { [SERVER]: server },
				hooks: { PreToolUse: [{ hooks: [pre], onFailure: 'block' }], PostToolUse: [{ hooks: [post] }] },
				// whatever the check above did not decide is refused
				canUseTool: async () => ({ behavior: 'deny', message: 'That is not allowed in this session.' }),
				permissionMode: 'default',
				persistSession: false,
				// the prompt is put together by the app: nothing in it names a file to attach or a command to run
				verbatimPrompts: true,
				maxTurns: o.turns,
				maxBudgetUsd: o.budgetUsd,
				effort: o.effort,
				abortController: abort,
				stderr: (d) => void (said = (said + d).slice(-2000)),
				env: {
					PATH: process.env.PATH,
					HOME: process.env.HOME || config,
					TZ: env.timezone,
					ANTHROPIC_API_KEY: env.anthropicKey,
					...(env.anthropicWorkspaceId ? { ANTHROPIC_CUSTOM_HEADERS: `anthropic-workspace-id: ${env.anthropicWorkspaceId}` } : {}),
					CLAUDE_CONFIG_DIR: config,
					CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
					DISABLE_AUTOUPDATER: '1',
					CLAUDE_AGENT_SDK_CLIENT_APP: 'whetstone'
				}
			}
		});
		for await (const m of q) {
			if (m.type !== 'result') continue;
			const used = Object.values(m.modelUsage ?? {});
			const sum = (f: (u: (typeof used)[number]) => number) => used.reduce((n, u) => n + (f(u) || 0), 0);
			db.insert(schema.llmUsage)
				.values({ id: newId('u'), date: localDate(), feature: o.feature, provider: 'anthropic', model: env.modelCoach, tokensIn: sum((u) => u.inputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens), tokensOut: sum((u) => u.outputTokens), costUsd: m.total_cost_usd ?? 0 })
				.run();
			if (m.subtype === 'success' && !m.is_error) {
				finished = true;
				text = m.result.trim();
			} else console.error(`coach session (${o.run}) ended early: ${m.subtype}`);
		}
	} catch (e) {
		console.error(`coach session (${o.run}) failed`, abort.signal.aborted ? `after ${o.minutes} minutes` : e, said);
	} finally {
		clearTimeout(timer);
		rmSync(config, { recursive: true, force: true });
	}
	return { finished, text, noted: [...noted] };
}

/** The instructions kept in the coach's folder, which the owner may have changed: read fresh for every session. */
function agentsMd(dir: string): string {
	const p = join(dir, 'AGENTS.md');
	return existsSync(p) && lstatSync(p).isFile() ? readFileSync(p, 'utf8').slice(0, 40_000) : '(the file is missing)';
}

// Every text here is invented.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { agent, play, reset } from './fake-agent';

vi.mock('@anthropic-ai/claude-agent-sdk', () => import('./fake-agent'));

import { env } from '../src/lib/server/env';
import { db, schema } from '../src/lib/server/db';
import { refuse, roots, session, unready } from '../src/lib/server/coach/agent';
import { say, settled } from '../src/lib/server/chat';
import { FILE_MAX, FILES_MAX, LOG_MAX } from '../src/lib/core/notes';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'ws-agent-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const DAY = '2026-01-02';
const REVIEW = '2026-01-03.md';
const at = (p: string) => join(root, p);
const app = (p: string) => join(env.appDir, p);
const coach = at('journal/Whetstone/Coach');

beforeEach(() => {
	reset();
	rmSync(root, { recursive: true, force: true });
	for (const d of ['journal/Journal', 'words', 'data', 'outside']) mkdirSync(at(d), { recursive: true });
	writeFileSync(at('outside/secret.md'), 'x');
	Object.assign(env, { journalDir: at('journal'), ownWordsDir: at('words'), dataDir: at('data'), provider: 'anthropic', anthropicKey: 'k', apiToken: '', passphraseHash: '' });
	for (const t of [schema.chatMessage, schema.feedback, schema.llmUsage]) db.delete(t).run();
});

describe('a coach session', () => {
	const no = (tool: string, input: Record<string, unknown>) => refuse({ run: 'chat', day: DAY, tools: [] }, roots(), tool, input);

	it('reads its own folder except a review, the journal, the collected texts, and of the app only the documentation and the code, and follows no link out of them', () => {
		const read = (file_path: unknown) => no('Read', { file_path });
		symlinkSync(at('outside/secret.md'), at('journal/Journal/Linked.md'));
		for (const p of ['AGENTS.md', 'Notes/Student.md', `Notes/Log/${DAY}.md`, '2026-01-03 exercises.md', at('journal/Journal/2026/26.01/A walk.md'), at('journal/About me.md'), at(`words/${DAY}.box.json`), app('README.md'), app('docs/usage.md'), app('src/lib/core/chat.ts'), app('rubrics/c2-recall.v1.yaml')]) expect(read(p), p).toBeNull();
		// a copy of a review left by a sync or an editor, and the folders a sync tool keeps old versions in
		for (const p of ['2026-01-03.sync-conflict-20260104-101500-ABCDEFG.md', '2026-01-03 (1).md', '2026-01-03.md.bak', at('journal/.stversions/Whetstone/Coach/2026-01-03.md'), at('journal/Journal/.trash/Old.md')]) expect(read(p), p).toBeTruthy();
		for (const p of [REVIEW, join(coach, REVIEW), at('journal/Journal/Linked.md'), at('outside/secret.md'), '../../../outside/secret.md', at('data/whetstone.db'), app('data/whetstone.db'), app('seed/items/a1.en.json'), app('seed/README.md'), app('.env'), app('package.json'), app('src/lib/server/db/migrations/meta/0000_snapshot.json'), '/etc/passwd', '', undefined]) expect(read(p), String(p)).toBeTruthy();
	});

	it('searches the contents of no folder that holds the reviews, lists names wherever it may read, and takes no pattern that leads out of a folder', () => {
		const grep = (path?: string) => no('Grep', { pattern: 'x', ...(path == null ? {} : { path }) });
		const glob = (path?: string, pattern: unknown = '**/*.md') => no('Glob', { pattern, ...(path == null ? {} : { path }) });
		for (const p of ['Notes', 'Notes/Student.md', 'AGENTS.md', at('journal/Journal'), at('words'), app('src'), app('docs/usage.md')]) expect(grep(p), p).toBeNull();
		for (const p of [undefined, '.', REVIEW, at('journal'), at('journal/Whetstone'), root, env.appDir, app('seed'), app('.env'), at('data'), at('outside')]) expect(grep(p), String(p)).toBeTruthy();
		// Claude Code trims a search path and expands "~" after the check, so a path that would change by that is not taken
		for (const p of [` ${coach}`, `${coach} `, ' Notes', '~', '~/Notes']) expect(grep(p) && glob(p), `"${p}"`).toBeTruthy();
		for (const p of [undefined, 'Notes', at('journal'), at('journal/Whetstone'), at('words'), app('src')]) expect(glob(p), String(p)).toBeNull();
		for (const p of [root, env.appDir, app('seed'), at('data'), at('outside')]) expect(glob(p), p).toBeTruthy();
		expect(grep(at('journal/.stversions')) && glob(at('journal/.obsidian'))).toBeTruthy();
		for (const pattern of ['/etc/*', '~/*', '../*.md', 'Notes/../../*.md', '{..,x}/*', '{/etc,x}/*', '', null]) expect(glob(undefined, pattern), String(pattern)).toBeTruthy();
	});

	it('writes only files of notes: by name, the log of its own day and only at its end, within the size and the number allowed, in plain lines, and only an edit whose result is known', () => {
		const notes = join(roots().coach, 'Notes');
		const write = (file_path: string, content = '- 2026-01-02: Compression drills land well\n') => no('Write', { file_path, content });
		const edit = (file_path: string, old_string: string, new_string: string) => no('Edit', { file_path, old_string, new_string });
		symlinkSync(at('outside/secret.md'), join(notes, 'Linked.md'));
		for (const p of ['Notes/Teaching.md', 'Notes/Reading habits.md', `Notes/Log/${DAY}.md`]) expect(write(p), p).toBeNull();
		for (const p of ['AGENTS.md', 'CLAUDE.md', '.claude/settings.json', REVIEW, 'Notes/../AGENTS.md', 'Notes/README.md', 'Notes/teaching.md', 'Notes/Teaching.txt', 'Notes/Log.md', 'Notes/Sub/Teaching.md', 'Notes/Linked.md', 'Notes/Log/2026-01-01.md', 'Notes/Log/today.md', at('journal/Journal/Entry.md'), at('outside/secret.md'), app('docs/usage.md'), '']) expect(write(p), p).toBeTruthy();
		// the log
		const log = `# ${DAY}\n\n- 09:00: Asked for harder sentences\n`;
		writeFileSync(join(notes, `Log/${DAY}.md`), log);
		expect(write(`Notes/Log/${DAY}.md`, `${log}- 10:00: Tired today\n`)).toBeNull();
		expect(write(`Notes/Log/${DAY}.md`, '- 10:00: Tired today\n')).toBeTruthy();
		expect(edit(`Notes/Log/${DAY}.md`, 'harder', 'easier')).toBeTruthy();
		expect(write(`Notes/Log/${DAY}.md`, log + '- x\n'.repeat(LOG_MAX / 4))).toBeTruthy();
		// the size of a file: one the owner made longer than that may still be trimmed, never grown
		expect(write('Notes/Teaching.md', '- x\n'.repeat(FILE_MAX / 4 + 1))).toBeTruthy();
		writeFileSync(join(notes, 'Student.md'), `# Student\n\n${'A paragraph of my own. '.repeat(400)}\n\n- Likes blunt feedback\n`);
		expect(edit('Notes/Student.md', 'Likes blunt feedback', 'Likes it blunt')).toBeNull();
		expect(edit('Notes/Student.md', 'Likes blunt feedback', 'Likes blunt feedback, in few words')).toBeTruthy();
		// nothing a note app would load, run or follow
		for (const bad of ['<img src=x>', '![[Another note]]', '[[Another note]]', '[x](obsidian:open)', '`= this.file.name`', '<% tp.file.title %>', '```js', '~~~', 'see https://example.test/a', 'www.example.test']) expect(write('Notes/Teaching.md', `- 2026-01-02: ${bad}\n`), bad).toBeTruthy();
		// an edit
		writeFileSync(join(notes, 'Goals.md'), '# Goals\n\n- Shorter openings\n');
		expect(edit('Notes/Goals.md', 'Shorter openings', 'Openings under twelve words')).toBeNull();
		expect(edit('Notes/Goals.md', 'Never written', 'Openings under twelve words')).toBeTruthy();
		expect(edit('Notes/Goals.md', '', 'Openings under twelve words')).toBeTruthy();
		// how many files
		for (let i = 6; i < FILES_MAX; i++) writeFileSync(join(notes, `Extra ${i}.md`), '# x\n');
		expect(write('Notes/Reading habits.md')).toBeTruthy();
		expect(write('Notes/Teaching.md')).toBeNull();
		expect(write(`Notes/Log/${DAY}.md`, `${log}- 10:00: Tired today\n`)).toBeNull();
	});

	it('has no tool but the ones it was given', async () => {
		play([{ tool: 'Bash', input: { command: 'ls' } }, { tool: 'WebFetch', input: { url: 'https://example.test/' } }, { tool: 'mcp__whetstone__submit_review', input: { summary: 'Fine.' } }, { tool: 'mcp__other__look', input: { what: 'today' } }, { tool: 'mcp__whetstone__look', input: { what: 'today' } }]);
		say('what is planned today?', '/');
		await settled();
		expect(agent.calls[0].results.map((r) => !!r.refused)).toEqual([true, true, true, true, false]);
		expect(await agent.calls[0].options.canUseTool()).toMatchObject({ behavior: 'deny' });
	});

	it('starts in the coach\'s folder with the file tools, its AGENTS.md and no settings from any folder, keeps nothing of itself, and is given only the variables it needs', async () => {
		Object.assign(env, { apiToken: 'APITOKEN', passphraseHash: 'PASSHASH' });
		say('how am I doing?', '/dashboard');
		await settled();
		const o = agent.calls[0].options;
		expect(o).toMatchObject({ cwd: coach, tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write'], settingSources: [], strictMcpConfig: true, permissionMode: 'default', persistSession: false, verbatimPrompts: true });
		expect(o.systemPrompt).toContain(readFileSync(join(coach, 'AGENTS.md'), 'utf8'));
		expect(o.env.ANTHROPIC_API_KEY).toBe('k');
		expect(Object.keys(o.env).filter((k) => k.startsWith('WS_'))).toEqual([]);
		expect(JSON.stringify(o.env)).not.toMatch(/APITOKEN|PASSHASH/);
		expect(existsSync(o.env.CLAUDE_CONFIG_DIR)).toBe(false);
	});

	it('does not start without an Anthropic key, nor in a folder that is a link', async () => {
		const opts = { run: 'chat' as const, feature: 'chat' as const, brief: () => 'b', prompt: '{}', tools: [], day: DAY, minutes: 1, turns: 1, effort: 'medium' as const, budgetUsd: 1 };
		const blocked = async (why: string) => {
			expect(unready(), why).toBeTruthy();
			expect(await session(opts), why).toBeNull();
		};
		env.anthropicKey = '';
		await blocked('no key');
		Object.assign(env, { anthropicKey: 'k', provider: 'deepseek' });
		await blocked('another provider');
		env.provider = 'anthropic';
		expect(agent.calls).toEqual([]);
		expect(unready()).toBeNull();
		expect(await session(opts)).toEqual({ finished: true, text: 'ok', noted: [] });
		rmSync(coach, { recursive: true });
		symlinkSync(at('outside'), coach);
		await blocked('the folder is a link');
	});
});

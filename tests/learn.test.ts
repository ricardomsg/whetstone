// Every topic, note and conversation here is invented. T3 Code is played by tests/fake-t3.mjs, behind the real bridge.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { eq } from 'drizzle-orm';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { arrivedIn, carryOnMessage, draftOf, folderFor, isFolder, parseProgress, pieces, reached, readDraft, withQuote } from '../src/lib/core/learn';
import { renderMarkdown } from '../src/lib/core/markdown';
import { env } from '../src/lib/server/env';
import { db, schema } from '../src/lib/server/db';
import { asText, attach, check, fresh, handed, listTopics, newTopic, overview, resend, retry, say, sync, view } from '../src/lib/server/learn';
import { getSettings, saveSettings } from '../src/lib/server/settings';
import { GET as api, POST as postApi } from '../src/routes/api/learn/+server';

// a plain script without types, so the type checker is kept out of it
const { createBridge, listen, readConfig, resolveCli } = (await import(/* @vite-ignore */ resolve('cli/learn/bridge.mjs'))) as any;

const { saveTopic } = (await import(/* @vite-ignore */ resolve('cli/learn/transcripts.mjs'))) as any;

const PROGRESS = `---
topic: Sourdough bread
status: active
target: 4
updated: 2026-03-02
skills:
  - name: Feeding a starter
    level: 4
  - name: Reading the dough
    level: 1
current: Reading the dough
question: "The dough doubled in two hours: what does that tell you?"
---

> [!info] AI-written
`;

describe('Progress.md', () => {
	it('gives the skill map, and how far it is to the target', () => {
		const p = parseProgress(PROGRESS);
		if (typeof p === 'string') throw new Error(p);
		expect(p).toMatchObject({ topic: 'Sourdough bread', status: 'active', target: 4, updated: '2026-03-02', current: 'Reading the dough', question: 'The dough doubled in two hours: what does that tell you?' });
		expect(p.skills).toEqual([{ name: 'Feeding a starter', level: 4 }, { name: 'Reading the dough', level: 1 }]);
		expect(reached(p)).toBe(63);
		expect(reached({ target: 3, skills: [{ name: 'a', level: 5 }, { name: 'b', level: 0 }] })).toBe(50); // no credit above the target
		expect(reached({ target: 4, skills: [] })).toBe(0);
	});

	it('says what is wrong with front matter it cannot use, and never throws', () => {
		expect(parseProgress('# Only a page')).toMatch(/does not start with front matter/);
		expect(parseProgress('---\ntopic: "unclosed\nskills: [\n---\n')).toMatch(/not valid YAML/);
		expect(parseProgress('---\n- a\n- b\n---\n')).toMatch(/not a list of keys/);
		expect(parseProgress('---\nskills: many\n---\n')).toMatch(/"skills" is not a list/);
		expect(parseProgress('---\nskills:\n  - name: Kneading\n    level: high\n---\n')).toMatch(/skill 1 needs a name and a level/);
		expect(parseProgress('---\na: &a [x]\nskills: *a\n---\n')).toEqual(expect.any(String));
		expect(parseProgress('---\r\nskills:\r\nstatus: odd\r\nquestion:\r\n---\r\n')).toMatchObject({ skills: [], status: 'active', target: 5, question: null, current: null });
	});
});

describe('names and messages', () => {
	it('makes a plain folder name of a title, and takes no other kind', () => {
		expect(folderFor('  Tides: why / when?  ')).toBe('Tides why when');
		expect(folderFor('../../etc')).toBe('etc');
		expect(folderFor('Fermentação')).toBe('Fermentação');
		expect(folderFor('???')).toBe('');
		for (const f of ['..', '.', '.hidden', 'a/b', 'a\\b', '', ' a', 'a\0b', 7, null]) expect(isFolder(f), String(f)).toBe(false);
		expect(isFolder('Tides why when')).toBe(true);
	});

	it('adds a selection to the draft as a quote, and shows quotes as quotes', () => {
		expect(withQuote('', ' two hours \n\n is fast ')).toBe('> two hours\n> is fast\n\n');
		expect(withQuote('First.\n', 'x')).toBe('First.\n\n> x\n\n');
		expect(withQuote('Kept', '  ')).toBe('Kept');
		expect(pieces('> two hours\n> is fast\n\nWhy?\nReally?')).toEqual([{ quote: true, text: 'two hours\nis fast' }, { quote: false, text: 'Why?\nReally?' }]);
	});
});

describe('a draft', () => {
	it('gets its key when it is typed or restored, keeps it for the same words and gets another for others', () => {
		const a = draftOf(readDraft(null), 'Is it ready?');
		expect(a.key).toMatch(/^[\w-]{8,60}$/);
		expect(draftOf(a, ' Is it ready? ').key).toBe(a.key);
		expect(draftOf(a, 'Is it ready now?').key).not.toBe(a.key);
		// through the storage and back, as a reload or a second tab does
		expect(readDraft(JSON.stringify(a))).toMatchObject(a);
		// posted without an answer, changed, and changed back: the same message
		const posted = { ...a, posted: { text: a.text, key: a.key } };
		expect(draftOf(readDraft(JSON.stringify(draftOf(posted, 'Is it'))), 'Is it ready?').key).toBe(a.key);
	});

	it('is read from any storage, and one with text is never without a key', () => {
		for (const raw of [JSON.stringify({ text: 'Is it ready?', key: '' }), JSON.stringify({ text: 'Is it ready?' })]) expect(readDraft(raw), raw).toMatchObject({ text: 'Is it ready?', key: expect.stringMatching(/^[\w-]{8,60}$/) });
		for (const raw of [null, '', '{', '7', 'null', '{"text":5}']) expect(readDraft(raw), String(raw)).toMatchObject({ text: '', key: '' });
	});
});

describe('looking for a message', () => {
	const said = (runId: string, text: string) => ({ role: 'user', runId, text });
	const m = { body: 'yes', runId: null, afterRun: 'r1' };
	it('takes only the exact words, after the run the thread ended with, in a run nobody knows', () => {
		const messages = [said('r0', 'yes'), said('r1', 'yes'), said('r2', 'yes, but'), said('r3', 'yes'), said('r4', ' yes ')];
		expect(arrivedIn({ whole: true, messages }, m, new Set())).toBe('r3');
		expect(arrivedIn({ whole: true, messages }, m, new Set(['r3']))).toBe('r4');
		expect(arrivedIn({ whole: true, messages: messages.slice(0, 3) }, m, new Set())).toBeNull();
	});
	it('says when it cannot tell', () => {
		expect(arrivedIn({ whole: false, messages: [said('r2', 'no')] }, m, new Set())).toBeUndefined(); // not far enough back
		expect(arrivedIn({ whole: true, messages: [said('r0', 'yes')] }, m, new Set())).toBeNull(); // the run it came after is gone
	});
});

describe('a reply', () => {
	const html = (md: string) => renderMarkdown(md, () => null, true);
	it('shows code, tables, powers and web links', () => {
		expect(html('```js\na < b && **c**\n```\nafter')).toBe('<pre><code>a &lt; b &amp;&amp; **c**</code></pre>\n<p>after</p>');
		expect(html('text\n```\nx')).toContain('<pre><code>x</code></pre>');
		expect(html('| a | b |\n|---|---|\n| 2^10 | `x^2` |')).toContain('<sup>10</sup></td><td><code>x^2</code></td>');
		expect(html('2^0.9 and 2^(7/8).')).toBe('<p>2<span class="sr-only">^</span><sup>0.9</sup> and 2<span class="sr-only">^(</span><sup>7/8</sup><span class="sr-only">)</span>.</p>');
		expect(html('m<sup>3</sup> and H<sub>2</sub>O')).toContain('<sup>3</sup> and H<span class="sr-only">_</span><sub>2</sub>O');
		expect(html('[a **page**](https://example.org/a_(b)?x=1&y=2)')).toBe('<p><a href="https://example.org/a_(b)?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">a <strong>page</strong></a></p>');
		expect(html('See https://example.org/a.')).toContain('>https://example.org/a</a>.');
		expect(html('4*3*2 is 24, *really*')).toBe('<p>4*3*2 is 24, <em>really</em></p>');
		expect(html('> [!note] Remember\n\n---')).toBe('<blockquote>Remember</blockquote>\n<hr>');
	});

	it('keeps a bar that is escaped inside a table cell, as in a link with a label', () => {
		expect(renderMarkdown('| When |\n|---|\n| [[Page#Me · 10:00\\|1 July]] |', () => null, true)).toContain('<tbody><tr><td>1 July</td></tr></tbody>');
		// two are a backslash and then the end of the cell
		expect(renderMarkdown('| a | b |\n|---|---|\n| c\\\\| d |', () => null, true).match(/<td>/g)).toHaveLength(2);
	});

	it('lets nothing in it become markup or a script', () => {
		for (const md of ['<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', '[x](data:text/html,<script>1</script>)', '<sup onclick="x">1</sup>', '`<script>`', '```\n</code><script>\n```', '[<script>x</script>](https://example.org)', '[x](https://example.org/"onmouseover="alert(1))', 'https://example.org/"onmouseover="x', 'x^{<script>}', '\0' + '0\0<b>', '# <script>', '| <script> |'])
			expect(html(md).replace(/<\/?(p|br|a|sup|sub|code|pre|h2|table|thead|tbody|tr|th|td|strong|em)>|<span class="sr-only">[\^_]?[()]?<\/span>|<a href="https:\/\/example\.org[^"<>]*" target="_blank" rel="noopener noreferrer">/g, ''), md).not.toMatch(/[<>]/);
	});

	it('leaves other pages as they were: only a rich text has web links', () => {
		expect(renderMarkdown('[a](https://example.org) 2^3')).toBe('<p>[a](https://example.org) 2^3</p>');
	});
});

// ---------- with the bridge and a fake T3 Code ----------

const root = mkdtempSync(join(tmpdir(), 'ws-learn-'));
const state = join(root, 't3.json');
const dir = join(root, 'topics');
const sock = join(root, 'b.sock');
const TOKEN = 'x'.repeat(40);
const PROJECT = 'project-1';
const cfg = { WS_LEARN_LISTEN: `unix:${sock}`, WS_LEARN_TOKEN: TOKEN, WS_LEARN_PROJECT: PROJECT, WS_LEARN_T3: resolve('tests/fake-t3.mjs'), WS_LEARN_PROVIDER: 'claudeAgent', WS_LEARN_MODEL: 'some-model', WS_LEARN_EFFORT: 'medium' };
let server: Server;

const t3 = () => JSON.parse(readFileSync(state, 'utf8'));
const set = (patch: object) => writeFileSync(state, JSON.stringify({ ...t3(), ...patch }));
const calls = (cmd?: string): string[][] => (existsSync(`${state}.calls`) ? readFileSync(`${state}.calls`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => !cmd || c[1] === cmd) : []);
const restartBridge = async () => {
	await new Promise((r) => (server.close(r), server.closeAllConnections()));
	server = await listen(createBridge(readConfig(cfg)), cfg.WS_LEARN_LISTEN);
};
const thread = (id: string, said: string, reply: string, projectId = PROJECT) => ({ threadId: id, projectId, title: 'Old', createdAt: '2026-03-01T10:00:00Z', runs: [{ id: `run:${id}:1`, at: 0, delay: 0, said, reply }] });
/** Let what T3 Code took in "late" be seen, and let it work normally again. */
const reveal = () => {
	const s = t3();
	for (const t of s.threads) for (const r of t.runs) delete r.hidden;
	writeFileSync(state, JSON.stringify({ ...s, mode: undefined }));
};
const refused = (status: number, message?: RegExp) => expect.objectContaining({ status, ...(message ? { body: { message: expect.stringMatching(message) } } : {}) });
/** Hand over what is waiting, then fetch what came back. */
const settle = async (folder: string) => (await handed(), await sync(folder), view(folder));
const lines = (folder: string) => view(folder).messages.map((m) => [m.role, m.state, m.text || m.html.replace(/<[^>]+>/g, '')]);

function ask(method: string, path: string, body?: unknown, token = TOKEN): Promise<{ status: number; data: any }> {
	return new Promise((ok, no) => {
		const req = request({ socketPath: sock, method, path, headers: { authorization: `Bearer ${token}` } }, (res) => {
			let t = '';
			res.on('data', (c) => (t += c)).on('end', () => ok({ status: res.statusCode!, data: JSON.parse(t) }));
		}).on('error', no);
		req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
	});
}

beforeAll(async () => {
	process.env.FAKE_T3 = state;
	vi.spyOn(console, 'error').mockImplementation(() => {});
	server = await listen(createBridge(readConfig(cfg)), cfg.WS_LEARN_LISTEN);
});
afterAll(() => {
	server.close();
	delete process.env.FAKE_T3;
	rmSync(root, { recursive: true, force: true });
});
beforeEach(async () => {
	await handed();
	await restartBridge(); // it remembers the keys it was given
	writeFileSync(state, JSON.stringify({ threads: [], delay: 0 }));
	rmSync(`${state}.calls`, { force: true });
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(join(dir, 'Sourdough'), { recursive: true });
	writeFileSync(join(dir, 'Sourdough/Progress.md'), PROGRESS);
	writeFileSync(join(dir, 'Sourdough/Notes.md'), '---\na: 1\n---\n# Sourdough\n\nWarm dough rises **faster**.\n');
	Object.assign(env, { learnUrl: `unix:${sock}`, learnToken: TOKEN, learnDir: dir });
	db.delete(schema.learnMessage).run();
	db.delete(schema.learnTopic).run();
	saveSettings({ llm: { ...getSettings().llm, learn: true } });
});

describe('the bridge', () => {
	it('refuses to start on settings that are missing, or on an address the network can reach', () => {
		expect(() => readConfig({})).toThrow(/WS_LEARN_LISTEN[\s\S]*WS_LEARN_TOKEN[\s\S]*WS_LEARN_PROJECT/);
		for (const l of ['0.0.0.0:4000', ':4000', '4000', '[::]:4000', 'host.example.org:4000', 'unix:relative.sock']) expect(() => readConfig({ ...cfg, WS_LEARN_LISTEN: l }), l).toThrow(/WS_LEARN_LISTEN/);
		expect(() => readConfig({ ...cfg, WS_LEARN_LISTEN: `unix:/${'x'.repeat(107)}` })).toThrow(/107 bytes/);
		expect(() => readConfig({ ...cfg, WS_LEARN_TOKEN: 'short' })).toThrow(/32 characters/);
		expect(readConfig({ ...cfg, WS_LEARN_LISTEN: '127.0.0.1:4000' }).listen).toBe('127.0.0.1:4000');
	});

	it('opens its socket to its own user only, and takes over neither a socket in use nor a file', async () => {
		expect(statSync(sock).mode & 0o777).toBe(0o600);
		await expect(listen(createBridge(readConfig(cfg)), cfg.WS_LEARN_LISTEN)).rejects.toThrow(/Another bridge/);
		await expect(listen(createBridge(readConfig(cfg)), `unix:${state}`)).rejects.toThrow(/not a socket/);
	});

	it('runs the newest installed command when the path has a *', () => {
		for (const [v, at] of [['1', 1000], ['2', 3000], ['3', 2000]] as const) {
			mkdirSync(join(root, 'versions', v), { recursive: true });
			writeFileSync(join(root, 'versions', v, 't3'), '');
			utimesSync(join(root, 'versions', v, 't3'), at, at);
		}
		expect(resolveCli(join(root, 'versions/*/t3'))).toBe(join(root, 'versions/2/t3'));
		expect(() => resolveCli(join(root, 'none/*/t3'))).toThrow(/no-cli/);
	});

	it('answers only its token, its four calls and bodies of a sensible size', async () => {
		for (const token of ['', 'y'.repeat(40), TOKEN + 'x']) expect((await ask('GET', '/thread?id=thread:1', undefined, token)).status).toBe(401);
		expect((await ask('GET', '/')).status).toBe(404);
		expect((await ask('POST', '/run', { key: 'k-12345', text: 'x' })).status).toBe(404);
		expect((await ask('POST', '/messages', '{')).status).toBe(400);
		expect((await ask('POST', '/threads', { key: 'k-12345', title: 'T', text: 'x'.repeat(200_000) })).status).toBe(413);
		expect((await ask('POST', '/threads', { key: 'k-12345', title: 'T', text: 'x'.repeat(30_000) })).status).toBe(400);
		expect(calls()).toEqual([]);
	});

	it('touches no thread of another project, and takes no id that could be a flag', async () => {
		set({ threads: [thread('thread:other', 'private', 'private', 'project-2')] });
		expect(await ask('GET', '/thread?id=thread:other')).toMatchObject({ status: 403, data: { code: 'other-project' } });
		expect((await ask('POST', '/messages', { key: 'k-12345', thread: 'thread:other', text: 'hello' })).status).toBe(403);
		for (const id of ['--project=project-2', '-', '', 'a b', '$(id)']) expect((await ask('POST', '/messages', { key: 'k-12345', thread: id, text: 'x' })).status, id).toBe(400);
		expect(calls('send')).toEqual([]);
		expect(t3().threads[0].runs).toHaveLength(1);
	});

	it('passes the text on stdin and the configured project and model, whatever the request says', async () => {
		const text = '--json `id` $(id) "; rm -rf x\nsecond line';
		const r = await ask('POST', '/threads', { key: 'k-12345', title: '--worktree=x', text, project: 'project-2', model: 'other', cli: '/bin/sh' });
		expect(r.status).toBe(200);
		expect(calls('start')).toEqual([['thread', 'start', '--title=--worktree=x', '--provider', 'claudeAgent', '--model', 'some-model', '--option', 'effort=medium', '--json', PROJECT, '-']]);
		expect(t3().threads[0]).toMatchObject({ projectId: PROJECT, title: '--worktree=x', runs: [{ said: text }] });
	});

	it('sends one message for one key, also when asked twice at once', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		const m = { key: 'k-12345', thread: 'thread:1', text: 'Why?' };
		const [a, b] = await Promise.all([ask('POST', '/messages', m), ask('POST', '/messages', m)]);
		expect(a).toEqual(b);
		expect(await ask('POST', '/messages', m)).toEqual(a);
		expect(calls('send')).toHaveLength(1);
	});

	it('says that a message did not arrive only when that is certain, and repeats nothing the command printed', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		const m = { key: 'k-12345', thread: 'thread:1', text: 'Why?' };
		set({ mode: 'down' });
		expect(await ask('POST', '/messages', m)).toEqual({ status: 503, data: { code: 't3-down', undelivered: true } });
		expect(await ask('POST', '/messages', { ...m, thread: 'thread:9' })).toMatchObject({ data: { undelivered: true } });
		set({ mode: 'lost' });
		expect(await ask('POST', '/messages', m)).toEqual({ status: 502, data: { code: 't3-failed', undelivered: false } });
		expect(await ask('POST', '/threads', { key: 'k-12345', title: 'T', text: 'Why?' })).toEqual({ status: 502, data: { code: 't3-failed', undelivered: false } });
		for (const said of ['Thread thread:1 is no longer available. Thread ids belong to one environment.', 'No running T3 Code server found.', "No T3 Code project matches 'x'.", 'It is waiting on 2 questions', 'This T3 Code server has no such tool'])
			for (const text of [said, `Why?\n${said}`])
				expect(await ask('POST', '/messages', { ...m, text })).toEqual({ status: 502, data: { code: 't3-failed', undelivered: false } });
		for (const [error, failure] of [[undefined, 'overloaded'], ['Weekly limit reached for someone@example.org', 'limit'], ['Something new in /home/user/secret', 'other']]) {
			set({ threads: [{ ...thread('thread:1', 'hi', ''), runs: [{ id: 'r1', at: 0, delay: 0, said: 'hi', failed: true }] }], mode: undefined, error });
			expect((await ask('GET', '/thread?id=thread:1')).data).toMatchObject({ failure, messages: [{ text: 'hi' }] });
		}
	});

	it('lists only the threads of its project, made since a moment', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello'), thread('thread:2', 'x', 'y', 'project-2')] });
		expect((await ask('GET', '/threads?since=0')).data).toEqual({ threads: [{ threadId: 'thread:1', createdAt: Date.parse('2026-03-01T10:00:00Z') }] });
		expect((await ask('GET', `/threads?since=${Date.now()}`)).data).toEqual({ threads: [] });
	});
});

describe('a topic', () => {
	it('is listed from its folder, with its map, its question and its notes', () => {
		mkdirSync(join(dir, '.git'));
		mkdirSync(join(dir, 'Not a topic'));
		symlinkSync(join(dir, 'Sourdough'), join(dir, 'Linked'));
		expect(listTopics()).toMatchObject([{ folder: 'Sourdough', title: 'Sourdough bread', reached: 63, target: 4, current: 'Reading the dough', question: 'The dough doubled in two hours: what does that tell you?', attached: false, state: 'idle' }]);
		expect(view('Sourdough')).toMatchObject({ title: 'Sourdough bread', attached: false, waiting: false, problem: null, notes: [{ name: 'Notes', title: 'Notes', html: '<p>Warm dough rises <strong>faster</strong>.</p>' }], standingHtml: '<blockquote>AI-written</blockquote>' });
		expect(calls()).toEqual([]);
	});

	it('shows each page of its notes, in order, and follows no link among them', () => {
		const pages = join(dir, 'Sourdough/Notes');
		mkdirSync(pages);
		for (const [name, text] of [['10 Baking.md', '# Baking\n\nHot.'], ['2 The starter.md', '# The starter\n\nFlour and water.'], ['3 Empty.md', '# Nothing yet\n'], ['.hidden.md', 'x'], ['picture.png', 'x']]) writeFileSync(join(pages, name), text);
		writeFileSync(join(root, 'secret.md'), 'outside');
		symlinkSync(join(root, 'secret.md'), join(pages, '4 Linked.md'));
		expect(view('Sourdough').notes.map((n) => [n.title, n.html])).toEqual([['Notes', expect.any(String)], ['The starter', '<p>Flour and water.</p>'], ['Baking', '<p>Hot.</p>']]);
		rmSync(pages, { recursive: true });
		mkdirSync(join(root, 'elsewhere'));
		writeFileSync(join(root, 'elsewhere/1 Outside.md'), 'outside');
		symlinkSync(join(root, 'elsewhere'), pages);
		expect(view('Sourdough').notes.map((n) => n.title)).toEqual(['Notes']);
	});

	it('begins with what the owner wants, and the answer arrives later', async () => {
		set({ delay: 60_000, reply: 'What do you **already** know?' });
		const { folder } = newTopic('Tides: why?', 'to read a tide table', 'key-00001');
		expect(folder).toBe('Tides why');
		expect(view(folder)).toMatchObject({ title: 'Tides: why?', waiting: true, messages: [{ role: 'user', state: 'sending' }] });
		expect((await settle(folder)).messages).toMatchObject([{ state: 'sent' }]);
		expect(t3().threads[0]).toMatchObject({ title: 'Tides: why?', runs: [{ said: 'New topic: Tides: why?\n\nWhat I want from it: to read a tide table\n\nKeep it in the folder "Tides why".' }] });
		expect(() => say(folder, 'And?', 'key-00002')).toThrow(expect.objectContaining({ status: 409 }));
		const s = t3();
		s.threads[0].runs[0].delay = 0;
		writeFileSync(state, JSON.stringify(s));
		const v = await settle(folder);
		expect(v.waiting).toBe(false);
		// the remark between tool calls is left out
		expect(v.messages.map((m) => m.html)).toEqual(['', '<p>What do you <strong>already</strong> know?</p>']);
		// said twice by the browser: the same topic, and one with the same name is refused
		expect(newTopic('Tides: why?', '', 'key-00001')).toEqual({ folder });
		expect(() => newTopic('tides WHY', '', 'key-00003')).toThrow(expect.objectContaining({ status: 409 }));
		expect(calls('start')).toHaveLength(1);
	});

	it('goes on in its thread, and the same message posted twice is one', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		await attach('Sourdough', 'thread:1');
		say('Sourdough', ' Because it is warm. ', 'key-00001');
		say('Sourdough', 'Because it is warm.', 'key-00001');
		await settle('Sourdough');
		expect(lines('Sourdough').slice(2)).toEqual([['user', 'done', 'Because it is warm.'], ['assistant', 'done', 'What do you think happens next?']]);
		expect(calls('send')).toHaveLength(1);
	});

	it('takes no message without a key, nor one whose key names another', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		await attach('Sourdough', 'thread:1');
		for (const key of [undefined, '', 'short', 'no spaces here', 7]) {
			expect(() => say('Sourdough', 'Is it ready?', key), String(key)).toThrow(refused(400, /without its key/));
			expect(() => fresh('Sourdough', key), String(key)).toThrow(refused(400));
			expect(() => newTopic('Tides', '', key), String(key)).toThrow(refused(400));
		}
		say('Sourdough', 'Is it ready?', 'key-00001');
		expect(() => say('Sourdough', 'How warm?', 'key-00001')).toThrow(refused(409, /another message/));
		await settle('Sourdough');
		expect(calls('send')).toHaveLength(1);
		expect(listTopics()).toHaveLength(1);
	});

	it('with notes and no thread starts one that reads them first', async () => {
		say('Sourdough', 'Is it ready?', 'key-00001');
		await settle('Sourdough');
		expect(t3().threads[0].runs[0].said).toBe(carryOnMessage('Sourdough', 'Is it ready?'));
		expect(lines('Sourdough')).toHaveLength(2);
	});
});

describe('a message that fails', () => {
	const last = async () => {
		await handed();
		return view('Sourdough').messages.at(-1)!;
	};
	beforeEach(async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		await attach('Sourdough', 'thread:1');
	});

	it('says why, and is sent once however often retry is pressed', async () => {
		set({ mode: 'down' });
		say('Sourdough', 'Is it ready?', 'key-00001');
		const m = await last();
		expect(m).toMatchObject({ state: 'failed', problem: 'T3 Code is not running on the host.' });
		set({ mode: undefined });
		retry('Sourdough', m.id);
		retry('Sourdough', m.id);
		await settle('Sourdough');
		retry('Sourdough', m.id);
		await handed();
		expect(t3().threads[0].runs).toHaveLength(2);
		expect(lines('Sourdough')).toHaveLength(4);
	});

	it('and may have arrived is not sent again by itself: looking sends nothing, and it is found once it shows', async () => {
		set({ mode: 'late' });
		say('Sourdough', 'Is it ready?', 'key-00001');
		const m = await last();
		expect(m).toMatchObject({ state: 'uncertain', problem: expect.stringMatching(/command failed/) });
		expect(JSON.stringify(db.select().from(schema.learnMessage).all())).not.toMatch(/secret|Something new/); // nor does the row keep what the command printed
		set({ mode: undefined });
		await restartBridge();
		retry('Sourdough', m.id); // that is for a message that did not arrive
		say('Sourdough', 'Is it ready?', 'key-00001');
		expect(await check('Sourdough', m.id)).toMatchObject({ notice: expect.stringMatching(/does not prove/) });
		await settle('Sourdough');
		expect((await last()).state).toBe('uncertain');
		expect(listTopics()[0].state).toBe('unsure');
		expect(calls('send')).toHaveLength(1);
		reveal();
		expect(await check('Sourdough', m.id)).toMatchObject({ notice: null });
		expect(lines('Sourdough').slice(2)).toEqual([['user', 'done', 'Is it ready?'], ['assistant', 'done', 'What do you think happens next?']]);
		expect(calls('send')).toHaveLength(1);
	});

	it('and may have arrived is sent again only when the owner asks, and then both can be there', async () => {
		set({ mode: 'late' });
		say('Sourdough', 'Is it ready?', 'key-00001');
		const m = await last();
		// still not certain when the second try is known not to have arrived
		set({ mode: 'down' });
		resend('Sourdough', m.id);
		expect(await last()).toMatchObject({ state: 'uncertain', problem: 'It was not sent again. T3 Code is not running on the host.' });
		set({ mode: undefined });
		resend('Sourdough', m.id);
		resend('Sourdough', m.id);
		await settle('Sourdough');
		expect(calls('send')).toHaveLength(2);
		expect(lines('Sourdough').slice(2).map((l) => l[1])).toEqual(['done', 'done']);
		reveal();
		await settle('Sourdough');
		expect(lines('Sourdough').filter((l) => l[2] === 'Is it ready?')).toHaveLength(2);
	});

	it('is not taken for the same words said earlier, however far back', async () => {
		const s = t3();
		s.threads[0].runs = Array.from({ length: 60 }, (_, i) => ({ id: `run:old:${i}`, at: 0, delay: 0, said: i === 3 ? 'yes' : `n${i}`, reply: 'ok' }));
		writeFileSync(state, JSON.stringify(s));
		set({ mode: 'late' });
		say('Sourdough', 'yes', 'key-00001');
		const m = await last();
		set({ mode: undefined });
		expect(await check('Sourdough', m.id)).toMatchObject({ notice: expect.stringMatching(/does not prove/) });
		expect(view('Sourdough').messages.find((x) => x.id === m.id)!.state).toBe('uncertain');
	});

	it('is not confused with the same words said earlier', async () => {
		say('Sourdough', 'yes', 'key-00001');
		await settle('Sourdough');
		set({ mode: 'down' });
		say('Sourdough', 'yes', 'key-00002');
		const m = await last();
		set({ mode: undefined });
		retry('Sourdough', m.id);
		await settle('Sourdough');
		expect(t3().threads[0].runs.map((r: any) => r.said)).toEqual(['hi', 'yes', 'yes']);
	});

	it('that had arrived is recognised when the page is opened', async () => {
		set({ mode: 'lost' });
		say('Sourdough', 'Is it ready?', 'key-00001');
		await last();
		set({ mode: undefined });
		await settle('Sourdough');
		expect(lines('Sourdough').slice(2)).toEqual([['user', 'done', 'Is it ready?'], ['assistant', 'done', 'What do you think happens next?']]);
	});

	it('and may have opened a thread is found by its words, never by a title', async () => {
		set({ mode: 'late' });
		const { folder } = newTopic('Tides', '', 'key-00001');
		await handed();
		const id = view(folder).messages[0].id;
		expect(view(folder).messages[0].state).toBe('uncertain');
		expect(() => say(folder, 'Hello?', 'key-00002')).toThrow(refused(409, /opens this conversation/));
		expect(() => fresh(folder, 'key-00003')).toThrow(refused(409, /may not have been opened/));
		// another thread of the same title, made since
		set({ mode: undefined, threads: [...t3().threads, { ...thread('thread:namesake', 'Something else', 'Yes?'), title: 'Tides', createdAt: new Date(Date.now() + 1000).toISOString() }] });
		await restartBridge();
		expect(await check(folder, id)).toMatchObject({ attached: false, notice: expect.stringMatching(/does not prove/) });
		reveal();
		expect(await check(folder, id)).toMatchObject({ attached: true, notice: null });
		expect(lines(folder).map((l) => l[1])).toEqual(['done', 'done']);
		expect(db.select().from(schema.learnTopic).all().find((t) => t.folder === folder)!.threadId).not.toBe('thread:namesake');
		expect(calls('start')).toHaveLength(1);
	});

	it('was left half sent by a restart of the app: whether it may have arrived is remembered', async () => {
		const row = { folder: 'Sourdough', role: 'user', state: 'sending', threadId: 'thread:1' } as const;
		db.insert(schema.learnMessage).values([{ ...row, key: 'key-00008', body: 'Before the call' }, { ...row, key: 'key-00009', body: 'During the call', doubt: true, afterRun: 'run:thread:1:1' }]).run();
		expect(view('Sourdough').messages.slice(2)).toMatchObject([{ state: 'failed' }, { state: 'uncertain', problem: 'The app restarted while this was being sent.' }]);
	});

	it('is uncertain when the bridge breaks off, and not when it was never reached', async () => {
		const odd = createServer((req, res) => (req.method === 'POST' ? res.socket!.destroy() : res.end(JSON.stringify({ threadId: 'thread:1', messages: [], whole: true }))));
		await new Promise<void>((ok) => odd.listen(join(root, 'odd.sock'), ok));
		env.learnUrl = `unix:${join(root, 'odd.sock')}`;
		say('Sourdough', 'Is it ready?', 'key-00001');
		expect(await last()).toMatchObject({ state: 'uncertain', problem: expect.stringMatching(/ended before it answered/) });
		await new Promise((ok) => (odd.close(ok), odd.closeAllConnections()));
		say('Sourdough', 'How warm?', 'key-00002');
		expect(await last()).toMatchObject({ state: 'failed', problem: expect.stringMatching(/cannot be reached/) });
	});

	it('was taken, and its run is far back or gone: it is looked up, and never waited for without end', async () => {
		set({ delay: 60_000 });
		say('Sourdough', 'Is it ready?', 'key-00001');
		await settle('Sourdough');
		const old = () => db.update(schema.learnMessage).set({ at: Date.now() - 120_000 }).where(eq(schema.learnMessage.state, 'sent')).run();
		// answered, and then much was said in T3 Code itself
		const s = t3();
		s.threads[0].runs[1].delay = 0;
		for (let i = 0; i < 60; i++) s.threads[0].runs.push({ id: `run:later:${i}`, at: 0, delay: 0, said: `n${i}`, reply: 'ok' });
		writeFileSync(state, JSON.stringify(s));
		old();
		expect((await settle('Sourdough')).waiting).toBe(false);
		expect(lines('Sourdough').slice(2, 4)).toEqual([['user', 'done', 'Is it ready?'], ['assistant', 'done', 'What do you think happens next?']]);
		expect(lines('Sourdough')).toHaveLength(4 + 120);

		set({ delay: 60_000 });
		say('Sourdough', 'How warm?', 'key-00002');
		await handed();
		const g = t3();
		const [gone] = g.threads[0].runs.splice(-1);
		writeFileSync(state, JSON.stringify(g));
		expect((await settle('Sourdough')).waiting).toBe(true); // T3 Code may need a moment to show it
		old();
		expect((await settle('Sourdough')).waiting).toBe(false);
		const m = view('Sourdough').messages.find((x) => x.text === 'How warm?')!;
		expect(m).toMatchObject({ state: 'uncertain', problem: expect.stringMatching(/no longer be found/) });
		// both ways out: it turns up, or it is sent again
		expect(await check('Sourdough', m.id)).toMatchObject({ notice: expect.stringMatching(/does not prove/) });
		set({ threads: [{ ...g.threads[0], runs: [...g.threads[0].runs, { ...gone, delay: 0 }] }] });
		expect((await check('Sourdough', m.id)).messages.find((x) => x.id === m.id)!.state).toBe('done');
	});

	it('was taken, and is gone: sending it again does send it, although the bridge remembers the first one', async () => {
		set({ delay: 60_000 });
		say('Sourdough', 'Is it ready?', 'key-00001');
		await handed();
		const s = t3();
		s.threads[0].runs.splice(-1);
		writeFileSync(state, JSON.stringify({ ...s, delay: 0 }));
		db.update(schema.learnMessage).set({ at: 0 }).where(eq(schema.learnMessage.state, 'sent')).run();
		await settle('Sourdough');
		resend('Sourdough', (await last()).id);
		await settle('Sourdough');
		expect(calls('send')).toHaveLength(2);
		expect(lines('Sourdough').slice(2).map((l) => l[1])).toEqual(['done', 'done']);
	});

	it('was received and got no answer: that is said, and asking again is a new message', async () => {
		set({ mode: 'fail' });
		say('Sourdough', 'Is it ready?', 'key-00001');
		const v = await settle('Sourdough');
		expect(v.waiting).toBe(false);
		expect(v.messages.at(-1)).toMatchObject({ state: 'stopped', problem: 'The model was overloaded.' });
		retry('Sourdough', v.messages.at(-1)!.id); // only what was not sent can be sent
		await handed();
		expect(calls('send')).toHaveLength(1);
		set({ error: 'Something new in /home/user/secret' });
		say('Sourdough', 'And now?', 'key-00002');
		expect((await settle('Sourdough')).messages.at(-1)!.problem).toBe('The run failed. T3 Code shows why.');
	});

	it('waits for an answer given in T3 Code, and says so', async () => {
		set({ mode: 'question' });
		say('Sourdough', 'Is it ready?', 'key-00001');
		await handed();
		expect(await sync('Sourdough')).toMatch(/given in T3 Code/);
		expect(view('Sourdough').waiting).toBe(true);
	});
});

describe('threads', () => {
	it('a fresh one reads the notes, and the old conversation stays', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		await attach('Sourdough', 'thread:1');
		fresh('Sourdough', 'key-00001');
		fresh('Sourdough', 'key-00001');
		const v = await settle('Sourdough');
		expect(v.messages.map((m) => [m.role, m.opens])).toEqual([['user', false], ['assistant', false], ['user', true], ['assistant', false]]);
		expect(t3().threads).toHaveLength(2);
		say('Sourdough', 'Go on.', 'key-00002');
		await settle('Sourdough');
		expect(t3().threads.map((t: any) => t.runs.length)).toEqual([1, 2]);
	});

	it('one that cannot be opened leaves the topic in the thread it had', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		await attach('Sourdough', 'thread:1');
		set({ mode: 'down' });
		fresh('Sourdough', 'key-00001');
		await handed();
		set({ mode: undefined });
		say('Sourdough', 'Go on.', 'key-00002');
		await settle('Sourdough');
		expect(t3().threads).toHaveLength(1);
		expect(t3().threads[0].runs).toHaveLength(2);
	});

	it('a message found in the thread a topic has left is not followed there, and one that did not arrive goes to the new one', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		await attach('Sourdough', 'thread:1');
		set({ mode: 'late' });
		say('Sourdough', 'Is it ready?', 'key-00001');
		await handed();
		set({ mode: 'down' });
		say('Sourdough', 'How warm?', 'key-00002');
		await handed();
		set({ mode: undefined });
		fresh('Sourdough', 'key-00003');
		await settle('Sourdough');
		reveal();
		const [first, second] = view('Sourdough').messages.slice(2);
		expect([first.state, second.state]).toEqual(['uncertain', 'failed']);
		await check('Sourdough', first.id);
		expect(view('Sourdough').messages.find((m) => m.id === first.id)).toMatchObject({ state: 'stopped', problem: expect.stringMatching(/earlier thread/) });
		retry('Sourdough', second.id);
		expect(await settle('Sourdough')).toMatchObject({ waiting: false });
		expect(t3().threads.map((t: any) => t.runs.map((r: any) => r.said))).toEqual([['hi', 'Is it ready?'], [carryOnMessage('Sourdough'), 'How warm?']]);
	});

	it('attaching looks again after its read: a message sent meanwhile keeps its thread', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello'), thread('thread:3', 'old', 'words')], delay: 60_000 });
		await attach('Sourdough', 'thread:1');
		const waiting = attach('Sourdough', 'thread:3'); // reads the thread
		say('Sourdough', 'Is it ready?', 'key-00001'); // from another tab
		await expect(waiting).rejects.toMatchObject({ status: 409 });
		await handed();
		expect(db.select().from(schema.learnTopic).get()!.threadId).toBe('thread:1');
		const s = t3();
		s.threads[0].runs[1].delay = 0;
		writeFileSync(state, JSON.stringify(s));
		expect(await settle('Sourdough')).toMatchObject({ waiting: false });
		expect(lines('Sourdough').slice(2).map((l) => l[1])).toEqual(['done', 'done']);
	});

	it('two topics cannot be given one thread at the same time', async () => {
		mkdirSync(join(dir, 'Tides'));
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		const both = await Promise.allSettled([attach('Sourdough', 'thread:1'), attach('Tides', 'thread:1')]);
		expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
	});

	it('a fresh one and a message, asked for at once from two tabs, do not cross', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		await attach('Sourdough', 'thread:1');
		fresh('Sourdough', 'key-00001');
		expect(() => say('Sourdough', 'Is it ready?', 'key-00002')).toThrow(refused(409));
		await expect(attach('Sourdough', 'thread:1')).rejects.toMatchObject({ status: 409 });
		await settle('Sourdough');
		expect(t3().threads.map((t: any) => t.runs.length)).toEqual([1, 1]);
	});

	it('attaches one that exists, copies what was said and follows what is said there later', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello'), thread('thread:2', 'x', 'y', 'project-2')] });
		expect(await attach('Sourdough', ' thread:1 ')).toEqual({ folder: 'Sourdough', thread: 'Old', copied: 2 });
		expect(await attach('Sourdough', 'thread:1')).toMatchObject({ copied: 0 });
		const s = t3();
		s.threads[0].runs.push({ id: 'run:direct', at: 0, delay: 0, said: 'Said in T3 Code.', reply: 'Heard.' });
		writeFileSync(state, JSON.stringify(s));
		await sync('Sourdough');
		expect(lines('Sourdough')).toEqual([['user', 'done', 'hi'], ['assistant', 'done', 'hello'], ['user', 'done', 'Said in T3 Code.'], ['assistant', 'done', 'Heard.']]);
		expect(view('Sourdough').messages[0].at).toBeNull();
		await expect(attach('Sourdough', 'thread:2')).rejects.toMatchObject({ body: { message: 'That thread is not in the learning project.' } });
		await expect(attach('Sourdough', 'thread:9')).rejects.toMatchObject({ status: 404 });
		await expect(attach('Nowhere', 'thread:1')).rejects.toMatchObject({ status: 404 });
	});
});

describe('the record of a conversation', () => {
	const said = (key: string, role: string, text: string, at: string, exact = true) => ({ key, role, text, at: Date.parse(at), exact });
	const talk = (messages: object[]) => ({ folder: 'Sourdough', title: 'Sourdough bread', you: 'Me', timeZone: 'Europe/Lisbon', messages });
	const at = (name: string) => join(dir, 'Sourdough/Conversations', name);

	it('is a page for each day, word for word, in the time zone of the app', () => {
		const t = talk([said('k-1', 'user', 'Why does it rise?', '2026-07-01T22:58:00Z'), said('k-2', 'assistant', '# Yeast\n\nWhat does it *eat*?', '2026-07-01T23:01:00Z'), said('k-3', 'user', 'Sugar', '2026-07-01T23:05:00Z', false)]);
		expect(saveTopic(dir, t)).toEqual(['2026-07-01 Sourdough.md', '2026-07-02 Sourdough.md']);
		expect(readFileSync(at('2026-07-01 Sourdough.md'), 'utf8')).toContain('\n\n## Me · 23:58\n%%said:k-1%%\n\nWhy does it rise?\n');
		expect(readFileSync(at('2026-07-02 Sourdough.md'), 'utf8')).toMatch(/## Tutor · 00:01\n%%said:k-2%%\n\n# Yeast\n\nWhat does it \*eat\*\?\n\n## Me\n%%said:k-3%%\n\nSugar\n$/);
		expect(readdirSync(join(dir, 'Sourdough/Conversations'))).toHaveLength(2);
	});

	it('only adds: a page keeps what its reader wrote, and loses nothing when the app does', () => {
		const [a, b, c] = [said('k-1', 'user', 'One', '2026-07-01T10:00:00Z'), said('k-2', 'assistant', 'Two', '2026-07-01T10:01:00Z'), said('k-3', 'user', 'Three', '2026-07-01T10:02:00Z')];
		const page = at('2026-07-01 Sourdough.md');
		saveTopic(dir, talk([a]));
		writeFileSync(page, `${readFileSync(page, 'utf8')}\nMy own remark.\n`);
		expect(saveTopic(dir, talk([a, b]))).toEqual(['2026-07-01 Sourdough.md']);
		expect(readFileSync(page, 'utf8')).toMatch(/One\n\nMy own remark\.\n\n## Tutor[\s\S]*Two\n$/);
		const before = readFileSync(page, 'utf8');
		expect(saveTopic(dir, talk([]))).toEqual([]);
		// added to the file that is there, not put in its place, and what it ends with stays
		writeFileSync(page, `${before}Unfinished   `);
		const file = statSync(page).ino;
		expect(saveTopic(dir, talk([a, b, said('k-4', 'user', 'Four', '2026-07-01T10:03:00Z')]))).toHaveLength(1);
		expect(statSync(page).ino).toBe(file);
		expect(readFileSync(page, 'utf8')).toBe(`${before}Unfinished   \n\n## Me · 11:03\n%%said:k-4%%\n\nFour\n`);
		writeFileSync(page, before);
		// already on a page with another name, so it is not written a second time
		writeFileSync(at('Earlier.md'), '%%said:k-3%%\n\nThree\n');
		expect(saveTopic(dir, talk([a, b, c]))).toEqual([]);
		expect(readFileSync(page, 'utf8')).toBe(before);
	});

	it('goes nowhere but into the folder of a topic that is there', () => {
		const t = talk([said('k-1', 'user', 'One', '2026-07-01T10:00:00Z')]);
		expect(saveTopic(dir, { ...t, folder: 'Not made yet' })).toBeNull();
		expect(() => saveTopic(dir, { ...t, folder: '../x' })).toThrow(/not a topic folder/);
		mkdirSync(join(root, 'outside'));
		symlinkSync(join(root, 'outside'), join(dir, 'Sourdough/Conversations'));
		expect(() => saveTopic(dir, t)).toThrow(/is not a folder/);
		expect(readdirSync(join(root, 'outside'))).toEqual([]);
	});

	it('takes what is settled: not a message that is on its way or may not have arrived', () => {
		const row = (key: string, state: any, role: any = 'user') => db.insert(schema.learnMessage).values({ key, folder: 'Sourdough', role, body: key, state, at: key === 'k-done' ? 5 : null, createdAt: 9 }).run();
		for (const s of ['done', 'stopped', 'sending', 'sent', 'failed', 'uncertain']) row(`k-${s}`, s);
		db.insert(schema.learnTopic).values({ folder: 'Sourdough', title: 'Sourdough' }).onConflictDoNothing().run();
		db.update(schema.learnTopic).set({ threadId: 'thread:1' }).run();
		expect(asText('Sourdough')).toMatchObject({ title: 'Sourdough bread', messages: [{ key: 'k-done', at: 5, exact: true }, { key: 'k-stopped', at: 9, exact: false }] });
	});
});

describe('when something is missing', () => {
	it('Learn is off, and says nothing, until it is set up', () => {
		Object.assign(env, { learnUrl: '', learnDir: '' });
		expect(overview()).toMatchObject({ on: false, topics: [] });
		expect(() => view('Sourdough')).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => newTopic('Tides', '', 'key-00001')).toThrow(expect.objectContaining({ status: 404 }));
	});

	it('a missing folder, a file that cannot be read and a link out of it each give a sentence', async () => {
		writeFileSync(join(dir, 'Sourdough/Progress.md'), '---\nskills: [\n---\n');
		expect(listTopics()[0]).toMatchObject({ reached: null, problem: expect.stringMatching(/not valid YAML/) });
		expect(view('Sourdough')).toMatchObject({ progress: null, notes: [{ title: 'Notes' }], problem: expect.stringMatching(/not valid YAML/) });
		writeFileSync(join(root, 'secret.md'), 'outside');
		rmSync(join(dir, 'Sourdough/Notes.md'));
		symlinkSync(join(root, 'secret.md'), join(dir, 'Sourdough/Notes.md'));
		expect(view('Sourdough').notes).toEqual([]);
		if (process.getuid?.() !== 0) {
			chmodSync(join(dir, 'Sourdough/Progress.md'), 0);
			expect(view('Sourdough').problem).toMatch(/Progress\.md cannot be read/);
		}
		env.learnDir = join(root, 'gone');
		expect(overview()).toMatchObject({ on: true, problem: expect.stringMatching(/cannot be read/), topics: [{ folder: 'Sourdough' }] });
		expect(view('Sourdough').problem).toMatch(/cannot be read/);
	});

	it('the bridge down, its token wrong, its address wrong and the switch off each give a sentence', async () => {
		set({ threads: [thread('thread:1', 'hi', 'hello')] });
		await attach('Sourdough', 'thread:1');
		env.learnToken = 'y'.repeat(40);
		expect(await sync('Sourdough')).toMatch(/refuses the token/);
		Object.assign(env, { learnToken: TOKEN, learnUrl: `unix:${join(root, 'none.sock')}` });
		expect(await sync('Sourdough')).toMatch(/bridge on the host cannot be reached/);
		// the token and the conversation go there as they are, so nowhere but this machine
		for (const url of ['ftp://x', 'http://example.org:4000', 'http://192.0.2.5:4000', 'http://0.0.0.0:4000', 'http://127.0.0.1@example.org', 'http://127.0.0.1.example.org', 'https://127.0.0.1', 'unix:']) {
			env.learnUrl = url;
			expect(overview().blocked, url).toMatch(/WS_LEARN_URL must be/);
			expect(() => say('Sourdough', 'x', 'key-00001'), url).toThrow(refused(503));
		}
		for (const url of ['http://127.0.0.1:4000', 'http://[::1]:4000']) {
			env.learnUrl = url;
			expect(overview().blocked, url).toBeNull();
		}
		env.learnUrl = `unix:${sock}`;
		saveSettings({ llm: { ...getSettings().llm, learn: false } });
		expect(view('Sourdough').blocked).toMatch(/switched off/);
		expect(() => say('Sourdough', 'x', 'key-00001')).toThrow(expect.objectContaining({ status: 503 }));
		expect(lines('Sourdough')).toHaveLength(2);
	});

	it('the api answers for a topic it has, and refuses a path', async () => {
		const get = (q: string) => api({ url: new URL(`http://x/api/learn${q}`) } as any);
		expect(await (await get('?topic=Sourdough')).json()).toMatchObject({ folder: 'Sourdough', notice: null });
		expect(await (await get('?topic=Sourdough&as=text')).json()).toMatchObject({ folder: 'Sourdough', you: expect.any(String), messages: [] });
		await expect(get('?topic=../Sourdough&as=text')).rejects.toMatchObject({ status: 404 });
		expect(await (await get('')).json()).toMatchObject({ on: true, topics: [{ folder: 'Sourdough' }] });
		await expect(get('?topic=../Sourdough')).rejects.toMatchObject({ status: 404 });
		const post = (body: object) => postApi({ request: new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) } as any);
		await expect(post({ action: 'say', topic: 'Sourdough', text: 'Hi' })).rejects.toMatchObject({ status: 400 });
		await expect(post({ action: 'check', topic: 'Sourdough', id: 1 })).rejects.toMatchObject({ status: 404 });
	});
});

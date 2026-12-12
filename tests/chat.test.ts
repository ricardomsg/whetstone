// Every text here is invented.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asksToStart, bounded, describePage, docIndex, docSection, promptFor, safeSourcePath, safeTurn, targetFor } from '../src/lib/core/chat';

const complete = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/server/llm/provider', async (orig) => ({ ...(await orig<object>()), complete }));

import { env } from '../src/lib/server/env';
import { db, schema } from '../src/lib/server/db';
import { say, settled, thread, peek } from '../src/lib/server/chat';
import { fileFeedback, listFeedback, resolve, startSession } from '../src/lib/server/feedback';
import { _forget, remember } from '../src/lib/server/coach/notes';
import { writeCoach, appendWork } from '../src/lib/server/journal/store';
import { stepsBlock } from '../src/lib/core/coach';
import { localDate } from '../src/lib/server/dates';
import { saveSettings, getSettings } from '../src/lib/server/settings';

const known = { attempts: new Set(['a1', 'a2']), open: new Set(['f_open']) };

describe('what is accepted from the model', () => {
	it('takes lookups from a closed list and bounds their numbers', () => {
		const t = safeTurn({ look: [{ what: 'attempts', exercise: 'a1', lang: 'pt-BR', days: 9000, limit: -4 }, { what: 'sql', query: 'select 1' }, { what: 'attempt', id: 'a_1; drop' }, { what: 'doc', name: 'secrets' }, { what: 'progress', extra: true }] }, known);
		expect(t.looks).toEqual([{ what: 'attempts', exercise: 'A1', days: 365, limit: 1 }, { what: 'progress' }]);
	});
	it('never takes more lookups in a round than the limit', () => {
		expect(safeTurn({ look: Array(20).fill({ what: 'today' }) }, known).looks).toHaveLength(4);
	});
	it('files only complete feedback for the app, about attempts it was shown', () => {
		const t = safeTurn({ reply: 'ok', file: [{ title: '# A bad item', text: 'The definition fits two words.', attempts: ['a1', 'made-up', 'a1'] }, { route: 'coach', title: 'Fewer rare nouns', text: 'Give me fewer rare nouns.' }, { route: 'email', title: 'x', text: 'y' }, { route: 'code', title: '', text: 'y' }, { route: 'code', title: 'Hint is wrong', text: 'The second hint counts the syllables wrongly.', start: true }, 'junk', null] }, known);
		expect(t.file).toEqual([
			{ route: 'code', title: 'A bad item', text: 'The definition fits two words.', attempts: ['a1'], start: false },
			{ route: 'code', title: 'Hint is wrong', text: 'The second hint counts the syllables wrongly.', attempts: [], start: true }
		]);
	});
	it('takes changes to the notes of a fixed shape, and reads the notes, a review and a day of exercises only by name and date', () => {
		const t = safeTurn({ notes: [{ file: 'preferences', add: 'No farm vocabulary' }, { file: '../x', add: 'y' }, ...Array(9).fill({ file: 'Log', add: 'z' })], look: [{ what: 'review', date: '2026-01-02' }, { what: 'exercises', date: '../x' }, { what: 'notes', file: 'Log/2026-01-02' }, { what: 'notes', file: '../../etc' }] }, known);
		expect(t.notes).toHaveLength(6);
		expect(t.notes[0]).toEqual({ file: 'Preferences', kind: 'add', text: 'No farm vocabulary', old: '' });
		expect(t.looks).toEqual([{ what: 'review', date: '2026-01-02' }, { what: 'exercises', date: '' }, { what: 'notes', file: 'Log/2026-01-02' }, { what: 'notes', file: '' }]);
	});
	it('strips what a note app or a page would act on, and bounds the lengths', () => {
		const t = safeTurn({ reply: 'r'.repeat(9000), file: [{ route: 'code', title: 't'.repeat(300), text: `<img src=x> see https://example.test/a [[link]] ${'w '.repeat(3000)}` }] }, known);
		expect(t.reply).toHaveLength(4000);
		expect(t.file[0].title).toHaveLength(100);
		expect(t.file[0].text.length).toBeLessThanOrEqual(2000);
		expect(t.file[0].text).not.toMatch(/[<>[\]]|https?:/);
	});
	it('withdraws and starts only items that are open, and never starts what it withdraws', () => {
		expect(safeTurn({ drop: ['f_open', 'f_other', 7, 'f_open'] }, known).drop).toEqual(['f_open']);
		expect(safeTurn({ start: ['f_open', 'f_other'] }, known).start).toEqual(['f_open']);
		expect(safeTurn({ start: ['f_open'], drop: ['f_open'] }, known).start).toEqual([]);
	});
	it('takes anything without throwing', () => {
		for (const x of [null, 'text', 4, [], { look: 'all', file: { route: 'code' }, drop: 'f_open', reply: { a: 1 } }]) expect(safeTurn(x, known)).toEqual({ looks: [], reply: '', file: [], notes: [], drop: [], start: [] });
	});
});

describe('what the chat may read of the app', () => {
	it('reads the documentation, the rubrics, the source and the command-line tools', () => {
		for (const p of ['docs/usage.md', 'rubrics/a4-synonym-ladder.v2.yaml', 'src/lib/core/scoring.ts', 'src/routes/history/[id]/+page.server.ts', 'cli/ww.mjs', 'README.md', './src/lib/']) expect(safeSourcePath(p)).toBeTruthy();
	});
	it('never the items of drills to come, the data, the settings or anything outside', () => {
		for (const p of ['seed/items/a1.en.json', 'seed/README.md', 'seed/load.mjs', 'content/prompts/a2.json', 'data/whetstone.db', '.env', '../.env', 'src/../.env', '/etc/passwd', 'src/lib/server/db/migrations/meta/0000_snapshot.json', 'docs/../seed/items/a1.en.json', 'src\\lib', 'src/a b', '', null, 7]) expect(safeSourcePath(p)).toBeNull();
	});
});

describe('an open attempt', () => {
	const prompt = { definition: 'a place where fruit trees grow', accept: ['orchard'], hints: { syllables: 2 }, example: 'They picked apples in the ___.', gapped: 'x', note: 'n', trap: 't', reference: 'r' };
	it('shows what the page shows and no trace of the answer', () => {
		expect(promptFor(prompt, false)).toEqual({ definition: 'a place where fruit trees grow' });
		expect(targetFor('A1', 'orchard', false)).toBeNull();
		expect(targetFor('A4', 'nice', false)).toBe('nice'); // the flat word stands in the sentence shown
	});
	it('shows everything once finished', () => {
		expect(promptFor(prompt, true)).toBe(prompt);
		expect(targetFor('A1', 'orchard', true)).toBe('orchard');
	});
});

it('takes a request to start work only from the owner\'s own words', () => {
	for (const m of ['start a session on that now', 'Fix it.', 'go ahead', 'trata disso já', 'começa agora', 'Corrige isto']) expect(asksToStart(m)).toBe(true);
	for (const m of ['the hint was wrong', 'why did I get 70?', 'I know that word', 'restart is slow', 'a nota estava errada']) expect(asksToStart(m)).toBe(false);
});

describe('where the owner is', () => {
	it('names the page and takes the attempt or language from its address', () => {
		expect(describePage('/x/a1?lang=pt-PT&ds=d_1')).toEqual({ path: '/x/a1', about: 'Definition → word (A1), in a drill', lang: 'pt-PT' });
		expect(describePage('/history/a_abc123')).toMatchObject({ about: 'History: one attempt', attemptId: 'a_abc123' });
		expect(describePage('/')).toMatchObject({ path: '/', about: 'Home' });
		expect(describePage('/nowhere/else').about).toBe('another page');
	});
	it('trusts only a path to be a path', () => {
		for (const p of ['//evil.test/x', 'https://evil.test', undefined, 12, { a: 1 }]) expect(describePage(p).path).toBe('/');
	});
});

describe('the documentation', () => {
	const md = '# Guide\n\nintro\n\n## Scoring\n\nrule one\n\n### A1\n\nhundred minus hints\n\n## Other\n\nmore\n';
	it('lists its headings', () => {
		expect(docIndex(md)).toEqual(['Guide', '  Scoring', '    A1', '  Other']);
	});
	it('gives one section, down to the next heading of its level', () => {
		expect(docSection(md, 'scoring')).toBe('## Scoring\n\nrule one\n\n### A1\n\nhundred minus hints');
		expect(docSection(md, 'A1')).toBe('### A1\n\nhundred minus hints');
		expect(docSection(md, 'nothing like it')).toBeNull();
	});
});

it('cuts long values down to what a prompt can carry', () => {
	const b = bounded({ s: 'x'.repeat(5000), l: Array(100).fill(1), deep: { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } } }) as any;
	expect(b.s.length).toBeLessThan(1600);
	expect(b.l).toHaveLength(40);
	expect(JSON.stringify(b.deep)).toContain('…');
});

describe('a message', () => {
	const reply = (o: object) => ({ text: JSON.stringify(o), provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' });
	const sent = () => JSON.stringify(complete.mock.calls.map((c) => c[0].messages.at(-1)));
	const attempt = (id: string, finished: boolean) =>
		db.insert(schema.attempt).values({ id, exercise: 'A1', itemId: 'w1', lang: 'en', startedAt: Date.now() - 60_000, finishedAt: finished ? Date.now() - 30_000 : null, input: { answers: [{ text: 'grove', verdict: 'wrong' }], states: [] }, hintsUsed: 1, state: finished ? 'correct' : null, metrics: finished ? { hints: 1 } : null, scores: finished ? { WR: 85 } : null }).run();

	const root = mkdtempSync(join(tmpdir(), 'ws-chat-'));
	afterAll(() => rmSync(root, { recursive: true, force: true }));
	const note = (name: string) => readFileSync(join(root, 'journal/Whetstone/Coach/Notes', `${name}.md`), 'utf8');

	beforeEach(() => {
		complete.mockReset();
		rmSync(root, { recursive: true, force: true });
		mkdirSync(join(root, 'journal/Journal'), { recursive: true });
		env.journalDir = join(root, 'journal');
		_forget();
		env.feedbackWebhook = '';
		for (const t of [schema.chatMessage, schema.feedback, schema.attempt, schema.dailySession, schema.judgeEval, schema.llmUsage, schema.item]) db.delete(t).run();
		db.insert(schema.item).values({ id: 'w1', exercise: 'A1', lang: 'en', target: 'orchard', prompt: { definition: 'a place where fruit trees grow', accept: ['fruit garden'], hints: { syllables: 2 }, example: 'They picked apples in the ___.' }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true }).run();
		saveSettings({ llm: { ...getSettings().llm, chat: true } });
	});
	afterEach(() => void vi.unstubAllGlobals());

	it('is saved before anyone answers, and the answer arrives on its own', async () => {
		complete.mockResolvedValue(reply({ reply: 'Each hint costs **15** points.' }));
		const t = say('  why did I get 85?  ', '/x/a1?lang=en');
		expect(t.messages.map((m) => [m.role, m.state, m.text])).toEqual([['user', 'done', 'why did I get 85?'], ['assistant', 'pending', '']]);
		expect(t.waiting).toBe(true);
		await settled();
		const after = thread();
		expect(after.waiting).toBe(false);
		expect(after.messages[1]).toMatchObject({ role: 'assistant', state: 'done', html: '<p>Each hint costs <strong>15</strong> points.</p>' });
		expect(after.messages[0].path).toBe('Definition → word (A1), in a drill');
		expect(peek().last).toBe(after.last);
		expect(after.last).toBeGreaterThan(after.messages[1].at - 1);
	});

	it('never sends the answer of a drill that is still open', async () => {
		attempt('a_before', true); // the same word, answered on an earlier round: it would give the open one away
		attempt('a_open', false);
		complete.mockResolvedValueOnce(reply({ look: [{ what: 'attempt', id: 'a_open' }, { what: 'attempt', id: 'a_before' }, { what: 'attempts', days: 3 }] })).mockResolvedValue(reply({ reply: 'I cannot see it yet.' }));
		say('this definition is misleading', '/history/a_open');
		await settled();
		expect(complete).toHaveBeenCalledTimes(2);
		expect(sent()).toContain('a place where fruit trees grow');
		expect(sent()).toContain('grove');
		for (const leak of ['orchard', 'fruit garden', 'syllables', 'They picked apples']) expect(sent()).not.toContain(leak);
	});

	it('sees the whole attempt once it is finished', async () => {
		attempt('a_done', true);
		complete.mockResolvedValueOnce(reply({ look: [{ what: 'attempt', id: 'a_done' }] })).mockResolvedValue(reply({ reply: 'One hint, so 85.' }));
		say('why 85?', '/history');
		await settled();
		expect(sent()).toContain('orchard');
		expect(sent()).toContain('fruit garden');
	});

	it('keeps what they say about their training in its notes, and files what is about the app', async () => {
		attempt('a_done', true);
		complete.mockResolvedValue(reply({ reply: 'Noted, and filed the hint.', notes: [{ file: 'Preferences', add: 'Everyday words, no farm vocabulary' }, { file: 'Log', add: 'Said the farm words bore them' }], file: [{ title: 'Second hint is wrong', text: 'On A1 the syllable hint said 2 where the owner counts 3.', attempts: ['a_done', 'a_unknown'], start: false }] }));
		say('too many farm words, and the syllable hint was wrong', '/x/a1');
		await settled();
		expect(listFeedback().map((f) => [f.route, f.title, f.status, f.context?.attempts])).toEqual([['code', 'Second hint is wrong', 'open', ['a_done']]]);
		expect(note('Preferences')).toMatch(/- \d{4}-\d\d-\d\d: Everyday words, no farm vocabulary\n$/);
		expect(note(`Log/${localDate()}`)).toMatch(/- \d\d:\d\d: Said the farm words bore them\n$/);
		const m = thread().messages[1];
		expect(m.noted).toEqual(['Preferences', `Log/${localDate()}`]);
		expect(m.filed.map((f: any) => [f.route, f.status])).toEqual([['code', 'open']]);
		// the database keeps which files changed, and none of the notes
		expect(JSON.stringify(db.select().from(schema.chatMessage).all())).not.toMatch(/Everyday words|bore them/);
	});

	it('is handed its notes on the next message, and can change and remove them', async () => {
		complete.mockResolvedValue(reply({ notes: [{ file: 'Goals', add: 'Wants to write posts that get passed on' }, { file: 'Preferences', add: 'Ten minutes a day' }] }));
		say('I want my posts to travel, and ten minutes a day', '/today');
		await settled();
		expect(thread().messages[1].text).toBe('Noted.');
		complete.mockResolvedValue(reply({ reply: 'Fifteen it is.', notes: [{ file: 'Preferences', replace: 'Ten minutes a day', with: 'Fifteen minutes a day' }, { file: 'Goals', remove: 'Wants to write posts that get passed on' }, { file: 'Goals', remove: 'Never written' }] }));
		say('make it fifteen, and forget the posts', '/today');
		await settled();
		const got = JSON.parse(complete.mock.calls[1][0].messages.at(-1).content).notes;
		expect(got.files.find((f: any) => f.file === 'Goals').notes).toContain('Wants to write posts that get passed on');
		expect(note('Preferences')).toMatch(/: Fifteen minutes a day\n$/);
		expect(note('Preferences')).not.toContain('Ten minutes');
		expect(note('Goals')).not.toContain('posts');
		expect(thread().messages.at(-1)!.text).toBe('Fifteen it is.\n\n**One note was not kept.** The note to change is not in that file, word for word.');
	});

	it('does not note a word that a drill is asking for, and says so', async () => {
		attempt('a_open', false);
		complete.mockResolvedValue(reply({ reply: 'Noted.', notes: [{ file: 'Struggles', add: 'Cannot find orchard' }] }));
		say('I keep failing this one', '/x/a1');
		await settled();
		expect(note('Struggles')).not.toContain('orchard');
		expect(thread().messages[1].text).toBe('Noted.\n\n**One note was not kept.** A note may not name a word that a drill will ask you for.');
		expect(thread().messages[1].noted).toEqual([]);
	});

	it('speaks as the coach: it has its review for today and its exercises as the owner sees them', async () => {
		const today = localDate();
		const task = (o: object) => ({ title: 'T', instruction: 'Do it.', material: 'MATERIAL about a ferry', criteria: ['CRITERION the ferry time is given'], minutes: 2, kind: 'other', ...o });
		writeCoach(today, `# Coach, for ${today}\n\nREVIEWTEXT you led with the point.\n${stepsBlock([{ exercise: 'E1', lang: 'en', count: 2, reason: 'r', tasks: [task({ title: 'Open task' }), task({ title: 'Prompt task', kind: 'prompt', criteria: ['SECRET it knows there are two bikes'] })] } as any])}`);
		appendWork(today, '## Open task\n\nANSWERTEXT my answer\n');
		writeCoach('2026-01-03', `# Coach, for 2026-01-03\n\nOLDREVIEW the opening was slow.\n${stepsBlock([{ exercise: 'A1', lang: 'en', count: 1, reason: 'r', items: ['w1'] } as any])}`);
		remember([{ file: 'Teaching', kind: 'add', text: 'TEACHNOTE compression drills land well', old: '' }]);
		complete.mockResolvedValueOnce(reply({ look: [{ what: 'exercises', date: today }, { what: 'review', date: '' }, { what: 'notes', file: '' }, { what: 'review', date: '2026-01-03' }] })).mockResolvedValue(reply({ reply: 'Because you buried the point twice.' }));
		say('why did you give me this exercise?', '/x/e1?lang=en');
		await settled();
		const first = JSON.parse(complete.mock.calls[0][0].messages.at(-1).content);
		expect(first.now.coach.review).toContain('REVIEWTEXT');
		expect(first.now.coach.exercises.map((x: any) => [x.title, x.criteria.length, x.hidden])).toEqual([['Open task', 1, 0], ['Prompt task', 0, 1]]);
		expect(JSON.stringify(first.notes)).toContain('TEACHNOTE');
		expect(sent()).toContain('ANSWERTEXT');
		const found = JSON.parse(complete.mock.calls[1][0].messages.at(-1).content).found;
		expect(found[1].result).toEqual({ dates: [today, '2026-01-03'] });
		expect(found[3].result).toMatchObject({ for: '2026-01-03', review: expect.stringContaining('OLDREVIEW'), exercises: [] });
		// the words a review chose are in a block of the file that is never handed over
		expect(sent()).not.toMatch(/w1|<!--/);
		expect(sent()).not.toContain('SECRET');
		expect(complete.mock.calls[0][0].messages[0].content).toContain('same coach who reads their day each night');
	});

	it('shows the model what is already filed, and lets the owner withdraw it', async () => {
		complete.mockResolvedValue(reply({ reply: 'Filed.', file: [{ title: 'Timer keeps running', text: 'The drill timer runs while the chat is open.' }] }));
		say('the timer should stop', '/today');
		await settled();
		const id = listFeedback()[0].id;
		complete.mockResolvedValue(reply({ reply: 'Withdrawn.', drop: [id, 'f_made_up'] }));
		say('forget that, it is fine', '/today');
		await settled();
		expect(sent()).toContain(id);
		expect(listFeedback()[0]).toMatchObject({ status: 'dropped' });
	});

	it('takes a standing note from before into its notes, and never starts a session on one', async () => {
		const old = fileFeedback({ route: 'coach', title: 'Shorter', body: 'Plan ten minutes, not fifteen.' });
		expect(await startSession([old.id])).toMatchObject({ started: [] });
		complete.mockResolvedValue(reply({ reply: 'Yes.' }));
		say('do you remember what I asked?', '/today');
		await settled();
		expect(JSON.stringify(JSON.parse(complete.mock.calls[0][0].messages.at(-1).content).notes)).toContain('Plan ten minutes, not fifteen.');
		expect(listFeedback()[0]).toMatchObject({ route: 'coach', status: 'done' });
	});

	it('is kept as unsorted feedback when nobody answers', async () => {
		complete.mockRejectedValue(new Error('down'));
		say('the review button does nothing on my phone', '/x/b2');
		await settled();
		const t = thread();
		expect(t.messages[1]).toMatchObject({ state: 'failed' });
		expect(t.messages[1].text).toContain('kept in the feedback list');
		expect(listFeedback()).toMatchObject([{ route: 'code', status: 'open', title: 'Unsorted: the review button does nothing on my phone', body: 'the review button does nothing on my phone' }]);
	});

	it('is kept, and sent nowhere, when the feature is switched off', async () => {
		saveSettings({ llm: { ...getSettings().llm, chat: false } });
		say('a note for later', '/');
		await settled();
		expect(complete).not.toHaveBeenCalled();
		expect(listFeedback()).toHaveLength(1);
	});

	it('stops looking after three rounds and answers with what it has', async () => {
		complete.mockResolvedValue(reply({ look: [{ what: 'progress' }], reply: 'Still looking.' }));
		say('how am I doing?', '/dashboard');
		await settled();
		expect(complete).toHaveBeenCalledTimes(4);
		expect(JSON.parse(complete.mock.calls[3][0].messages.at(-1).content).mayLook).toBe(false);
		expect(thread().messages[1]).toMatchObject({ state: 'done', text: 'Still looking.' });
	});

	it('reads the app documentation, and nothing it was not offered', async () => {
		complete.mockResolvedValueOnce(reply({ look: [{ what: 'doc', name: 'scoring', section: '' }, { what: 'source', path: 'seed/items/a1.en.json' }, { what: 'source', path: 'src/lib/core/scoring.ts' }, { what: 'files', under: 'rubrics' }] })).mockResolvedValue(reply({ reply: 'Found it.' }));
		say('how is A1 scored?', '/x/a1');
		await settled();
		const found = JSON.parse(complete.mock.calls[1][0].messages.at(-1).content).found;
		expect(found.map((f: any) => f.asked.what)).toEqual(['doc', 'source', 'files']);
		expect(found[0].result.headings.length).toBeGreaterThan(3);
		expect(found[1].result.text).toContain('export');
		expect(found[1].result.text).not.toContain('(cut)');
		expect(found[2].result).toContain('c2-recall.v1.yaml');
	});

	it('gets a long section of the documentation whole', async () => {
		complete.mockResolvedValueOnce(reply({ look: [{ what: 'doc', name: 'design', section: 'The coach' }] })).mockResolvedValue(reply({ reply: 'Read it.' }));
		say('how does the coach work?', '/today');
		await settled();
		const got = JSON.parse(complete.mock.calls[1][0].messages.at(-1).content).found[0].result;
		expect(got.length).toBeGreaterThan(3000);
		expect(got).not.toContain('(cut)');
	});

	it('hides what would give away a conversation recall or a captured word that a drill is asking for', async () => {
		db.insert(schema.attempt).values([
			{ id: 'c_done', exercise: 'C2', lang: 'en', startedAt: Date.now() - 90_000_000, finishedAt: Date.now() - 89_000_000, input: { threadId: 't1', cue: 'J on the invoice', recall: 'RECALLTEXT' }, hintsUsed: 0 },
			{ id: 'c_open', exercise: 'C2', lang: 'en', startedAt: Date.now() - 5000, input: { threadId: 't1', cue: 'J on the invoice' }, hintsUsed: 0 },
			{ id: 'a_open', exercise: 'B2', itemId: 'w1', lang: 'en', startedAt: Date.now() - 5000, input: { answers: [] }, hintsUsed: 0 }
		]).run();
		db.delete(schema.vocabEntry).run();
		db.delete(schema.totLog).run();
		db.insert(schema.vocabEntry).values([{ id: 'v1', word: 'orchard', lang: 'en', useDays: [], itemId: 'w1' }, { id: 'v2', word: 'lantern', lang: 'en', useDays: [], itemId: 'w9' }]).run();
		db.insert(schema.totLog).values({ id: 'tt1', meaning: 'where apples grow', resolution: 'self', word: 'orchard', lang: 'en', itemId: 'w1' }).run();
		complete.mockResolvedValueOnce(reply({ look: [{ what: 'attempt', id: 'c_done' }, { what: 'captures' }, { what: 'attempts', days: 30 }] })).mockResolvedValue(reply({ reply: 'Later.' }));
		say('what did I capture?', '/threads');
		await settled();
		expect(sent()).toContain('lantern');
		for (const leak of ['orchard', 'RECALLTEXT', 'where apples grow']) expect(sent()).not.toContain(leak);
		db.delete(schema.vocabEntry).run();
		db.delete(schema.totLog).run();
	});

	it('does not build the day\'s plan by being asked something', async () => {
		complete.mockResolvedValueOnce(reply({ look: [{ what: 'today' }] })).mockResolvedValue(reply({ reply: 'No plan yet.' }));
		say('what is planned today?', '/');
		await settled();
		expect(db.select().from(schema.dailySession).all()).toHaveLength(0);
	});

	describe('asking for a session', () => {
		const fileOne = async (start: boolean) => {
			complete.mockResolvedValue(reply({ reply: 'On it.', file: [{ route: 'code', title: 'Fix the hint', text: 'The syllable hint is wrong for some words.', start }] }));
			say('fix the hint now', '/x/a1');
			await settled();
			return listFeedback()[0];
		};
		it('leaves the item waiting, and says why, when no hook is set up', async () => {
			const f = await fileOne(true);
			expect(f.status).toBe('open');
			expect(thread().messages[1].text).toBe('On it.\n\n**No session was started.** No session hook is set up (WS_FEEDBACK_WEBHOOK), so it waits in the list.');
			expect(JSON.parse(complete.mock.calls[0][0].messages.at(-1).content).now.sessionsCanStart).toBe(false);
		});
		it('calls the hook with ids only, and marks the item as started', async () => {
			env.feedbackWebhook = 'https://hook.example.test/t';
			const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
			vi.stubGlobal('fetch', fetchMock);
			const f = await fileOne(true);
			expect(f.status).toBe('started');
			expect(fetchMock).toHaveBeenCalledTimes(1);
			const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
			expect(url).toBe('https://hook.example.test/t');
			expect(JSON.parse(String(init.body))).toEqual({ source: 'whetstone-feedback', ids: [f.id] });
		});
		it('starts an item filed earlier when asked, and nothing it made up', async () => {
			const f = await fileOne(false);
			env.feedbackWebhook = 'https://hook.example.test/t';
			const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
			vi.stubGlobal('fetch', fetchMock);
			complete.mockResolvedValue(reply({ reply: 'Started.', start: [f.id, 'f_made_up'] }));
			say('start on the hint now', '/x/a1');
			await settled();
			expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).ids).toEqual([f.id]);
			expect(listFeedback().map((x) => [x.route, x.status])).toEqual([['code', 'started']]);
		});
		it('does not start on the model\'s word alone', async () => {
			env.feedbackWebhook = 'https://hook.example.test/t';
			const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
			vi.stubGlobal('fetch', fetchMock);
			complete.mockResolvedValue(reply({ reply: 'Filed.', file: [{ route: 'code', title: 'Fix the hint', text: 'The syllable hint is wrong.', start: true }] }));
			say('the syllable hint was wrong on that one', '/x/a1');
			await settled();
			expect(fetchMock).not.toHaveBeenCalled();
			expect(listFeedback()[0].status).toBe('open');
		});
		it('does not start anything the owner did not ask to start', async () => {
			env.feedbackWebhook = 'https://hook.example.test/t';
			const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
			vi.stubGlobal('fetch', fetchMock);
			const f = await fileOne(false);
			expect(f.status).toBe('open');
			expect(fetchMock).not.toHaveBeenCalled();
			vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
			expect(await startSession([f.id])).toMatchObject({ started: [] });
			expect(listFeedback()[0].status).toBe('open');
		});
	});

	it('shows in the chat what came of an item closed from outside', async () => {
		complete.mockResolvedValue(reply({ reply: 'Filed.', file: [{ route: 'code', title: 'Fix the hint', text: 'The syllable hint is wrong.' }] }));
		say('the hint is wrong', '/x/a1');
		await settled();
		const before = peek().last;
		await new Promise((r) => setTimeout(r, 3));
		const f = resolve(listFeedback()[0].id.slice(0, 6), 'done', 'Syllables are now counted by the checked list.');
		expect(f).toMatchObject({ status: 'done', resolution: 'Syllables are now counted by the checked list.' });
		const t = thread();
		expect(t.messages.at(-1)).toMatchObject({ role: 'note' });
		expect(t.messages.at(-1)!.text).toContain('Done: Fix the hint');
		expect(t.messages[1].filed[0].status).toBe('done');
		expect(peek().last).toBeGreaterThan(before);
	});
});

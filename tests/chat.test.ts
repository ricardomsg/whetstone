// Every text here is invented.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asksForPlan, asksToStart, bounded, describePage, MAX_FILED, promptFor, safeLook, safeSourcePath, targetFor } from '../src/lib/core/chat';
import { agent, play, reset, sent } from './fake-agent';

vi.mock('@anthropic-ai/claude-agent-sdk', () => import('./fake-agent'));

import { env } from '../src/lib/server/env';
import { db, schema, sqlite } from '../src/lib/server/db';
import { say, settled, thread, peek } from '../src/lib/server/chat';
import { fileFeedback, listFeedback, resolve, setSessionModels, startSession } from '../src/lib/server/feedback';
import { _forget } from '../src/lib/server/coach/notes';
import { writeCoach, appendWork } from '../src/lib/server/journal/store';
import { stepsBlock } from '../src/lib/core/coach';
import { localDate } from '../src/lib/server/dates';
import { saveSettings, getSettings } from '../src/lib/server/settings';
import { POST as feedbackApi } from '../src/routes/api/feedback/+server';

it('takes a lookup from a closed list, bounds its numbers, reads a review or a day of exercises only by date, and takes anything without throwing', () => {
	expect(safeLook({ what: 'attempts', exercise: 'a1', lang: 'pt-BR', days: 9000, limit: -4 })).toEqual({ what: 'attempts', exercise: 'A1', days: 365, limit: 1 });
	expect(safeLook({ what: 'progress', extra: true })).toEqual({ what: 'progress' });
	expect(safeLook({ what: 'review', date: '2026-01-02' })).toEqual({ what: 'review', date: '2026-01-02' });
	expect(safeLook({ what: 'exercises', date: '../x' })).toEqual({ what: 'exercises', date: '' });
	for (const x of [{ what: 'sql', query: 'select 1' }, { what: 'attempt', id: 'a_1; drop' }, { what: 'notes', file: '../../etc' }, { what: 'source', path: 'seed/items/a1.en.json' }, { look: 'all' }, null, 'text', 4, []]) expect(safeLook(x)).toBeNull();
});

it('a session may read the documentation, the rubrics, the source and the command-line tools of the app, and never the items of drills to come, the data, the settings or anything outside', () => {
	for (const p of ['docs/usage.md', 'rubrics/a4-synonym-ladder.v2.yaml', 'src/lib/core/scoring.ts', 'src/routes/history/[id]/+page.server.ts', 'cli/ww.mjs', 'README.md', './src/lib/']) expect(safeSourcePath(p), p).toBeTruthy();
	for (const p of ['seed/items/a1.en.json', 'seed/README.md', 'seed/load.mjs', 'content/prompts/a2.json', 'data/whetstone.db', '.env', '../.env', 'src/../.env', '/etc/passwd', 'src/lib/server/db/migrations/meta/0000_snapshot.json', 'docs/../seed/items/a1.en.json', 'src\\lib', 'src/a b', '', null, 7]) expect(safeSourcePath(p), String(p)).toBeNull();
});

it('an open attempt shows what the page shows and no trace of the answer, and everything once it is finished', () => {
	const prompt = { definition: 'a place where fruit trees grow', accept: ['orchard'], hints: { syllables: 2 }, example: 'They picked apples in the ___.', gapped: 'x', note: 'n', trap: 't', reference: 'r' };
	expect(promptFor(prompt, false)).toEqual({ definition: 'a place where fruit trees grow' });
	expect(targetFor('A1', 'orchard', false)).toBeNull();
	expect(targetFor('A4', 'nice', false)).toBe('nice'); // the flat word stands in the sentence shown
	expect(promptFor(prompt, true)).toBe(prompt);
	expect(targetFor('A1', 'orchard', true)).toBe('orchard');
});

it('takes a request to start work only from the owner\'s own words', () => {
	for (const m of ['start a session on that now', 'Fix it.', 'go ahead', 'trata disso já', 'começa agora', 'Corrige isto']) expect(asksToStart(m)).toBe(true);
	for (const m of ['the hint was wrong', 'why did I get 70?', 'I know that word', 'restart is slow', 'a nota estava errada']) expect(asksToStart(m)).toBe(false);
});

it('takes a request to change today\'s training only from the owner\'s own words', () => {
	for (const m of ['give me a word rush on kitchen things', 'swap the ladder for translation', 'quero mais palavras hoje', 'make today longer']) expect(asksForPlan(m)).toBe(true);
	for (const m of ['why did I get 70?', 'the hint was wrong', 'I liked that game', 'a nota estava errada']) expect(asksForPlan(m)).toBe(false);
});

it('takes the attempt and the language of the page the owner is on from its address, and trusts only a path to be a path', () => {
	expect(describePage('/x/a1?lang=pt-PT&ds=d_1')).toMatchObject({ path: '/x/a1', lang: 'pt-PT' });
	expect(describePage('/history/a_abc123').attemptId).toBe('a_abc123');
	for (const p of ['//evil.test/x', 'https://evil.test', undefined, 12, { a: 1 }]) expect(describePage(p).path).toBe('/');
});

it('cuts long values down to what a prompt can carry', () => {
	const b = bounded({ s: 'x'.repeat(5000), l: Array(100).fill(1), deep: { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } } }) as any;
	expect(b.s.length).toBeLessThan(1600);
	expect(b.l).toHaveLength(40);
	expect(JSON.stringify(b.deep)).toContain('…');
});

describe('a message', () => {
	const tool = (name: string) => (input: object) => ({ tool: `mcp__whetstone__${name}`, input: input as Record<string, unknown> });
	const [look, file, withdraw, start] = ['look', 'file_feedback', 'withdraw_feedback', 'start_work'].map(tool);
	/** Everything the sessions were shown: what they were handed, and what their tools answered. */
	const seen = () => agent.calls.map((c) => c.prompt + c.results.map((r) => r.out).join('\n')).join('\n');
	const attempt = (id: string, finished: boolean) =>
		db.insert(schema.attempt).values({ id, exercise: 'A1', itemId: 'w1', lang: 'en', startedAt: Date.now() - 60_000, finishedAt: finished ? Date.now() - 30_000 : null, input: { answers: [{ text: 'grove', verdict: 'wrong' }], states: [] }, hintsUsed: 1, state: finished ? 'correct' : null, metrics: finished ? { hints: 1 } : null, scores: finished ? { WR: 85 } : null }).run();

	const root = mkdtempSync(join(tmpdir(), 'ws-chat-'));
	afterAll(() => rmSync(root, { recursive: true, force: true }));
	const notes = join(root, 'journal/Whetstone/Coach/Notes');
	const note = (name: string) => readFileSync(join(notes, `${name}.md`), 'utf8');

	beforeEach(() => {
		reset();
		rmSync(root, { recursive: true, force: true });
		mkdirSync(join(root, 'journal/Journal'), { recursive: true });
		Object.assign(env, { journalDir: join(root, 'journal'), provider: 'anthropic', anthropicKey: 'k', feedbackWebhook: '' });
		_forget();
		for (const t of [schema.chatMessage, schema.feedback, schema.attempt, schema.dailySession, schema.judgeEval, schema.llmUsage, schema.item]) db.delete(t).run();
		db.insert(schema.item).values({ id: 'w1', exercise: 'A1', lang: 'en', target: 'orchard', prompt: { definition: 'a place where fruit trees grow', accept: ['fruit garden'], hints: { syllables: 2 }, example: 'They picked apples in the ___.' }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true }).run();
		saveSettings({ llm: { ...getSettings().llm, chat: true }, sessionModels: null });
	});
	afterEach(() => void vi.unstubAllGlobals());

	it('is saved before anyone answers, and the answer arrives on its own', async () => {
		play([], 'Each hint costs **15** points.');
		const t = say('  why did I get 85?  ', '/x/a1?lang=en');
		expect(t.messages.map((m) => [m.role, m.state, m.text])).toEqual([['user', 'done', 'why did I get 85?'], ['assistant', 'pending', '']]);
		expect(t.waiting).toBe(true);
		await settled();
		const after = thread();
		expect(after.waiting).toBe(false);
		expect(after.messages[1]).toMatchObject({ role: 'assistant', state: 'done', html: '<p>Each hint costs <strong>15</strong> points.</p>' });
		expect(after.messages[0].path).toBe('Definition → word (A1), in a drill');
		expect(sent().message).toBe('why did I get 85?');
		expect(peek().last).toBe(after.last);
		expect(after.last).toBeGreaterThan(after.messages[1].at - 1);
	});

	it('never sends the answer of a drill that is still open', async () => {
		attempt('a_before', true); // the same word, answered on an earlier round: it would give the open one away
		attempt('a_open', false);
		play([look({ what: 'attempt', id: 'a_open' }), look({ what: 'attempt', id: 'a_before' }), look({ what: 'attempts', days: 3 })]);
		say('this definition is misleading', '/history/a_open');
		await settled();
		expect(agent.calls[0].results.map((r) => !!r.out)).toEqual([true, true, true]);
		expect(seen()).toContain('a place where fruit trees grow');
		expect(seen()).toContain('grove');
		for (const leak of ['orchard', 'fruit garden', 'syllables', 'They picked apples']) expect(seen()).not.toContain(leak);
	});

	it('sets today\'s session with cards it wrote only when the owner asks', async () => {
		const set = tool('set_today')({ plan: [{ exercise: 'A2', lang: 'en', count: 1, reason: 'r', new: [{ category: 'Things in a kitchen drawer' }] }] });
		play([set], 'Done.');
		say('why did I get 70?', '/');
		await settled();
		expect(agent.calls[0].results[0].out).toContain('nothing was set');
		expect(db.select().from(schema.item).all().some((i) => i.source === 'coach')).toBe(false);
		play([set], 'Set: one Word Rush round, Things in a kitchen drawer.');
		say('give me a word rush on kitchen things now', '/');
		await settled();
		const plan = db.select().from(schema.dailySession).all().at(-1)!.plan as any[];
		expect(plan.map((p) => [p.exercise, p.coach, p.items?.length])).toEqual([['A2', true, 1]]);
		expect(thread().messages.at(-1)!.text).toBe('Set: one Word Rush round, Things in a kitchen drawer.');
	});

	it('sees the whole attempt once it is finished', async () => {
		attempt('a_done', true);
		play([look({ what: 'attempt', id: 'a_done' })]);
		say('why 85?', '/history');
		await settled();
		expect(seen()).toContain('orchard');
		expect(seen()).toContain('fruit garden');
	});

	it('keeps what they say about their training in its notes, save a word a drill is asking for, files what is about the app, and leaves neither the notes nor the journal in the database', async () => {
		attempt('a_done', true);
		attempt('a_open', false);
		const entry = join(root, 'journal/Journal/2026/26.01/A walk.md');
		mkdirSync(dirname(entry), { recursive: true });
		writeFileSync(entry, 'JOURNALTEXT a walk along the river.\n');
		play(
			[
				{ tool: 'Read', input: { file_path: entry } },
				{ tool: 'Write', input: { file_path: 'Notes/Preferences.md', content: '# Preferences\n\n- 2026-01-02: Everyday words, no farm vocabulary\n' } },
				{ tool: 'Write', input: { file_path: `Notes/Log/${localDate()}.md`, content: '- 14:05: Said the farm words bore them\n' } },
				{ tool: 'Write', input: { file_path: 'Notes/Struggles.md', content: '# Struggles\n\n- 2026-01-02: Cannot find orchard\n' } },
				file({ title: 'Second hint is wrong', text: 'On A1 the syllable hint said 2 where the owner counts 3.', attempts: ['a_done', 'a_unknown'] })
			],
			'Noted, and filed the hint.'
		);
		say('too many farm words, and the syllable hint was wrong', '/x/a1');
		await settled();
		expect(agent.calls[0].results.map((r) => !!r.refused)).toEqual([false, false, false, true, false]);
		expect(agent.calls[0].results[0].out).toContain('JOURNALTEXT');
		expect(note('Preferences')).toContain('Everyday words, no farm vocabulary');
		expect(note(`Log/${localDate()}`)).toContain('Said the farm words bore them');
		expect(note('Struggles')).not.toContain('orchard');
		expect(listFeedback().map((f) => [f.route, f.title, f.status, f.context?.attempts])).toEqual([['code', 'Second hint is wrong', 'open', ['a_done']]]);
		const m = thread().messages[1];
		expect(m.text).toBe('Noted, and filed the hint.');
		expect(m.noted).toEqual(['Preferences', `Log/${localDate()}`]);
		expect(m.filed.map((f: any) => [f.route, f.status])).toEqual([['code', 'open']]);
		// the database keeps which files changed and what the session cost, and nothing of the notes or the journal
		const dump = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => JSON.stringify(sqlite.prepare(`SELECT * FROM "${t.name}"`).all())).join('');
		expect(dump).not.toMatch(/Everyday words|bore them|JOURNALTEXT/);
		expect(db.select().from(schema.llmUsage).all().map((u) => [u.feature, u.tokensIn, u.tokensOut])).toEqual([['chat', 10, 5]]);
	});

	it('speaks as the coach: it has its notes, its review for today and its exercises as the owner sees them, and reads a review without the words it chose', async () => {
		const today = localDate();
		const task = (o: object) => ({ title: 'T', instruction: 'Do it.', material: 'MATERIAL about a ferry', criteria: ['CRITERION the ferry time is given'], minutes: 2, kind: 'other', ...o });
		writeCoach(today, `# Coach, for ${today}\n\nREVIEWTEXT you led with the point.\n${stepsBlock([{ exercise: 'E1', lang: 'en', count: 2, reason: 'r', tasks: [task({ title: 'Open task' }), task({ title: 'Prompt task', kind: 'prompt', criteria: ['SECRET it knows there are two bikes'] })] } as any])}`);
		appendWork(today, '## Open task\n\nANSWERTEXT my answer\n');
		writeCoach('2026-01-03', `# Coach, for 2026-01-03\n\nOLDREVIEW the opening was slow.\n${stepsBlock([{ exercise: 'A1', lang: 'en', count: 1, reason: 'r', items: ['w1'] } as any])}`);
		mkdirSync(notes, { recursive: true });
		writeFileSync(join(notes, 'Teaching.md'), '# Teaching\n\n- 2026-01-02: TEACHNOTE compression drills land well\n');
		play([look({ what: 'exercises', date: today }), look({ what: 'review' }), look({ what: 'review', date: '2026-01-03' }), look({ what: 'review', date: today })], 'Because you buried the point twice.');
		say('why did you give me this exercise?', '/x/e1?lang=en');
		await settled();
		const first = sent();
		expect(first.now.coach.review).toContain('REVIEWTEXT');
		expect(first.now.coach.exercises.map((x: any) => [x.title, x.criteria.length, x.hidden])).toEqual([['Open task', 1, 0], ['Prompt task', 0, 1]]);
		expect(JSON.stringify(first.notes)).toContain('TEACHNOTE');
		const found = agent.calls[0].results.map((r) => r.out!);
		expect(found[0]).toContain('ANSWERTEXT');
		expect(JSON.parse(found[1])).toEqual({ dates: [today, '2026-01-03'] });
		expect(JSON.parse(found[2])).toMatchObject({ for: '2026-01-03', review: expect.stringContaining('OLDREVIEW'), exercises: [] });
		expect(JSON.parse(found[3]).exercises.map((x: any) => [x.title, x.criteria.length])).toEqual([['Open task', 1], ['Prompt task', 0]]);
		// the words a review chose are in a block of the file that is never handed over
		expect(seen()).not.toMatch(/w1|<!--/);
		expect(seen()).not.toContain('SECRET');
	});

	it('files only complete feedback, as plain text, about attempts it was shown and no more than the limit for one message, and withdraws only what is open', async () => {
		attempt('a_done', true);
		play([file({ title: '# A bad item', text: `<img src=x> see https://example.test/a [[link]] ${'w '.repeat(3000)}`, attempts: ['a_done', 'made-up', 'a_done'] }), file({ title: '', text: 'No title.' }), file({ title: 'No text' }), ...Array.from({ length: MAX_FILED }, (_, i) => file({ title: `Timer ${i}`, text: 'The drill timer runs while the chat is open.' }))], 'Filed.');
		say('the timer should stop', '/today');
		await settled();
		expect(listFeedback().map((f) => f.title).sort()).toEqual(['A bad item', 'Timer 0', 'Timer 1', 'Timer 2', 'Timer 3']);
		const bad = listFeedback().find((f) => f.title === 'A bad item')!;
		expect(bad.context?.attempts).toEqual(['a_done']);
		expect(bad.body.length).toBeLessThanOrEqual(2000);
		expect(bad.body).not.toMatch(/[<>[\]]|https?:/);
		const done = listFeedback().find((f) => f.title === 'Timer 0')!;
		resolve(done.id, 'done', 'The timer now stops.');
		play([withdraw({ id: bad.id }), withdraw({ id: done.id }), withdraw({ id: 'f_made_up' })], 'Withdrawn.');
		say('forget that, it is fine', '/today');
		await settled();
		expect(sent().now.filed.map((f: any) => f.id)).toContain(bad.id);
		expect(listFeedback().map((f) => [f.title, f.status]).sort()).toEqual([['A bad item', 'dropped'], ['Timer 0', 'done'], ['Timer 1', 'open'], ['Timer 2', 'open'], ['Timer 3', 'open']]);
	});

	it('takes a standing note from before into its notes, and never starts a session on one nor lets it be opened again', async () => {
		const old = fileFeedback({ route: 'coach', title: 'Shorter', body: 'Plan ten minutes, not fifteen.' });
		expect(await startSession([old.id])).toMatchObject({ started: [] });
		say('do you remember what I asked?', '/today');
		await settled();
		expect(JSON.stringify(sent().notes)).toContain('Plan ten minutes, not fifteen.');
		expect(listFeedback()[0]).toMatchObject({ route: 'coach', status: 'done' });
		// open again, it would be copied into the notes a second time
		await expect(feedbackApi({ request: new Request('http://test/api/feedback', { method: 'POST', body: JSON.stringify({ id: old.id, action: 'reopen' }) }) } as any)).rejects.toMatchObject({ status: 409 });
		expect(listFeedback()[0].status).toBe('done');
	});

	it('is kept as unsorted feedback when the session fails or none can run, and not a second time when the session filed it before it broke off', async () => {
		agent.fail = 'throws';
		say('the review button does nothing on my phone', '/x/b2');
		await settled();
		expect(thread().messages[1]).toMatchObject({ state: 'failed' });
		expect(listFeedback()).toMatchObject([{ route: 'code', status: 'open', title: 'Unsorted: the review button does nothing on my phone', body: 'the review button does nothing on my phone' }]);
		env.anthropicKey = '';
		say('the timer is too fast', '/x/a2');
		await settled();
		expect(agent.calls).toHaveLength(1);
		env.anthropicKey = 'k';
		play([file({ title: 'Hint is late', text: 'The first hint comes after the answer.' })]);
		agent.fail = 'ends early';
		say('the hint comes too late', '/x/a1');
		await settled();
		expect(thread().messages.at(-1)).toMatchObject({ state: 'done', filed: [{ title: 'Hint is late' }] });
		expect(listFeedback().map((f) => f.title).sort()).toEqual(['Hint is late', 'Unsorted: the review button does nothing on my phone', 'Unsorted: the timer is too fast']);
	});

	it('is kept, and sent nowhere, when the feature is switched off', async () => {
		saveSettings({ llm: { ...getSettings().llm, chat: false } });
		say('a note for later', '/');
		await settled();
		expect(agent.calls).toEqual([]);
		expect(listFeedback()).toHaveLength(1);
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
		play([look({ what: 'attempt', id: 'c_done' }), look({ what: 'captures' }), look({ what: 'attempts', days: 30 })]);
		say('what did I capture?', '/threads');
		await settled();
		expect(seen()).toContain('lantern');
		for (const leak of ['orchard', 'RECALLTEXT', 'where apples grow']) expect(seen()).not.toContain(leak);
		db.delete(schema.vocabEntry).run();
		db.delete(schema.totLog).run();
	});

	it('does not build the day\'s plan by being asked something', async () => {
		play([look({ what: 'today' })]);
		say('what is planned today?', '/');
		await settled();
		expect(agent.calls[0].results[0].out).toBeTruthy();
		expect(db.select().from(schema.dailySession).all()).toHaveLength(0);
	});

	describe('asking for a session', () => {
		const hook = (status = 200) => {
			env.feedbackWebhook = 'https://hook.example.test/t';
			const fetchMock = vi.fn(async () => new Response('{}', { status }));
			vi.stubGlobal('fetch', fetchMock);
			return fetchMock;
		};
		const waiting = () => fileFeedback({ route: 'code', title: 'Fix the hint', body: 'The syllable hint is wrong for some words.' });

		it('calls the hook with ids, and a model only when reported and named by the owner, for open items they asked to start, and marks them as started', async () => {
			const f = waiting();
			const fetchMock = hook();
			// a model only from what the last session reported, a disabled provider left out
			setSessionModels({ providers: [{ providerInstanceId: 'claudeAgent', models: [{ id: 'model-a', label: 'Family Alpha 2.1' }] }, { providerInstanceId: 'off', constraints: ['Provider instance is disabled.'], models: [{ id: 'model-b' }] }] });
			for (const [model, said] of [['model-b', 'start on the hint now with model-b'], ['claudeAgent/model-a', 'start on the hint now']]) {
				play([start({ ids: [f.id], model })]);
				say(said, '/x/a1');
				await settled();
				expect(agent.calls.at(-1)!.results.at(-1)!.out).toMatch(/not among the models|does not name/);
			}
			expect(fetchMock).not.toHaveBeenCalled();
			play([start({ ids: [f.id, 'f_made_up'], model: 'claudeAgent/model-a' })]);
			say('start on the hint now, on alpha 2.1', '/x/a1');
			await settled();
			expect(sent().now).toMatchObject({ sessionsCanStart: true, sessionModels: { models: [{ model: 'claudeAgent/model-a', name: 'Family Alpha 2.1' }] } });
			expect(fetchMock).toHaveBeenCalledTimes(1);
			const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
			expect(url).toBe('https://hook.example.test/t');
			expect(JSON.parse(String(init.body))).toEqual({ source: 'whetstone-feedback', ids: [f.id], model: { provider: 'claudeAgent', id: 'model-a' } });
			expect(listFeedback().map((x) => x.status)).toEqual(['started']);
		});
		it('starts nothing on the session\'s word alone, nothing once it has read their journal, nothing when the hook fails, and nothing when no hook is set up', async () => {
			const f = waiting();
			play([start({ ids: [f.id] })]);
			const unasked = hook();
			say('the syllable hint was wrong on that one', '/x/a1'); // the session asks, the owner did not
			await settled();
			expect(unasked).not.toHaveBeenCalled();
			// asked for, but after the session opened the journal, where other people's words are
			play([{ tool: 'Grep', input: { pattern: 'hint', path: join(root, 'journal/Journal') } }, start({ ids: [f.id] })]);
			say('fix it now', '/x/a1');
			await settled();
			expect(unasked).not.toHaveBeenCalled();
			play([start({ ids: [f.id] })]);
			const failing = hook(500);
			say('fix it now', '/x/a1');
			await settled();
			expect(failing).toHaveBeenCalledTimes(1);
			env.feedbackWebhook = '';
			say('fix it now', '/x/a1');
			await settled();
			expect(sent().now.sessionsCanStart).toBe(false);
			expect(agent.calls.map((c) => !!c.results.at(-1)!.out)).toEqual([true, true, true, true]);
			expect(listFeedback().map((x) => x.status)).toEqual(['open']);
		});
	});

	it('shows in the chat what came of an item closed from outside', async () => {
		play([file({ title: 'Fix the hint', text: 'The syllable hint is wrong.' })], 'Filed.');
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

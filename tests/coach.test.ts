// Every text here is invented.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fiveOClock, isQuoteFrom, lastDay, oneLine, plain, readSteps, safeNew, safeSteps, stepsBlock, withoutSteps } from '../src/lib/core/coach';
import { sentenceUsesWord } from '../src/lib/core/text';

const complete = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/server/llm/provider', async (orig) => ({ ...(await orig<object>()), complete }));

import { env } from '../src/lib/server/env';
import { db, schema, sqlite } from '../src/lib/server/db';
import { planToday, plannedItem, todayPlan } from '../src/lib/server/planner';
import { runCoach } from '../src/lib/server/coach';
import { localDate } from '../src/lib/server/dates';
import { writeCoach } from '../src/lib/server/journal/store';
import { coachCards, dueCount, ensureCard, heldCount, releaseHeld } from '../src/lib/server/services';
import { overrideScore } from '../src/lib/server/analytics';
import * as E1 from '../src/lib/server/exercises/e1';

const root = mkdtempSync(join(tmpdir(), 'ws-coach-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const DAY = '2026-01-02';
const FOR = '2026-01-03';
const file = (d: string) => join(root, 'journal/Whetstone/Coach', `${d}.md`);

beforeEach(() => {
	rmSync(root, { recursive: true, force: true });
	for (const d of ['journal/Journal', 'journal/Whetstone', 'words']) mkdirSync(join(root, d), { recursive: true });
	env.journalDir = join(root, 'journal');
	env.ownWordsDir = join(root, 'words');
	complete.mockReset();
	for (const t of [schema.attempt, schema.dailySession, schema.judgeEval, schema.llmUsage, schema.reviewLog, schema.card, schema.item]) db.delete(t).run();
	db.insert(schema.item)
		.values(['w1', 'w2', 'w3'].map((id) => ({ id, exercise: 'A1', lang: 'en' as const, target: { w1: 'harbour', w2: 'lantern', w3: 'orchard' }[id], prompt: { definition: 'd', accept: [] }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true })) as any)
		.run();
});

const words = (items: object[], dropped = {}) => writeFileSync(join(root, 'words', `${DAY}.box.json`), JSON.stringify({ day: DAY, items, dropped }));
const reply = (o: object) => complete.mockResolvedValue({ text: JSON.stringify(o), provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' });

describe('what is accepted from the model', () => {
	const offered = new Map([['w1', 'A1:en'], ['w2', 'A1:en'], ['p1', 'A1:pt-PT'], ['s1', 'A4:en']]);
	const step = (o: object) => ({ exercise: 'A1', lang: 'en', count: 5, reason: 'r', ...o }) as any;
	it('refuses unknown and paused exercises, languages, duplicates, and bounds the counts', () => {
		const s = safeSteps([step({ exercise: 'D2' }), step({ exercise: 'A8' }), step({ lang: 'pt-BR' }), step({ count: 900 }), step({}), step({ exercise: 'A4', count: -3 })], { A8: 'paused' }, offered);
		expect(s.map((x) => [x.exercise, x.count])).toEqual([['A1', 20], ['A4', 1]]);
	});
	it('keeps only offered words of the step language', () => {
		expect(safeSteps([step({ items: ['w1', 'w1', 'p1', 'made-up', 'w2'] })], {}, offered)[0].items).toEqual(['w1', 'w2']);
	});
	it('takes items of any exercise, but only of that exercise', () => {
		expect(safeSteps([step({ exercise: 'A4', items: ['w1', 's1'] })], {}, offered)[0].items).toEqual(['s1']);
	});
	it('lets reviews be placed, sized or skipped, in no particular language', () => {
		expect(safeSteps([step({ exercise: 'B2', lang: 'en', count: 0 })], {}, offered)).toEqual([{ exercise: 'B2', lang: 'mixed', count: 0, reason: 'r' }]);
		expect(safeSteps([step({ lang: 'mixed' })], {}, offered)).toEqual([]);
	});
	it('keeps exercises it wrote, bounded, as plain text', () => {
		const t = { title: 'Lead with the point', instruction: 'Rewrite it.\nTwo sentences.', material: 'A ferry <script>x</script> ![p](https://evil.example/p)', criteria: ['15 words or fewer', null, '15 words or fewer'], minutes: 900 };
		const [s] = safeSteps([step({ exercise: 'E1', count: 99, tasks: [t, null, { title: 'no instruction' }, 5] })], {}, offered);
		expect(s).toMatchObject({ count: 1, tasks: [{ instruction: 'Rewrite it.\nTwo sentences.', criteria: ['15 words or fewer'], minutes: 10 }] });
		expect(s.tasks![0].material).not.toMatch(/[<>[\]]|evil/);
		expect(safeSteps([step({ exercise: 'E1', tasks: [] })], {}, offered)).toEqual([]);
		expect(readSteps(stepsBlock([s]))).toEqual([s]);
	});
	it('leaves no fence or address a note app could act on, even in pieces', () => {
		for (const bad of ['~~~dataviewjs\nrun()\n~~~', '``~~`~js', 'https:/<>/evil.example/x', '%<>%x%%', 'w<>ww.evil.example']) {
			expect(plain(bad)).not.toMatch(/~~|%%|evil|`/);
			expect(oneLine(bad)).not.toMatch(/~~|%%|evil|`/);
		}
	});
	it('keeps items it wrote only when they are fair and repeat nothing that was sent', () => {
		const w = { word: 'Lucid', definition: 'Expressed clearly and easy to follow.', example: 'Her ___ account settled the question.' };
		const fresh = (x: object, ex = 'A1', texts: string[] = []) => safeNew(ex, 'en', { ...w, ...x }, texts, sentenceUsesWord);
		expect(fresh({})).toMatchObject({ target: 'lucid', prompt: { accept: ['lucid'], example: 'Her ___ account settled the question.' } });
		expect(fresh({ definition: 'Lucid, clear.' })).toBeNull();
		expect(fresh({ word: 'l33t' })).toBeNull();
		expect(fresh({ accept: ['honestly the boat thing was'] }, 'A1', ['honestly the boat thing was bad'])).toBeNull();
		expect(fresh({ accept: ['easy', 'limpid'] })).toMatchObject({ prompt: { accept: ['lucid', 'limpid'] } });
		expect(fresh({}, 'A1', ['well her lucid or not account settled the question, anyway'])).not.toBeNull();
		expect(fresh({}, 'A1', ['it is EXPRESSED clearly, and easy to follow!'])).toBeNull();
		expect(fresh({ word: 'big', sentence: 'That is a large ask.' }, 'A4')).toBeNull();
		expect(fresh({ word: 'big', sentence: 'That is a big ask.', register: 'casual chat' }, 'A4')).toMatchObject({ target: 'big', prompt: { register: 'casual-chat' } });
		expect(fresh({ category: 'Ways to disagree politely' }, 'A2')).toMatchObject({ prompt: { kind: 'semantic' } });
		expect(safeNew('B3', 'en', w, [], sentenceUsesWord)).toBeNull();
	});
	it('counts a quote only when it was really written', () => {
		expect(isQuoteFrom('the thing is kind of slow', ['Well, the thing is — kind of slow!'])).toBe(true);
		expect(isQuoteFrom('never said at all', ['Well, the thing is slow'])).toBe(false);
	});
	it('reads its own steps back, even when a reason would close the comment', () => {
		const s = [{ exercise: 'A1', lang: 'en' as const, count: 2, reason: 'a --> b' }];
		const md = '# x\n' + stepsBlock(s);
		expect(readSteps(md)).toEqual(s);
		expect(readSteps(md + 'a note added below\n')).toEqual(s);
		expect(withoutSteps(md + 'a note added below\n')).not.toContain('A1');
		expect(readSteps(stepsBlock([{ ...s[0], reason: 'one\u2028two' }]))).toHaveLength(1);
		expect(withoutSteps(md)).not.toContain('coach-plan');
		expect(readSteps('# x\n<!-- coach-plan {broken -->')).toEqual([]);
	});
});

it('writes nothing a note app could load or run', () => {
	for (const bad of ['![x](https://evil.example/?q=boat)', '<img src="https://evil.example/a">', '<!<!----', '`$= app.vault`', '[[Private note]]', 'a\u2028## b', 'www.evil.example/x']) {
		expect(oneLine(`Fine. ${bad} Fine.`)).not.toMatch(/evil\.example|[<>`[\]$\u2028]/);
	}
	expect(oneLine('# not a heading')).toBe('not a heading');
});

it('agrees with the collector on the day when the clock changes', () => {
	const tz = 'Europe/Lisbon';
	expect(lastDay(Date.parse('2026-03-29T04:10:00Z'), tz)).toBe('2026-03-28'); // 05:10 summer time
	expect(lastDay(Date.parse('2026-07-02T03:30:00Z'), tz)).toBe('2026-06-30'); // 04:30
	for (const [d, z] of [['2026-03-29', '2026-03-29T04:00:00Z'], ['2026-10-25', '2026-10-25T05:00:00Z'], ['2026-07-02', '2026-07-02T04:00:00Z'], ['2026-01-02', '2026-01-02T05:00:00Z']]) expect(fiveOClock(d, tz)).toBe(Date.parse(z));
	expect(fiveOClock('2026-07-02', 'Asia/Tokyo')).toBe(Date.parse('2026-07-01T20:00:00Z'));
});

describe('a run', () => {
	const ok = {
		summary: 'You were vague.',
		focus: [{ title: 'Vague nouns', why: 'Name it.', quote: 'the boat thing was bad', better: 'the mooring failed' }, { title: 'Other', why: 'x', quote: 'words never written here', better: 'y' }],
		plan: [{ exercise: 'A1', lang: 'en', count: 2, reason: 'Because of the boat sentence.', items: ['w2', 'w3', 'nope'] }]
	};
	it('writes the review, drops invented quotes, and keeps neither words nor reply in the database', async () => {
		words([{ source: 'message', text: 'Honestly the boat thing was bad today' }], { 'too short': 2 });
		reply(ok);
		expect(await runCoach(DAY)).toMatchObject({ status: 'written', forDate: FOR, steps: 1 });
		const md = readFileSync(file(FOR), 'utf8');
		expect(md).toContain('the boat thing was bad');
		expect(md).not.toContain('never written');
		expect(md).toContain('2 messages were left out');
		const dump = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => JSON.stringify(sqlite.prepare(`SELECT * FROM "${t.name}"`).all())).join('');
		for (const s of ['boat', 'vague', 'Vague', 'mooring']) expect(dump).not.toContain(s);
		expect(dump).toContain('coach-daily');
	});
	it('can review the day so far for the same day, without blocking the nightly review', async () => {
		words([{ source: 'message', text: 'Honestly the boat thing was bad today' }, { source: 'late', text: 'an older boat sentence' }]);
		reply(ok);
		expect(await runCoach(DAY, false, DAY)).toMatchObject({ status: 'written', forDate: DAY });
		expect(readFileSync(file(DAY), 'utf8')).toContain(`1 messages, 1 older messages that arrived late from ${DAY}, so far`);
		expect((await runCoach(DAY)).status).toBe('written');
		expect(existsSync(file(FOR))).toBe(true);
	});
	it('does not run twice for a day, and sends nothing when there is nothing', async () => {
		expect((await runCoach(DAY)).status).toBe('waiting');
		words([]);
		expect((await runCoach(DAY)).status).toBe('nothing');
		expect(complete).not.toHaveBeenCalled();
		words([{ source: 'message', text: 'the boat thing was bad today' }]);
		reply(ok);
		await runCoach(DAY);
		expect((await runCoach(DAY)).status).toBe('exists');
		expect(complete).toHaveBeenCalledTimes(1);
	});
	it('sends only known sources of the right day', async () => {
		words([{ source: 'message', text: 'the boat thing was bad today' }, { source: 'log', text: 'LOGTEXT' }]);
		writeFileSync(join(root, 'words', `${DAY}.other.json`), JSON.stringify({ day: '2026-01-01', items: [{ source: 'message', text: 'OTHERDAY' }] }));
		reply(ok);
		await runCoach(DAY);
		const sent = JSON.stringify(complete.mock.calls);
		expect(sent).toContain('boat thing');
		expect(sent).not.toMatch(/LOGTEXT|OTHERDAY/);
	});
	it('survives nulls, a broken file and a conflict copy, and sends the same entry once', async () => {
		words([{ source: 'journal', text: 'the boat thing was bad today' }]);
		writeFileSync(join(root, 'words', `${DAY}.two.json`), JSON.stringify({ day: DAY, items: [null, { source: 'journal', text: 'The boat thing was  bad today' }] }));
		writeFileSync(join(root, 'words', `${DAY}.three.json`), '{"day":');
		writeFileSync(join(root, 'words', `${DAY}.box.sync-conflict-1.json`), JSON.stringify({ day: DAY, items: [{ source: 'journal', text: 'CONFLICT' }] }));
		reply({ summary: 'Fine.', focus: [null, { title: 'T', why: null, quote: null }], words: null, plan: [{ exercise: 'A1', lang: 'en', count: 'two', items: null }, null] });
		expect(await runCoach(DAY)).toMatchObject({ status: 'written', steps: 1 });
		const sent = JSON.stringify(complete.mock.calls);
		expect(sent.match(/boat thing/gi)).toHaveLength(1);
		expect(sent).not.toContain('CONFLICT');
		expect(readFileSync(file(FOR), 'utf8')).toContain('1 collected files could not be read');
	});
	it('drops a chosen word the review gives away', async () => {
		words([{ source: 'message', text: 'the boat thing was bad today' }]);
		reply({ ...ok, summary: 'You want lanterns here.' });
		await runCoach(DAY);
		expect((readSteps(readFileSync(file(FOR), 'utf8')) as any)[0].items).toEqual(['w3']);
	});
	it('offers seed words only, never words the owner captured', async () => {
		db.update(schema.item).set({ source: 'tot_log' }).run();
		words([{ source: 'message', text: 'the boat thing was bad today' }]);
		reply(ok);
		await runCoach(DAY);
		expect(JSON.stringify(complete.mock.calls)).not.toContain('harbour');
	});
	it('leaves no file when the model fails', async () => {
		words([{ source: 'message', text: 'the boat thing was bad today' }]);
		complete.mockRejectedValue(new Error('down'));
		expect((await runCoach(DAY)).status).toBe('failed');
		expect(existsSync(file(FOR))).toBe(false);
	});
});

describe('the session', () => {
	const steps = [{ exercise: 'A1', lang: 'en' as const, count: 2, reason: 'PRIVATE REASON', items: ['w3', 'w1'] }];
	it('follows the review, keeps its sentences out of the database and its words out of the page', () => {
		writeCoach(localDate(), '# Coach\n' + stepsBlock(steps));
		const row = planToday();
		expect(JSON.stringify(db.select().from(schema.dailySession).all())).not.toContain('PRIVATE REASON');
		const t = todayPlan();
		expect(t.coached).toBe(true);
		expect(t.plan.plan[0]).toMatchObject({ exercise: 'A1', count: 2, reason: 'PRIVATE REASON' });
		expect(JSON.stringify(t)).not.toContain('"w3"');
		expect(plannedItem(row.id, 'A1', 'en')).toBe('w3');
		db.insert(schema.attempt).values({ id: 'a', exercise: 'A1', lang: 'en', itemId: 'w3', dailySessionId: row.id, startedAt: 1 }).run();
		expect(plannedItem(row.id, 'A1', 'en')).toBe('w1');
		sqlite.prepare("UPDATE item SET active = 0 WHERE id = 'w1'").run();
		expect(plannedItem(row.id, 'A1', 'en')).toBeUndefined();
	});
	it('does not serve a chosen word again after a rebuild', () => {
		writeCoach(localDate(), '# Coach\n' + stepsBlock(steps));
		const row = planToday();
		db.insert(schema.attempt).values({ id: 'a', exercise: 'A1', lang: 'en', itemId: 'w3', dailySessionId: row.id, startedAt: 1 }).run();
		const again = planToday(15, 'en');
		expect(plannedItem(again.id, 'A1', 'en')).toBe('w1');
	});
	it.each(['{}', '5', 'null', '[null]', '[{"exercise":"Z9","lang":"en","count":2,"reason":"r"}]', '[{"exercise":"A1","lang":"en","items":{"a":1}}]', '[{"exercise":"A1","lang":"xx"}]', '[{"exercise":"constructor","lang":"en"}]', '[{"broken'])('survives a review whose plan is %s, before and after the session exists', (plan) => {
		const bad = `# Coach\n<!-- coach-plan ${plan} -->\n`;
		writeCoach(localDate(), bad);
		for (const p of todayPlan().plan.plan) expect(['A1', 'A2', 'A4', 'B2', 'B3']).toContain(p.exercise);
		db.delete(schema.dailySession).run();
		writeCoach(localDate(), '# Coach\n' + stepsBlock(steps));
		planToday();
		writeCoach(localDate(), bad);
		expect(() => todayPlan()).not.toThrow();
	});
	it('fills a long session by the rules when the coach chose little, and skips Use it with no words', () => {
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'B3', lang: 'pt-PT', count: 3, reason: 'r' }, { exercise: 'A1', lang: 'en', count: 3, reason: 'r' }]));
		const p = planToday(30, 'mixed').plan as any[];
		expect(p.some((s) => s.exercise === 'B3')).toBe(false);
		expect(p.length).toBeGreaterThan(1);
	});
	it('falls back to the rules without a review, or with the journal folder gone', () => {
		expect(todayPlan().coached).toBe(false);
		db.delete(schema.dailySession).run();
		env.journalDir = '';
		expect(todayPlan().coached).toBe(false);
	});
});

describe('more freedom', () => {
	const task = { title: 'Lead with the point', instruction: 'Rewrite it so the SECRETPOINT comes first.', material: 'SECRETMATERIAL about a ferry.', criteria: ['The point comes first'], minutes: 4 };
	const plan = [
		{ exercise: 'E1', lang: 'en', reason: 'r', tasks: [task, { ...task, title: 'Second' }] },
		{ exercise: 'B2', lang: 'mixed', count: 1, reason: 'r' },
		{ exercise: 'A1', lang: 'en', count: 2, reason: 'r', items: ['w1'], new: [{ word: 'lucid', definition: 'Expressed clearly and easy to follow.', example: 'A ___ account.' }, { word: 'tepid', definition: 'the boat thing was bad today' }] }
	];
	const dump = () => (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => JSON.stringify(sqlite.prepare(`SELECT * FROM "${t.name}"`).all())).join('');
	beforeEach(() => void (env.provider = 'anthropic'));
	afterAll(() => void (env.provider = 'none'));
	const run = async (extra: object = {}) => {
		words([{ source: 'message', text: 'Honestly the boat thing was bad today' }]);
		reply({ summary: 'Fine.', plan, ...extra });
		await runCoach(DAY, false, localDate());
	};

	it('keeps words it wrote as items, drops one that repeats the text, and serves them', async () => {
		await run();
		const items = db.select().from(schema.item).all().filter((i) => i.source === 'coach');
		expect(items.map((i) => i.target)).toEqual(['lucid']);
		const p = planToday(30, 'mixed');
		expect(plannedItem(p.id, 'A1', 'en')).toBe(items[0].id);
	});
	it('drops a written word the review or an exercise gives away', async () => {
		await run({ plan: [{ ...plan[0], tasks: [{ ...task, material: 'A lucid ferry.' }] }, plan[2]] });
		expect(db.select().from(schema.item).all().some((i) => i.source === 'coach')).toBe(false);
	});
	it('runs the coach\'s order, with reviews where it put them', async () => {
		await run();
		ensureCard('w2', []);
		const p = planToday(15, 'mixed').plan as any[];
		expect(p.map((s) => [s.exercise, s.count])).toEqual([['E1', 2], ['B2', 1], ['A1', 2]]);
		expect(JSON.stringify(todayPlan())).not.toContain('SECRET');
	});
	it('can leave reviews out, and a plan that does not mention them keeps them first', async () => {
		ensureCard('w2', []);
		await run({ plan: [plan[0], { exercise: 'B2', lang: 'mixed', count: 0 }] });
		expect((planToday(15, 'mixed').plan as any[]).map((s) => s.exercise)).toEqual(['E1']);
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'A1', lang: 'en', count: 9, reason: 'r' }]));
		expect((planToday(15, 'mixed').plan as any[])[0].exercise).toBe('B2');
	});
	it('takes only the exercises that fit, but always the first', async () => {
		await run();
		expect((planToday(5, 'mixed').plan as any[])[0]).toMatchObject({ exercise: 'E1', count: 1 });
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'E1', lang: 'en', count: 1, reason: 'r', tasks: [{ ...task, minutes: 9 }] }]));
		expect((planToday(5, 'mixed').plan as any[])[0]).toMatchObject({ exercise: 'E1', count: 1 });
	});
	it('holds back only general words, keeps their schedule, and never again what the owner brought back', async () => {
		db.update(schema.item).set({ source: 'tot_log' }).where(eq(schema.item.id, 'w3')).run();
		const [c2, c3] = [ensureCard('w2', []), ensureCard('w3', [])];
		expect(coachCards(Date.now()).map((c) => c.id)).toEqual([c2.id]);
		await run({ reviews: { hold: [c2.id, c3.id, 'nope'] } });
		expect([heldCount(), dueCount()]).toEqual([1, 1]);
		expect(readFileSync(file(localDate()), 'utf8')).toContain('1 held back');
		expect(db.select().from(schema.card).all().find((c) => c.id === c2.id)!.due).toBe(c2.due);
		releaseHeld();
		expect([heldCount(), dueCount(), coachCards(Date.now()).length]).toEqual([0, 2, 0]);
	});
	it('brings a held card back when the coach says so', async () => {
		const c = ensureCard('w2', ['held']);
		expect(dueCount()).toBe(0);
		await run({ reviews: { bring: [c.id] } });
		expect(dueCount()).toBe(1);
	});
	it('grades an exercise, and keeps task, answer and feedback in the journal folder alone', async () => {
		await run();
		const t = E1.next('en');
		if (!('attemptId' in t)) throw new Error('no task');
		expect(E1.next('en')).toMatchObject({ attemptId: t.attemptId });
		complete.mockRejectedValue(new Error('down'));
		await expect(E1.submit(t.attemptId!, 'MYANSWER')).rejects.toMatchObject({ status: 503 });
		reply({ scores: [{ criterion: 'The point comes first', score: 4, why: 'MYWHY' }], verdict: 'MYVERDICT', corrections: [{ yours: 'a', better: 'b', why: 'c' }], example: 'MYEXAMPLE', next: 'MYNEXT' });
		expect(await E1.submit(t.attemptId!, 'MYANSWER\n![x](https://evil.example/x)')).toMatchObject({ score: 75 });
		const md = readFileSync(file(`${localDate()} exercises`), 'utf8');
		for (const s of ['SECRETPOINT', 'SECRETMATERIAL', 'MYANSWER', 'MYWHY', 'MYVERDICT', 'MYEXAMPLE', 'MYNEXT']) {
			expect(md).toContain(s);
			expect(dump()).not.toContain(s);
		}
		expect(md).not.toMatch(/evil/);
		await expect(E1.submit(t.attemptId!, 'again')).rejects.toMatchObject({ status: 404 });
		expect(E1.next('en')).toMatchObject({ left: 1, task: { title: 'Second' } });
	});
	it('a step never asks for more than can still be done', async () => {
		const left = () => (todayPlan().plan.plan as any[]).find((s) => s.exercise === 'E1').count;
		await run({ plan: [plan[0]] });
		planToday(15, 'mixed');
		expect(left()).toBe(2);
		const t = E1.next('en', { dailySessionId: null }) as any; // opened from outside the session
		reply({ scores: [{ criterion: 'c', score: 3, why: '' }], verdict: 'v' });
		await E1.submit(t.attemptId, 'x');
		expect(left()).toBe(1);
		writeCoach(localDate(), '# Coach\n');
		expect(left()).toBe(0);
	});
	it('two copies of a task are one, and an exercise nothing can grade is not planned', async () => {
		await run({ plan: [{ ...plan[0], tasks: [task, task] }] });
		expect((planToday(30, 'mixed').plan as any[])[0]).toMatchObject({ exercise: 'E1', count: 1 });
		env.provider = 'none';
		expect((planToday(30, 'mixed').plan as any[]).some((s) => s.exercise === 'E1')).toBe(false);
	});
	it('a dispute over an exercise keeps no words in the database', async () => {
		await run();
		const t = E1.next('en') as any;
		reply({ scores: [{ criterion: 'c', score: 3, why: '' }], verdict: 'v' });
		await E1.submit(t.attemptId, 'x');
		expect(overrideScore(t.attemptId, 'clarity', 90, 'MYREASON')).toEqual({ scores: { STR: 90 }, feedback: null });
		expect(dump()).not.toMatch(/MYREASON|clarity/);
	});
	it('never offers a word the owner captured, even one the seed has too', () => {
		ensureCard('w1', ['tot_item', 'tot_log']);
		const c = ensureCard('w2', []);
		db.insert(schema.totLog).values({ id: 't1', meaning: 'm', lang: 'en', itemId: 'w2' } as any).run();
		expect(coachCards(Date.now())).toEqual([]);
		db.delete(schema.totLog).run();
		expect(coachCards(Date.now()).map((x) => x.id)).toEqual([c.id]);
	});
	it('a new miss brings a held card back', () => {
		ensureCard('w2', ['held']);
		expect(dueCount()).toBe(0);
		ensureCard('w2', ['a1_hinted']);
		expect(dueCount()).toBe(1);
	});
	it('never writes a word the benchmark or a retired item has', async () => {
		const row = { exercise: 'A1', lang: 'en' as const, prompt: {}, rating: 1500, rd: 200, vol: 0.06, source: 'seed' };
		db.insert(schema.item).values([{ ...row, id: 'b1', target: 'lucid', parallelSet: 1, active: true }, { ...row, id: 'b2', target: 'tepid', parallelSet: 0, active: false }] as any).run();
		await run({ plan: [{ ...plan[2], new: [{ word: 'lucid', definition: 'Expressed clearly.' }, { word: 'tepid', definition: 'Showing little warmth.' }] }] });
		expect(db.select().from(schema.item).all().some((i) => i.source === 'coach')).toBe(false);
	});
	it('a written sentence may not repeat a line the last review quoted', async () => {
		writeCoach(DAY, '# Coach\n\n## Focus\n\n- You: *the old ferry was late again and nobody knew*\n');
		words([{ source: 'message', text: 'something else entirely was said here' }]);
		reply({ summary: 'Fine.', plan: [{ exercise: 'A4', lang: 'en', count: 1, new: [{ sentence: 'The old ferry was late again.', word: 'late' }] }] });
		await runCoach(DAY);
		expect(db.select().from(schema.item).all().some((i) => i.source === 'coach')).toBe(false);
	});
	it('refuses an answer to an exercise the coach has replaced', async () => {
		await run();
		const t = E1.next('en');
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'E1', lang: 'en', count: 1, reason: 'r', tasks: [{ ...task, title: 'Other' }] }]));
		await expect(E1.submit((t as any).attemptId, 'x')).rejects.toMatchObject({ status: 409 });
	});
});

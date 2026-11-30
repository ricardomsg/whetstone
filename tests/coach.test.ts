// Every text here is invented.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fiveOClock, isQuoteFrom, lastDay, oneLine, readSteps, safeSteps, stepsBlock, withoutSteps } from '../src/lib/core/coach';

const complete = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/server/llm/provider', async (orig) => ({ ...(await orig<object>()), complete }));

import { env } from '../src/lib/server/env';
import { db, schema, sqlite } from '../src/lib/server/db';
import { planToday, plannedItem, todayPlan } from '../src/lib/server/planner';
import { runCoach } from '../src/lib/server/coach';
import { localDate } from '../src/lib/server/dates';
import { writeCoach } from '../src/lib/server/journal/store';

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
	for (const t of [schema.attempt, schema.dailySession, schema.judgeEval, schema.llmUsage, schema.item]) db.delete(t).run();
	db.insert(schema.item)
		.values(['w1', 'w2', 'w3'].map((id) => ({ id, exercise: 'A1', lang: 'en' as const, target: { w1: 'harbour', w2: 'lantern', w3: 'orchard' }[id], prompt: { definition: 'd', accept: [] }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true })) as any)
		.run();
});

const words = (items: object[], dropped = {}) => writeFileSync(join(root, 'words', `${DAY}.box.json`), JSON.stringify({ day: DAY, items, dropped }));
const reply = (o: object) => complete.mockResolvedValue({ text: JSON.stringify(o), provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' });

describe('what is accepted from the model', () => {
	const offered = new Map([['w1', 'en'], ['w2', 'en'], ['p1', 'pt-PT']]);
	const step = (o: object) => ({ exercise: 'A1', lang: 'en', count: 5, reason: 'r', ...o }) as any;
	it('refuses unknown and paused exercises, languages, duplicates, and bounds the counts', () => {
		const s = safeSteps([step({ exercise: 'D2' }), step({ exercise: 'A8' }), step({ lang: 'pt-BR' }), step({ count: 900 }), step({}), step({ exercise: 'A4', count: -3 })], { A8: 'paused' }, offered);
		expect(s.map((x) => [x.exercise, x.count])).toEqual([['A1', 10], ['A4', 1]]);
	});
	it('keeps only offered words of the step language', () => {
		expect(safeSteps([step({ items: ['w1', 'w1', 'p1', 'made-up', 'w2'] })], {}, offered)[0].items).toEqual(['w1', 'w2']);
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

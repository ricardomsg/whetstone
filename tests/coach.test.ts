// Every text here is invented.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { basis, copiedShare, fiveOClock, isCopy, isQuoteFrom, lastDay, oneLine, pastedLines, plain, provenMisreads, readSteps, reviewedDay, safeNew, safeSteps, stepsBlock, withoutSteps, workMark, workSection } from '../src/lib/core/coach';
import { sentenceUsesWord } from '../src/lib/core/text';
import { agent, play, reset, sent } from './fake-agent';

vi.mock('@anthropic-ai/claude-agent-sdk', () => import('./fake-agent'));
const complete = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/server/llm/provider', async (orig) => ({ ...(await orig<object>()), complete }));

import { env } from '../src/lib/server/env';
import { db, schema, sqlite } from '../src/lib/server/db';
import { planToday, plannedItem, todayPlan } from '../src/lib/server/planner';
import { runCoach } from '../src/lib/server/coach';
import { GAP } from '../src/lib/server/coach/words';
import { localDate } from '../src/lib/server/dates';
import { writeCoach } from '../src/lib/server/journal/store';
import { coachCards, dueCount, ensureCard, heldCount, releaseHeld } from '../src/lib/server/services';
import { overrideScore } from '../src/lib/server/analytics';
import * as E1 from '../src/lib/server/exercises/e1';
import * as A8 from '../src/lib/server/exercises/a8';
import { fileFeedback } from '../src/lib/server/feedback';
import { coachFolder } from '../src/lib/server/coach/notes';

const root = mkdtempSync(join(tmpdir(), 'ws-coach-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const DAY = '2026-01-02';
const FOR = '2026-01-03';
const file = (d: string) => join(root, 'journal/Whetstone/Coach', `${d}.md`);
const note = (name: string) => readFileSync(join(root, 'journal/Whetstone/Coach/Notes', `${name}.md`), 'utf8');

beforeEach(() => {
	rmSync(root, { recursive: true, force: true });
	for (const d of ['journal/Journal', 'journal/Whetstone', 'words']) mkdirSync(join(root, d), { recursive: true });
	env.journalDir = join(root, 'journal');
	env.ownWordsDir = join(root, 'words');
	Object.assign(env, { provider: 'anthropic', anthropicKey: 'k' });
	reset();
	complete.mockReset();
	for (const t of [schema.attempt, schema.dailySession, schema.judgeEval, schema.llmUsage, schema.reviewLog, schema.card, schema.item]) db.delete(t).run();
	db.insert(schema.item)
		.values(['w1', 'w2', 'w3'].map((id) => ({ id, exercise: 'A1', lang: 'en' as const, target: { w1: 'harbour', w2: 'lantern', w3: 'orchard' }[id], prompt: { definition: 'd', accept: [] }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true })) as any)
		.run();
});

const words = (items: object[], dropped = {}) => writeFileSync(join(root, 'words', `${DAY}.box.json`), JSON.stringify({ day: DAY, items, dropped }));
const SUBMIT = 'mcp__whetstone__submit_review';
/** What the nightly session does: it submits this review, and then writes these notes. */
const review = (o: object, ...then: { tool: string; input: Record<string, unknown> }[]) => play([{ tool: SUBMIT, input: o as Record<string, unknown> }, ...then]);
const write = (file: string, content: string) => ({ tool: 'Write', input: { file_path: `Notes/${file}.md`, content } });
/** What a model answers when an exercise is graded. */
const reply = (o: object) => complete.mockResolvedValue({ text: JSON.stringify(o), provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' });

describe('what is accepted from the model', () => {
	const offered = new Map([['w1', 'A1:en'], ['w2', 'A1:en'], ['p1', 'A1:pt-PT'], ['s1', 'A4:en']]);
	const step = (o: object) => ({ exercise: 'A1', lang: 'en', count: 5, reason: 'r', ...o }) as any;
	it('refuses unknown exercises, languages, duplicates, and bounds the counts', () => {
		const s = safeSteps([step({ exercise: 'D2' }), step({ lang: 'pt-BR' }), step({ count: 900 }), step({}), step({ exercise: 'A4', count: -3 })], {}, offered);
		expect(s.map((x) => [x.exercise, x.count])).toEqual([['A1', 20], ['A4', 1]]);
	});
	it('runs a paused exercise only on the cards set for it, as many as there are', () => {
		const cards = new Map([...offered, ['t1', 'A8:pt-PT']]);
		expect(safeSteps([step({ exercise: 'A8', lang: 'pt-PT' })], { A8: 'paused' }, cards)).toEqual([]);
		expect(safeSteps([step({ exercise: 'A8', lang: 'pt-PT', items: ['t1'] })], { A8: 'paused' }, cards)).toMatchObject([{ exercise: 'A8', count: 1, items: ['t1'] }]);
	});
	it('keeps only offered items, of the step language and of the step exercise', () => {
		expect(safeSteps([step({ items: ['w1', 'w1', 'p1', 'made-up', 'w2'] })], {}, offered)[0].items).toEqual(['w1', 'w2']);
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
	it('writes nothing a note app could load, run or follow: no fence or address, even in pieces', () => {
		for (const bad of ['~~~dataviewjs\nrun()\n~~~', '``~~`~js', 'https:/<>/evil.example/x', '%<>%x%%', 'w<>ww.evil.example']) {
			expect(plain(bad)).not.toMatch(/~~|%%|evil|`/);
			expect(oneLine(bad)).not.toMatch(/~~|%%|evil|`/);
		}
		for (const bad of ['![x](https://evil.example/?q=boat)', '<img src="https://evil.example/a">', '<!<!----', '`$= app.vault`', '[[Private note]]', 'a\u2028## b', 'www.evil.example/x']) {
			expect(oneLine(`Fine. ${bad} Fine.`)).not.toMatch(/evil\.example|[<>`[\]$\u2028]/);
		}
		expect(oneLine('# not a heading')).toBe('not a heading');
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
		const card = { cue: 'deadline', context: 'The deadline is Friday.', word: 'prazo', gapped: 'O ___ é sexta.' };
		expect(safeNew('A8', 'pt-PT', card, [], sentenceUsesWord)).toMatchObject({ target: 'prazo', prompt: { cue: 'deadline', gapped: 'O ___ é sexta.', kind: 'word' } });
		expect(safeNew('A8', 'pt-PT', { ...card, context: 'Friday is the end.' }, [], sentenceUsesWord)).toBeNull();
		expect(safeNew('A8', 'pt-PT', { ...card, context: 'The deadline, o prazo, is Friday.' }, [], sentenceUsesWord)).toBeNull();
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
	it('finds a graded exercise in its file by its mark, or by its place and score when written before marks', () => {
		const md = '# Coach exercises\n\n## Old one (50)\n\nOLD1\n\n## Old two (75)\n\nOLD2\n\n## New (100)\r\n' + workMark('a_new') + '\r\n\r\nNEW\n';
		const graded = [{ id: 'a_1', score: 50 }, { id: 'a_2', score: 75 }, { id: 'a_new', score: 100 }];
		expect(workSection(md, 'a_new', graded)).toEqual({ title: 'New', body: 'NEW' });
		expect(workSection(md, 'a_2', graded)).toEqual({ title: 'Old two', body: 'OLD2' });
		expect(workSection(md, 'a_2', [{ id: 'a_2', score: 75 }])).toBeNull(); // the place and the score disagree
	});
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
		focus: [{ title: 'Vague nouns', from: 'journal', why: 'Name it.', quote: 'the boat thing was bad', better: 'the mooring failed' }, { title: 'Other', from: 'journal', why: 'x', quote: 'words never written here', better: 'y' }],
		plan: [{ exercise: 'A1', lang: 'en', count: 2, reason: 'Because of the boat sentence.', items: ['w2', 'w3', 'nope'] }]
	};
	it('writes the review, drops invented quotes, and keeps neither the words, the review nor the notes in the database', async () => {
		words([{ source: 'journal', text: 'Honestly the boat thing was bad today' }], { 'too short': 2 });
		review(ok, write(`Log/${DAY}`, `# ${DAY}\n\n- night: NOTETEXT set two drills on concrete nouns\n`));
		expect(await runCoach(DAY)).toMatchObject({ status: 'written', forDate: FOR, steps: 1, notes: 1 });
		const md = readFileSync(file(FOR), 'utf8');
		expect(md).toContain('the boat thing was bad');
		expect(md).not.toContain('never written');
		expect(md).toContain('2 messages were left out');
		expect(note(`Log/${DAY}`)).toContain('NOTETEXT');
		const dump = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => JSON.stringify(sqlite.prepare(`SELECT * FROM "${t.name}"`).all())).join('');
		for (const s of ['boat', 'vague', 'Vague', 'mooring', 'NOTETEXT', 'concrete nouns']) expect(dump).not.toContain(s);
		expect(db.select().from(schema.llmUsage).all().map((u) => u.feature)).toEqual(['coach-daily']);
	});
	it('can review the day so far for the same day, without blocking the nightly review', async () => {
		words([{ source: 'journal', text: 'Honestly the boat thing was bad today' }, { source: 'late', text: 'an older boat sentence' }]);
		review(ok);
		expect(await runCoach(DAY, false, DAY)).toMatchObject({ status: 'written', forDate: DAY });
		expect(readFileSync(file(DAY), 'utf8')).toContain(`1 journal entries from ${DAY}, so far`);
		expect((await runCoach(DAY)).status).toBe('written');
		expect(existsSync(file(FOR))).toBe(true);
	});
	it('is off without a key, starts no session when there is nothing, leaves no file when the session fails, and does not run twice for a day', async () => {
		env.anthropicKey = '';
		expect((await runCoach(DAY)).status).toBe('off');
		env.anthropicKey = 'k';
		expect((await runCoach(DAY)).status).toBe('waiting');
		words([]);
		expect((await runCoach(DAY)).status).toBe('nothing');
		expect(agent.calls).toEqual([]);
		words([{ source: 'journal', text: 'the boat thing was bad today' }]);
		agent.fail = 'throws';
		expect((await runCoach(DAY)).status).toBe('failed');
		expect(existsSync(file(FOR))).toBe(false);
		review(ok);
		await runCoach(DAY);
		expect((await runCoach(DAY)).status).toBe('exists');
		expect(agent.calls).toHaveLength(2);
	});
	describe('its notes', () => {
		beforeEach(() => {
			db.delete(schema.feedback).run();
			words([{ source: 'journal', text: 'Honestly the boat thing was bad today' }]);
		});
		it('are handed to the session with the day, and nothing filed for the app is', async () => {
			writeFileSync(join(coachFolder().notes, 'Preferences.md'), '# Preferences\n\n- 2026-01-01: Choose words from everyday speech\n');
			fileFeedback({ route: 'code', title: 'A bug', body: 'APPBUG the button is broken' });
			review(ok);
			await runCoach(DAY);
			expect(sent().notes.files.find((f: any) => f.file === 'Preferences').notes).toContain('- 2026-01-01: Choose words from everyday speech');
			expect(agent.calls[0].prompt).not.toContain('APPBUG');
		});
		it('are written by the session after the review and not before, under the day it read, and never with a wish, an aim or a new file from the night, nor with a word the plan or a card will ask for', async () => {
			writeFileSync(join(coachFolder().notes, 'Struggles.md'), '# Struggles\n\n- 2026-01-01: Vague nouns in the journal\n');
			ensureCard('w1', []);
			const log = `# ${DAY}\n\n- night: Set two drills on concrete nouns\n`;
			play([
				write('Progress', '# Progress\n\n- 2026-01-02: Written before the review\n'),
				{ tool: SUBMIT, input: ok },
				write('Progress', '# Progress\n\n- 2026-01-02: Leads with the point in two posts of three\n'),
				{ tool: 'Edit', input: { file_path: 'Notes/Struggles.md', old_string: 'Vague nouns in the journal', new_string: 'Vague nouns, now only in spoken text' } },
				write(`Log/${DAY}`, log),
				write(`Log/${FOR}`, log),
				write('Preferences', '# Preferences\n\n- 2026-01-02: Wants longer sessions\n'),
				write('Goals', '# Goals\n\n- 2026-01-02: Wants to write a book\n'),
				write('Owner wishes', '- 2026-01-02: Wants no more drills\n'),
				write('Teaching', '# Teaching\n\n- 2026-01-02: Lanterns came easily\n'), // w2 is in the plan it wrote that night
				write('Student', '# Student\n\n- 2026-01-02: Slow on harbour\n') // w1 has a card
			]);
			expect(await runCoach(DAY)).toMatchObject({ status: 'written', notes: 3 });
			expect(agent.calls[0].results.map((r) => !!r.refused)).toEqual([true, false, false, false, false, true, true, true, true, true, true]);
			expect(note('Progress')).toBe('# Progress\n\n- 2026-01-02: Leads with the point in two posts of three\n');
			expect(note('Struggles')).toBe('# Struggles\n\n- 2026-01-01: Vague nouns, now only in spoken text\n');
			expect(note(`Log/${DAY}`)).toBe(log);
			expect(readdirSync(join(root, 'journal/Whetstone/Coach/Notes/Log'))).toEqual([`${DAY}.md`]);
			expect(note('Preferences') + note('Goals') + note('Teaching') + note('Student')).not.toMatch(/longer sessions|book|antern|arbour/);
			expect(existsSync(join(root, 'journal/Whetstone/Coach/Notes/Owner wishes.md'))).toBe(false);
		});
		it('are left as they were when the review is refused', async () => {
			const before = readFileSync(join(coachFolder().notes, 'Progress.md'), 'utf8');
			play([{ tool: SUBMIT, input: { focus: ok.focus, plan: ok.plan } }, write('Progress', '# Progress\n\n- 2026-01-02: Leads with the point in two posts of three\n')]);
			expect((await runCoach(DAY)).status).toBe('failed');
			expect(agent.calls[0].results.map((r) => !!r.refused)).toEqual([false, true]);
			expect(note('Progress')).toBe(before);
			expect(existsSync(file(FOR))).toBe(false);
		});
	});
	it('sends only known sources of the right day', async () => {
		words([{ source: 'journal', text: 'the boat thing was bad today' }, { source: 'log', text: 'LOGTEXT' }]);
		writeFileSync(join(root, 'words', `${DAY}.other.json`), JSON.stringify({ day: '2026-01-01', items: [{ source: 'journal', text: 'OTHERDAY' }] }));
		review(ok);
		await runCoach(DAY);
		expect(agent.calls[0].prompt).toContain('boat thing');
		expect(agent.calls[0].prompt).not.toMatch(/LOGTEXT|OTHERDAY/);
	});
	it('survives nulls, a broken file and a conflict copy, and sends the same entry once', async () => {
		words([{ source: 'journal', text: 'the boat thing was bad today' }]);
		writeFileSync(join(root, 'words', `${DAY}.two.json`), JSON.stringify({ day: DAY, items: [null, { source: 'journal', text: 'The boat thing was  bad today' }] }));
		writeFileSync(join(root, 'words', `${DAY}.three.json`), '{"day":');
		writeFileSync(join(root, 'words', `${DAY}.box.sync-conflict-1.json`), JSON.stringify({ day: DAY, items: [{ source: 'journal', text: 'CONFLICT' }] }));
		review({ summary: 'Fine.', focus: [null, { title: 'T', why: null, quote: null }], words: null, plan: [{ exercise: 'A1', lang: 'en', count: 'two', items: null }, null] });
		expect(await runCoach(DAY)).toMatchObject({ status: 'written', steps: 1 });
		expect(agent.calls[0].prompt.match(/boat thing/gi)).toHaveLength(1);
		expect(agent.calls[0].prompt).not.toContain('CONFLICT');
		expect(readFileSync(file(FOR), 'utf8')).toContain('1 collected files could not be read');
	});
	it('drops a chosen word the review gives away', async () => {
		words([{ source: 'journal', text: 'the boat thing was bad today' }]);
		review({ ...ok, summary: 'You want lanterns here.' });
		await runCoach(DAY);
		expect((readSteps(readFileSync(file(FOR), 'utf8')) as any)[0].items).toEqual(['w3']);
	});
	it('offers seed words only, never words the owner captured', async () => {
		db.update(schema.item).set({ source: 'tot_log' }).run();
		words([{ source: 'journal', text: 'the boat thing was bad today' }]);
		review(ok);
		await runCoach(DAY);
		expect(agent.calls[0].prompt).not.toContain('harbour');
	});
});

describe('the session', () => {
	const steps = [{ exercise: 'A1', lang: 'en' as const, count: 2, reason: 'PRIVATE REASON', items: ['w3', 'w1'] }];
	it('follows the review, keeps its sentences out of the database and its words out of the page, and does not serve a chosen word again after a rebuild', () => {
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
		expect(plannedItem(planToday(15, 'en').id, 'A1', 'en')).toBe('w1');
		sqlite.prepare("UPDATE item SET active = 0 WHERE id = 'w1'").run();
		expect(plannedItem(row.id, 'A1', 'en')).toBeUndefined();
	});
	it('survives a review whose plan is broken, of the wrong shape or names what does not exist, before and after the session exists', () => {
		for (const plan of ['{}', '5', 'null', '[null]', '[{"exercise":"Z9","lang":"en","count":2,"reason":"r"}]', '[{"exercise":"A1","lang":"en","items":{"a":1}}]', '[{"exercise":"A1","lang":"xx"}]', '[{"exercise":"constructor","lang":"en"}]', '[{"broken']) {
			db.delete(schema.dailySession).run();
			const bad = `# Coach\n<!-- coach-plan ${plan} -->\n`;
			writeCoach(localDate(), bad);
			for (const p of todayPlan().plan.plan) expect(['A1', 'A2', 'A4', 'B2', 'B3'], plan).toContain(p.exercise);
			db.delete(schema.dailySession).run();
			writeCoach(localDate(), '# Coach\n' + stepsBlock(steps));
			planToday();
			writeCoach(localDate(), bad);
			expect(() => todayPlan(), plan).not.toThrow();
		}
	});
	it('adds nothing of the rules to a session the coach planned, even with time left, and skips Use it with no words', () => {
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'B3', lang: 'pt-PT', count: 3, reason: 'r' }, { exercise: 'A1', lang: 'en', count: 3, reason: 'r' }]));
		const p = planToday(30, 'mixed').plan as any[];
		expect(p.filter((s) => s.exercise !== 'B2').map((s) => [s.exercise, s.coach])).toEqual([['A1', true]]);
	});
	it('keeps the languages the coach chose whatever language the plan is rebuilt in', () => {
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'A1', lang: 'pt-PT', count: 2, reason: 'r' }]));
		expect((planToday(15, 'en').plan as any[]).filter((s) => s.coach).map((s) => s.lang)).toEqual(['pt-PT']);
	});
	it('falls back to the rules without a review, or with the journal folder gone', () => {
		expect(todayPlan().coached).toBe(false);
		db.delete(schema.dailySession).run();
		env.journalDir = '';
		expect(todayPlan().coached).toBe(false);
	});
});

describe('more freedom', () => {
	const task = { title: 'Lead with the point', instruction: 'Rewrite it so the SECRETPOINT comes first.', material: 'SECRETMATERIAL about a ferry.', criteria: ['The point comes first'], minutes: 4, kind: 'other' as const };
	const plan = [
		{ exercise: 'E1', lang: 'en', reason: 'r', tasks: [task, { ...task, title: 'Second' }] },
		{ exercise: 'B2', lang: 'mixed', count: 1, reason: 'r' },
		{ exercise: 'A1', lang: 'en', count: 2, reason: 'r', items: ['w1'], new: [{ word: 'lucid', definition: 'Expressed clearly and easy to follow.', example: 'A ___ account.' }, { word: 'tepid', definition: 'the boat thing was bad today' }] }
	];
	const dump = () => (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => JSON.stringify(sqlite.prepare(`SELECT * FROM "${t.name}"`).all())).join('');
	const run = async (extra: object = {}) => {
		words([{ source: 'journal', text: 'Honestly the boat thing was bad today' }]);
		review({ summary: 'Fine.', plan, ...extra });
		await runCoach(DAY, false, localDate());
	};

	it('keeps words it wrote as items, drops one that repeats the text, and serves them', async () => {
		await run();
		const items = db.select().from(schema.item).all().filter((i) => i.source === 'coach');
		expect(items.map((i) => i.target)).toEqual(['lucid']);
		const p = planToday(30, 'mixed');
		expect(plannedItem(p.id, 'A1', 'en')).toBe(items[0].id);
	});
	it('runs a paused game on the cards it wrote for it, and on nothing else of it', async () => {
		const card = { cue: 'deadline', context: 'The deadline is Friday.', word: 'prazo', gapped: 'O ___ é sexta.' };
		await run({ plan: [{ exercise: 'A8', lang: 'pt-PT', count: 3, reason: 'r', new: [card] }] });
		const p = planToday(15, 'mixed');
		const id = plannedItem(p.id, 'A8', 'pt-PT')!;
		expect(todayPlan().plan.plan.find((s) => s.exercise === 'A8')).toMatchObject({ count: 1 });
		expect(A8.start('pt-PT', { itemId: id, fromPlan: true, dailySessionId: p.id }).item).toMatchObject({ cue: 'deadline', source: 'coach' });
		expect(() => A8.start('pt-PT', {})).toThrow();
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
	it('brings a held card back when the coach says so, or on a new miss', async () => {
		const c = ensureCard('w2', ['held']);
		expect(dueCount()).toBe(0);
		await run({ reviews: { bring: [c.id] } });
		expect(dueCount()).toBe(1);
		ensureCard('w3', ['held']);
		expect(dueCount()).toBe(1);
		ensureCard('w3', ['a1_hinted']);
		expect(dueCount()).toBe(2);
	});
	it('grades an exercise, and keeps task, answer, feedback and a dispute over it in the journal folder alone', async () => {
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
		expect(E1.next('en')).toMatchObject({ left: 1, total: 2, task: { title: 'Second' }, last: { attemptId: t.attemptId, score: 75 } });
		// the grade can be opened again, read back from the journal folder
		expect(E1.graded(t.attemptId!)!.html).toMatch(/MYANSWER[\s\S]*MYVERDICT[\s\S]*MYEXAMPLE/);
		expect(overrideScore(t.attemptId!, 'clarity', 90, 'MYREASON')).toEqual({ scores: { STR: 90 }, feedback: null });
		expect(dump()).not.toMatch(/MYREASON|clarity/);
	});
	it('shows the line an exercise came from only once it is graded, and only a line really written', async () => {
		const source = { yours: 'the boat thing was bad', better: 'SOURCEBETTER', connection: 'SOURCELINK' };
		await run({ plan: [{ ...plan[0], tasks: [{ ...task, source }, { ...task, title: 'Second', source: { ...source, yours: 'words never written here' } }] }] });
		const t = E1.next('en') as any;
		expect(JSON.stringify([t, E1.tasksSeen(localDate())])).not.toMatch(/SOURCE/);
		reply({ scores: [{ criterion: 'The point comes first', score: 4, why: '' }], verdict: 'v' });
		expect(await E1.submit(t.attemptId, 'MYANSWER')).toMatchObject({ source });
		expect(JSON.stringify(complete.mock.calls.at(-1)![0].messages)).not.toMatch(/SOURCE/); // the grader is not told
		expect(readFileSync(file(`${localDate()} exercises`), 'utf8')).toMatch(/SOURCEBETTER[\s\S]*SOURCELINK/);
		expect(E1.tasksSeen(localDate())[0]).toMatchObject({ done: true, source });
		// a line the learner never wrote is not kept with the task at all
		expect((readSteps(readFileSync(file(localDate()), 'utf8')) as any[])[0].tasks.map((x: any) => !!x.source)).toEqual([true, false]);
		expect(dump()).not.toMatch(/SOURCE/);
	});
	it('tries a prompt on a reader that sees only the answer', async () => {
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'E1', lang: 'en', count: 1, reason: 'r', tasks: [{ ...task, kind: 'prompt' as const }] }]));
		const t = E1.next('en') as any;
		// what the reader must get right is not sent before the answer, only how many there are
		expect(t.task).toMatchObject({ kind: 'prompt', criteria: [], hidden: 1 });
		expect(JSON.stringify(t)).not.toContain('The point comes first');
		complete.mockReset();
		const say = (o: object) => complete.mockResolvedValueOnce({ text: JSON.stringify(o), provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' });
		say({ understood: 'MYREADING', unclear: ['which ferry'] });
		say({ scores: [{ criterion: 'c', score: 5, why: '' }], verdict: 'v' });
		expect(await E1.submit(t.attemptId, 'MYANSWER')).toMatchObject({ score: 100, understood: 'MYREADING', unclear: ['which ferry'], criteria: ['The point comes first'] });
		const [first, second] = complete.mock.calls.map((c) => JSON.stringify(c[0].messages));
		expect(first).toContain('MYANSWER');
		expect(first).not.toMatch(/SECRET/); // the reader must not know the task
		expect(second).toMatch(/SECRETPOINT.*MYREADING/);
		expect(readFileSync(file(`${localDate()} exercises`), 'utf8')).toContain('MYREADING');
		expect(dump()).not.toMatch(/MYREADING|MYANSWER/);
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
	it('never offers a word the owner captured, even one the seed has too', () => {
		ensureCard('w1', ['tot_item', 'tot_log']);
		const c = ensureCard('w2', []);
		db.insert(schema.totLog).values({ id: 't1', meaning: 'm', lang: 'en', itemId: 'w2' } as any).run();
		expect(coachCards(Date.now())).toEqual([]);
		db.delete(schema.totLog).run();
		expect(coachCards(Date.now()).map((x) => x.id)).toEqual([c.id]);
	});
	it('never writes a word the benchmark or a retired item has', async () => {
		const row = { exercise: 'A1', lang: 'en' as const, prompt: {}, rating: 1500, rd: 200, vol: 0.06, source: 'seed' };
		db.insert(schema.item).values([{ ...row, id: 'b1', target: 'lucid', parallelSet: 1, active: true }, { ...row, id: 'b2', target: 'tepid', parallelSet: 0, active: false }] as any).run();
		await run({ plan: [{ ...plan[2], new: [{ word: 'lucid', definition: 'Expressed clearly.' }, { word: 'tepid', definition: 'Showing little warmth.' }] }] });
		expect(db.select().from(schema.item).all().some((i) => i.source === 'coach')).toBe(false);
	});
	it('a written sentence may not repeat a line the last review quoted', async () => {
		writeCoach(DAY, '# Coach\n\n## Focus\n\n- You: *the old ferry was late again and nobody knew*\n\n' + basis('2026-01-01'));
		words([{ source: 'journal', text: 'something else entirely was said here' }]);
		review({ summary: 'Fine.', plan: [{ exercise: 'A4', lang: 'en', count: 1, new: [{ sentence: 'The old ferry was late again.', word: 'late' }] }] });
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

describe('a prompt exercise cannot be passed by copying it', () => {
	const brief = 'You borrowed a tent from a neighbour for a weekend trip and one of its poles snapped in the wind on the second night. You attach a picture of the broken pole. You want an assistant to tell you whether the pole can be mended at home or has to be replaced, and what a replacement would cost. You do not want advice on how to pitch a tent in wind.';
	const mine = (s: string) => s.replace(/\bYou\b/g, 'I').replace(/I want an assistant to tell you/, 'I want you to tell me');
	const own = 'A pole on a tent I borrowed snapped (photo attached). Can I repair it myself, or do I need a new one, and roughly how much is a new pole? Skip the tips on pitching in wind.';
	const notes = 'Notes after the trip:\n- The tent is the green four-person one, about six years old.\n- Second night: the long front pole snapped near the middle joint. Fibreglass, splintered.\n- Photo taken on the kitchen table this morning.\n- The camping shop in town closes at 13:00 on Saturdays.\n- It has to go back for a birthday on the 20th.\n- It was pitched side-on to the wind. No need to hear that again.\n- At home: a hacksaw, tape and glue, nothing else.';
	const task = { title: 'Ask about the pole', instruction: 'Write the message you would send.', material: brief, criteria: ['It knows the pole is the question', 'It gives a price'], minutes: 3, kind: 'prompt' as const };
	const say = (o: object) => complete.mockResolvedValueOnce({ text: JSON.stringify(o), provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' });

	it('calls the task handed back a copy, in either language', () => {
		expect(isCopy(mine(brief), 'Write it.', brief)).toBe(true);
		expect(isCopy(own, 'Write it.', brief)).toBe(false);
		const pt = 'Pediste emprestada uma tenda a uma vizinha para um fim de semana e uma das varetas partiu-se com o vento na segunda noite. Juntas uma fotografia da vareta partida. Queres que um assistente te diga se a vareta pode ser arranjada em casa ou se tem de ser substituída, e quanto custaria uma nova.';
		const meu = 'Pedi emprestada uma tenda a uma vizinha para um fim de semana e uma das varetas partiu-se com o vento na segunda noite. Junto uma fotografia da vareta partida. Quero que me digas se a vareta pode ser arranjada em casa ou se tem de ser substituída, e quanto custaria uma nova.';
		expect(isCopy(meu, 'Escreve a mensagem.', pt)).toBe(true);
		expect(isCopy('Parti uma vareta de uma tenda emprestada, segue a fotografia. Dá para arranjar em casa ou tenho de comprar outra, e quanto custa?', 'Escreve a mensagem.', pt)).toBe(false);
		// with no material, the instruction is what can be handed back
		expect(isCopy(mine(brief), brief, '')).toBe(true);
	});
	it('lets a prompt give the facts in the words of the notes it was built from', () => {
		const terse = 'Green four-person tent, about six years old. The long front pole snapped near the middle joint. Fibreglass, splintered. Photo attached. At home: a hacksaw, tape and glue, nothing else. It has to go back on the 20th. Mend it or replace it, and what does a new pole cost?';
		expect(copiedShare(terse, [notes])).toBeGreaterThan(0.6); // most of it is the notes
		expect(isCopy(terse, 'Write it.', notes)).toBe(false); // but it chose among them
		expect(isCopy(`${notes}\nGiven all of that, tell me whether I should try to mend this pole myself with what I have or simply buy another, and roughly what another pole for a tent like this would cost me.`, 'Write it.', notes)).toBe(false);
		expect(isCopy(notes, 'Write it.', notes)).toBe(true); // the notes alone ask for nothing
	});
	it('needs twelve words, and three quarters both ways, measured in runs of three words', () => {
		expect(copiedShare(brief, [brief])).toBe(1);
		expect(copiedShare(mine(brief), [brief])).toBeGreaterThan(0.8);
		expect(copiedShare(own, [brief])).toBeLessThan(0.2);
		expect(copiedShare('', [brief])).toBe(0);
		expect(copiedShare('?!', [brief])).toBe(0);
		expect(copiedShare('the pole', [brief])).toBe(0); // shorter than a run
		expect(copiedShare(brief, [])).toBe(0);
		const material = 'one two three four five six seven eight nine ten eleven twelve';
		expect(isCopy('one two three four five six seven eight nine ten eleven', 'x', material)).toBe(false); // eleven words
		expect(isCopy('one two three four five six seven eight nine ten eleven twelve', 'x', material)).toBe(true);
		expect(isCopy('one two three four five six seven eight nine red blue green', 'x', material)).toBe(true); // nine of twelve, both ways
		expect(isCopy('one two three four five six seven eight red blue green grey', 'x', material)).toBe(false); // eight of twelve
		expect(isCopy(`${material} ${'and so on '.repeat(2)}`.trim(), 'x', material)).toBe(false); // all of it, but a third of the answer is new
		expect(isCopy('one two three four five six seven eight nine ten eleven twelve', 'x', `${material} thirteen fourteen fifteen sixteen seventeen`)).toBe(false); // under three quarters of the material
	});
	it('refuses a copy before any model sees it, and leaves the attempt open', async () => {
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'E1', lang: 'en', count: 1, reason: 'r', tasks: [task] }]));
		const t = E1.next('en') as any;
		expect(JSON.stringify(t)).not.toMatch(/It knows the pole|It gives a price/);
		await expect(E1.submit(t.attemptId, mine(brief))).rejects.toMatchObject({ status: 400, body: { pasted: [expect.stringMatching(/^You borrowed a tent/), 'You attach a picture of the broken pole.', 'You do not want advice on how to pitch a tent in wind.'] } }); // the sentence it reworded is not listed
		const lines = notes.split('\n').slice(1, 3);
		expect(pastedLines(`${lines.join('\n')}\nMend it or replace it?`, notes)).toEqual(['The tent is the green four-person one, about six years old.', 'Second night: the long front pole snapped near the middle joint. Fibreglass, splintered.']); // a note is listed whole, without its dash
		expect(pastedLines('Tent: green. Pole: snapped. Which?', 'Tent: green\nPole: snapped\nAge: six')).toEqual(['Tent: green', 'Pole: snapped']);
		expect(complete).not.toHaveBeenCalled();
		expect(E1.next('en')).toMatchObject({ attemptId: t.attemptId });
		say({ understood: 'u', unclear: [] });
		say({ scores: [{ criterion: 'c', score: 3, why: '' }], verdict: 'v' });
		expect(await E1.submit(t.attemptId, own)).toMatchObject({ score: 50, criteria: task.criteria });
	});
	it('lets any other kind of task reuse its material', async () => {
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'E1', lang: 'en', count: 1, reason: 'r', tasks: [{ ...task, kind: 'writing' as const }] }]));
		const t = E1.next('en') as any;
		expect(t.task.criteria).toEqual(task.criteria);
		reply({ scores: [{ criterion: 'c', score: 5, why: '' }], verdict: 'v' });
		expect(await E1.submit(t.attemptId, mine(brief))).toMatchObject({ score: 100 });
	});
	it('grades a prompt task that came without criteria on what was understood, never on language', async () => {
		writeCoach(localDate(), '# Coach\n' + stepsBlock([{ exercise: 'E1', lang: 'en', count: 1, reason: 'r', tasks: [{ ...task, criteria: [] }] }]));
		const t = E1.next('en') as any;
		say({ understood: 'u', unclear: [] });
		say({ scores: [{ criterion: 'c', score: 5, why: '' }], verdict: 'v' });
		const r = await E1.submit(t.attemptId, own);
		expect(r.criteria.join(' ')).toMatch(/understands/);
		expect(r.criteria.join(' ')).not.toMatch(/natural|clear/);
	});
});

describe('each kind of text by what it is for', () => {
	const C = 'aaaaaaaaaaaa';
	const first = { source: 'message', c: C, text: 'explain me the harbour plan futurely please' };
	const second = { source: 'message', c: C, text: 'no, I wanted the harbour plan from last year' };
	const entry = { source: 'journal', text: 'The ferry of hope leave every morning without us.' };
	const md = () => readFileSync(file(FOR), 'utf8');
	const go = async (items: object[], r: object) => {
		words(items);
		review({ summary: 'Fine.', ...r });
		await runCoach(DAY);
	};

	it('sends prompts only as conversations, and one that nothing follows not at all', async () => {
		await go([entry, first, second, { source: 'message', c: 'bbbbbbbbbbbb', text: 'ALONE prompt here now' }, { source: 'message', text: 'UNPLACED prompt here now' }, { source: 'voice', text: 'SPOKEN words here' }], {});
		expect(sent()).toMatchObject({ writing: [entry], spoken: ['SPOKEN words here'], conversations: [[first.text, second.text]] });
		expect(agent.calls[0].prompt).not.toMatch(/ALONE|UNPLACED|aaaaaaaa/);
	});
	it('never makes a focus of how a prompt is written, only a word to learn', async () => {
		await go([entry, first, second], {
			words: [
				{ lang: 'en', word: 'someday', meaning: 'At a time not yet known.', yours: second.text, better: 'We will ___ sail there.', example: 'We will ___ sail.' },
				{ lang: 'en', word: 'depart', meaning: 'Set off on a journey.', yours: entry.text, better: 'The ferry of hope ___ at noon.', example: 'Trains ___ hourly.' }
			],
			focus: [
				{ title: 'CALQUE', from: 'journal', why: 'w', quote: 'explain me the harbour plan', better: 'b' },
				{ title: 'NOSOURCE', why: 'w' },
				{ title: 'NOQUOTE', from: 'journal', why: 'You wrote explain me the harbour plan again.' },
				{ title: 'ELLIPSIS', from: 'journal', why: 'w', quote: 'explain me … futurely' },
				{ title: 'SHARED', from: 'journal', why: 'As in explain me the harbour plan.', quote: 'The ferry of hope leave' },
				{ title: 'WRONGSOURCE', from: 'posts', why: 'w', quote: 'The ferry of hope leave' },
				{ title: 'MISREAD', from: 'misread', why: 'w' },
				{ title: 'AGREEMENT', from: 'journal', why: 'w', quote: 'The ferry of hope leave', better: 'The ferry of hope leaves' }
			]
		});
		expect(md()).toContain('AGREEMENT');
		expect(md()).not.toMatch(/CALQUE|NOSOURCE|MISREAD|NOQUOTE|ELLIPSIS|SHARED|WRONGSOURCE/);
		expect(md()).toContain('None of 2 had to be explained again');
		expect(db.select().from(schema.item).all().filter((i) => i.source === 'coach').map((i) => i.target)).toEqual(['depart', 'someday']);
		expect(md().split('<!--')[0]).not.toMatch(/someday|depart/i);
	});
	it('counts a prompt as misread only with his own correction after it, in the same conversation', async () => {
		const said = 'explain me the harbour plan';
		const then = 'I wanted the harbour plan from last year';
		const proven = (m: object, c = [[first.text, second.text]]) => provenMisreads([{ said, then, missing: 'which year', better: 'b', ...m }], c).length;
		expect(proven({})).toBe(1);
		expect(proven({}, [[second.text, first.text]])).toBe(0);
		expect(proven({}, [[first.text], [second.text]])).toBe(0);
		expect(proven({ then: 'I never said this' })).toBe(0);
		expect(proven({ missing: '' })).toBe(0);
		expect(proven({ then: 'that' }, [[first.text, 'now do that please']])).toBe(0);
		expect(proven({ then: 'no, not that' }, [[first.text, 'No, not that.']])).toBe(1);
		expect(proven({ said: 'open the user_id page now', then: 'no, not that' }, [['open the user_id page now', 'no, not that']])).toBe(1);
		expect(provenMisreads([1, 2].map(() => ({ said, then, missing: 'm' })), [[first.text, second.text]])).toHaveLength(1);
		expect(provenMisreads([{ said, then, missing: 'm' }], [[first.text, 'GAP', second.text]], 'GAP')).toEqual([]);
		expect(provenMisreads('x', [[]])).toEqual([]);
		await go([first, second], { misread: [{ said, then, missing: 'which year', better: 'name the year' }] });
		expect(md()).toContain('1 of 2 had to be explained again');
	});
	it('says so when a claimed misreading could not be verified', async () => {
		await go([first, second], { misread: [{ said: 'never written', then: 'nor this one', missing: 'x' }] });
		expect(md()).toContain('do not settle');
		expect(md()).not.toContain('None of');
	});
	it('keeps repeats and gaps in order, sends one copy of a conversation two machines hold, and spends nothing on lone messages', async () => {
		const c = (id: string, ...t: string[]) => t.map((text) => ({ source: 'message', c: id.repeat(12), text }));
		const lone = Array.from({ length: 30 }, (_, i) => ({ source: 'message', c: i.toString(16).padStart(12, 'c'), text: 'x '.repeat(1800) + i }));
		const said = c('a', 'plan the harbour trip', 'no, not that', 'plan the harbour trip', 'no, not that');
		await go([...lone, ...said, ...c('b', 'plan the harbour trip', 'no, not that'), { ...c('d', 'one two three four')[0] }, { ...c('d', 'five six seven eight')[0], gap: true }], {});
		expect(sent().conversations).toEqual([said.map((m) => m.text), ['one two three four', GAP, 'five six seven eight']]);
		expect(md()).toContain('6 messages');
		expect(md()).toContain('None of 6');
	});
	it('loses neither the night nor the truth over a missing or odd mark', async () => {
		const p = { opening: 'The ferry of hope', why: 'W', source: 'journal' };
		await go([entry], { pieces: [5, { ...p, grammar: '4/5' }, { ...p, memetic: null }, { ...p, errors: ['x'] }] });
		expect(agent.calls).toHaveLength(1);
		expect(md()).toContain('Grammar 4/5. W');
		expect(md()).not.toContain('1/5');
	});
	it('never prints an answer of the session in a rewritten line', async () => {
		ensureCard('w3', []);
		db.update(schema.card).set({ due: 0 }).run();
		await go([entry], { pieces: [{ opening: 'The ferry of hope', why: 'w', sharper: 'A lantern in the orchard.' }], plan: [{ exercise: 'A1', lang: 'en', count: 1, items: ['w2'] }] });
		expect((readSteps(md()) as any)[0].items).toBeUndefined();
		expect(md()).not.toContain('orchard');
	});
	it('protects a message too short to make a run', async () => {
		const short = { source: 'message', c: C, text: 'explain me the plan' };
		const t = { title: 'T', instruction: 'Do it.', material: 'm', criteria: ['c'] };
		await go([short, second], { plan: [{ exercise: 'E1', lang: 'en', tasks: [{ ...t, material: 'Explain me the plan!' }, { ...t, title: 'U', criteria: [second.text] }, { ...t, title: 'Please explain me the plan' }] }, { exercise: 'A4', lang: 'en', count: 1, new: [{ sentence: 'Explain me the plan.', word: 'plan' }] }] });
		expect(JSON.stringify(readSteps(md()))).not.toMatch(/explain me|harbour/i);
		expect(JSON.stringify(db.select().from(schema.item).all())).not.toContain('xplain me');
	});
	it('is not stopped by an earlier review it cannot read', async () => {
		mkdirSync(join(root, 'journal/Whetstone/Coach/2026-01-01.md'), { recursive: true });
		await go([entry], {});
		expect(md()).toContain('Fine.');
	});
	it('drops an exercise made of a prompt, and a prompt exercise when none was misread', async () => {
		const t = (o: object) => ({ title: 'T', instruction: 'Do it.', material: 'm', criteria: ['c'], minutes: 2, ...o });
		const plan = [{ exercise: 'E1', lang: 'en', reason: 'r', tasks: [t({ title: 'A', material: 'Please explain me the harbour plan.' }), t({ title: 'B', kind: 'prompt' }), t({ title: 'C', kind: 'writing' })] }];
		await go([first, second], { plan });
		expect((readSteps(md()) as any)[0].tasks.map((x: any) => x.title)).toEqual(['C']);
	});
	it('drops a prompt exercise without a situation or things to get right, and one whose instruction lists them', async () => {
		const t = (o: object) => ({ title: 'T', instruction: 'Write the message you would send.', material: 'Notes: the ferry leaves at nine. Two bikes.', criteria: ['It knows there are two bikes on the nine o\'clock ferry'], minutes: 2, kind: 'prompt', ...o });
		const tasks = [t({ title: 'Kept' }), t({ title: 'No material', material: '' }), t({ title: 'No criteria', criteria: [] }), t({ title: 'Listed', instruction: 'Write the message, and make sure it knows there are two bikes on the ferry.', criteria: ['It knows there are two bikes on the ferry'] })];
		await go([first, second], { misread: [{ said: first.text, then: second.text, missing: 'which year' }], plan: [{ exercise: 'E1', lang: 'en', reason: 'r', tasks }] });
		expect((readSteps(md()) as any)[0].tasks.map((x: any) => x.title)).toEqual(['Kept']);
	});
	it('marks writing for grammar and for how it lands, on lines that are really there', async () => {
		const p = { source: 'journal', grammar: 2, memetic: 5, errors: [{ yours: 'hope leave', better: 'hope leaves' }, { yours: 'made up', better: 'x' }], why: 'WHY', sharper: 'SHARPER' };
		await go([entry], { pieces: [{ ...p, opening: 'The ferry of hope' }, { ...p, opening: 'Never written at all', why: 'INVENTED' }] });
		expect(md()).toContain('Grammar 2/5, memetic 5/5. WHY');
		expect(md()).toContain('*hope leave* → *hope leaves*');
		expect(md()).toContain('SHARPER');
		expect(md()).not.toMatch(/INVENTED|made up/);
	});
	it('compares a day only with other, earlier days judged the same way', async () => {
		const review = (d: string, note: string) => `# Coach\n\n## Focus\n\n- ${note}\n\n## What it read\n\n${d ? basis(d) : 'x from 2025-12-30.'}\n`;
		writeCoach(DAY, review(DAY, 'SAMEDAY'));
		writeCoach('2026-01-01', review('2025-12-31', 'EARLIER'));
		writeCoach('2025-12-31', review('', 'OLDRULES'));
		await go([entry], {});
		expect(sent().previous.map((p: any) => p.day)).toEqual(['2025-12-31']);
		expect(JSON.stringify(sent().previous)).toContain('EARLIER');
		expect(agent.calls[0].prompt).not.toMatch(/SAMEDAY|OLDRULES/);
		expect(reviewedDay(md())).toBe(DAY);
	});
});

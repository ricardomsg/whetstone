// Cards made from the learner's own lines. Every text here is invented.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { agent, play, reset, sent } from './fake-agent';

vi.mock('@anthropic-ai/claude-agent-sdk', () => import('./fake-agent'));
const complete = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/server/llm/provider', async (orig) => ({ ...(await orig<object>()), complete }));

import type { CoachStep } from '../src/lib/core/coach';
import { gives, ownFirst, ownRoom, safeFinding, safeFindings, wordsUsed } from '../src/lib/core/own';
import { refuseRead } from '../src/lib/core/agent';
import { env } from '../src/lib/server/env';
import { db, schema, sqlite } from '../src/lib/server/db';
import { runCoach } from '../src/lib/server/coach';
import { givesAway } from '../src/lib/server/coach/notes';
import { localDate } from '../src/lib/server/dates';
import { planToday } from '../src/lib/server/planner';
import { dueCards, ensureCard, coachCards } from '../src/lib/server/services';
import { ownWaiting } from '../src/lib/server/coach/own';
import * as A1 from '../src/lib/server/exercises/a1';
import { confirmWord, nextReview } from '../src/lib/server/exercises/vocab';

const LINE = 'The harbour plan was limited entirely on the weather that week';
const SPEECH = 'so the captain was talking around it and not saying the thing directly';
const word = { kind: 'word', lang: 'en', word: 'evasive', meaning: 'Avoiding a clear answer.', yours: SPEECH, better: 'The captain was ___ about it.', example: 'His ___ reply settled nothing.', pos: 'adj', syllables: 3 };
const grammar = { kind: 'grammar', lang: 'en', word: 'by', meaning: 'The small word that names what sets the limit.', yours: LINE, better: 'The harbour plan was limited entirely ___ the weather that week.', example: 'Growth is limited ___ supply.' };
const from = { writing: [LINE], spoken: [SPEECH], prompts: [] as string[], all: [LINE, SPEECH] };

describe('a finding', () => {
	it('becomes a card with a neutral text of its own, and their line beside it', () => {
		expect(safeFinding(word, from)).toMatchObject({ kind: 'word', item: { target: 'evasive', prompt: { own: 'word', example: 'His ___ reply settled nothing.' } }, line: { yours: SPEECH, gapped: 'The captain was ___ about it.' } });
		expect(safeFinding(grammar, from)).toMatchObject({ kind: 'grammar', item: { target: 'by' }, line: { gapped: grammar.better } });
	});
	it('needs a line that is really theirs, and a grammatical one from writing', () => {
		expect(safeFinding({ ...word, yours: 'words that were never written here' }, from)).toBeNull();
		expect(safeFinding({ ...grammar, yours: SPEECH }, from)).toBeNull();
		expect(safeFindings([null, 5, {}, word, word, grammar], from).map((f) => f.item.target)).toEqual(['evasive', 'by']);
		expect(safeFindings('nonsense', from)).toEqual([]);
	});
	it('takes a word from a prompt but no grammar, two at most, and after the rest', () => {
		const ASK = 'make the lamp thing go down slowly when the evening starts';
		const asked = { ...from, prompts: [ASK, LINE], writing: [] };
		const w = (word: string) => ({ ...word_, word, yours: ASK, better: `Make the lamp ___ when the evening starts.`, example: 'The lights ___ at nine.' });
		const word_ = { ...word, meaning: 'Grow less bright little by little.' };
		expect(safeFinding(w('dim'), asked)).toMatchObject({ prompt: true, item: { target: 'dim' } });
		expect(safeFinding(grammar, asked)).toBeNull();
		expect(safeFinding({ ...grammar, kind: 'word' }, asked)).toBeNull(); // by another name
		expect(safeFinding({ ...grammar, kind: 'Grammar' }, asked)).toBeNull();
		expect(safeFindings([w('dim'), w('fade'), w('darken'), word], asked).map((f) => f.item.target)).toEqual(['evasive', 'dim', 'fade']);
	});
	it('keeps the line out when it would show the word, and is dropped when nothing is left to show', () => {
		expect(safeFinding({ ...word, better: 'The captain was ___, evasive even.' }, from)).toMatchObject({ line: null });
		expect(safeFinding({ ...word, better: 'No gap in this line.', example: '' }, from)).toBeNull();
		expect(safeFinding({ ...grammar, word: 'on', better: LINE.replace(' on ', ' ___ ') }, from)).toBeNull(); // what they wrote already
	});
	it('is given away by the word, or by a small word only beside its neighbour', () => {
		const line = safeFinding(grammar, from)!.line;
		expect(gives('Sorted by date, it reads well.', ['by'], 'grammar', line)).toBe(false);
		expect(gives('Say limited entirely by the weather.', ['by'], 'grammar', line)).toBe(true);
		expect(gives('Two evasive answers.', ['cagey', 'evasive'], 'word', null)).toBe(true);
	});
	it('takes no answer they wrote already', () => {
		expect(safeFinding({ ...word, accept: ['cagey', 'talking around'] }, from)).toMatchObject({ item: { prompt: { accept: ['evasive', 'cagey'] } }, line: { yours: SPEECH } });
	});
	it('counts a word as used only when it is that word', () => {
		const w = [{ word: 'temper' }, { word: 'hinge on' }];
		expect(wordsUsed(w, ['A temporary fix, and a hinge.'])).toEqual([]);
		expect(wordsUsed(w, ['She tempered it.', 'It will hinge on the tide.'])).toHaveLength(2);
	});
});

it('puts their words first and written exercises last, within the room there is', () => {
	const s = (exercise: string, o: Partial<CoachStep> = {}): CoachStep => ({ exercise, lang: 'en', count: 1, reason: 'r', ...o });
	const en = (id: string) => ({ id, lang: 'en' });
	const pt = (id: string) => ({ id, lang: 'pt-PT' });
	const plan = [s('E1'), s('A4'), s('A1', { count: 3, items: ['x', 'y', 'z'] })];
	const out = ownFirst(plan, [en('a'), en('b'), pt('p'), pt('q')], 3);
	expect(out.map((x) => [x.exercise, x.lang, x.items])).toEqual([['A1', 'en', ['a', 'b', 'x']], ['A1', 'pt-PT', ['p']], ['A4', 'en', undefined], ['E1', 'en', undefined]]);
	expect(ownFirst(plan, [], 5)).toEqual(plan);
	// a step planned longer than the cards that wait keeps its length
	expect(ownFirst([s('A1', { count: 5 })], [en('a'), en('b')], 6)).toMatchObject([{ count: 5, items: ['a', 'b'] }]);
	expect([5, 15, 60].map(ownRoom)).toEqual([3, 8, 12]);
});

describe('from the night to the drill and back', () => {
	const root = mkdtempSync(join(tmpdir(), 'ws-own-'));
	afterAll(() => rmSync(root, { recursive: true, force: true }));
	const DAY = '2026-01-02';
	const coach = join(root, 'journal/Whetstone/Coach');
	const collected = (items: object[], day = DAY) => writeFileSync(join(root, 'words', `${day}.box.json`), JSON.stringify({ day, items, dropped: {} }));
	const submit = (o: object) => ({ tool: 'mcp__whetstone__submit_review', input: { summary: 'Fine.', plan: [], ...o } as Record<string, unknown> });
	const own = () => db.select().from(schema.item).all().filter((i) => i.prompt.own);
	const dump = () => (sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => JSON.stringify(sqlite.prepare(`SELECT * FROM "${t.name}"`).all())).join('');
	const night = async (o: object = {}) => {
		play([submit({ words: [word, grammar], ...o })]);
		return runCoach(DAY, true, localDate());
	};

	beforeEach(() => {
		rmSync(root, { recursive: true, force: true });
		for (const d of ['journal/Journal', 'journal/Whetstone', 'words']) mkdirSync(join(root, d), { recursive: true });
		Object.assign(env, { journalDir: join(root, 'journal'), ownWordsDir: join(root, 'words'), provider: 'anthropic', anthropicKey: 'k' });
		reset();
		complete.mockReset();
		for (const t of [schema.attempt, schema.dailySession, schema.judgeEval, schema.reviewLog, schema.card, schema.vocabEntry, schema.item]) db.delete(t).run();
		collected([{ source: 'journal', text: LINE }, { source: 'voice', text: SPEECH }]);
	});

	it('opens the next session on their lines, and keeps the lines out of the database and the words out of the review', async () => {
		expect((await night()).status).toBe('written');
		expect(own().map((i) => i.target).sort()).toEqual(['by', 'evasive']);
		expect((planToday(15, 'mixed').plan as any[])[0]).toMatchObject({ exercise: 'A1', lang: 'en', count: 2 });
		expect(readFileSync(join(coach, `${localDate()}.md`), 'utf8')).toMatch(/2 cards from your own lines/);
		expect(readFileSync(join(coach, `${localDate()}.md`), 'utf8')).not.toMatch(/evasive/);
		expect(dump()).not.toMatch(/captain|harbour/);
		const lines = join(coach, '.lines.json');
		expect(existsSync(lines)).toBe(true);
		expect(refuseRead(lines, { coach, journal: join(root, 'journal'), words: null, app: '/app' })).toBeTruthy();
		// a note may not name a word that waits, and a small word does not close the notes
		expect([givesAway()('Took an evasive tone'), givesAway()('Eased by practice')]).toEqual([true, false]);
	});
	it('serves the line without the answer, then keeps the word for review and for use, whatever the result', async () => {
		await night({ words: [word] });
		const s = A1.start('en');
		expect(s.item).toMatchObject({ line: { yours: SPEECH, gapped: 'The captain was ___ about it.' } });
		expect(JSON.stringify(s)).not.toContain('evasive');
		expect((await A1.answer(s.attemptId, 'evasive')).done).toBe(true);
		expect(db.select().from(schema.vocabEntry).all()).toMatchObject([{ word: 'evasive', stage: 'learning', sourceSentence: null }]);
		expect(db.select().from(schema.card).all()).toMatchObject([{ tags: ['own'] }]);
		expect(coachCards(Date.now() + 1e10)).toEqual([]);
		expect(dump()).not.toMatch(/captain/);
	});
	it('lets the sentence after a reveal be skipped', async () => {
		await night({ words: [word] });
		const s = A1.start('en');
		A1.hint(s.attemptId, true);
		expect(await A1.sentence(s.attemptId, '', true)).toMatchObject({ ok: true, result: { state: 'revealed' } });
	});
	it('reviews their words before stock ones, and a small word in its line or a new sentence', async () => {
		db.insert(schema.item).values({ id: 'seed', exercise: 'A1', lang: 'en', target: 'lantern', prompt: { definition: 'd' }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true } as any).run();
		db.update(schema.card).set({ due: 1 }).where(eq(schema.card.id, ensureCard('seed', []).id)).run();
		await night({ words: [grammar] });
		await A1.answer(A1.start('en').attemptId, 'by');
		expect(db.select().from(schema.vocabEntry).all()).toEqual([]);
		expect(dueCards(2).map((c) => c.item.target)).toEqual(['lantern']); // not the word just answered: that one waits a day
		db.update(schema.card).set({ due: 2 }).run();
		expect(dueCards(2).map((c) => c.item.target)).toEqual(['by', 'lantern']);
		expect(nextReview('en')).toMatchObject({ mode: 'gap', prompt: expect.stringContaining('___') });
	});
	it('asks once for a review that names an answer to be put right, then leaves that card out', async () => {
		play([submit({ words: [word], summary: 'You were evasive.' }), submit({ words: [word], summary: 'You were evasive.' })]);
		await runCoach(DAY, true, localDate());
		expect(agent.calls[0].results[0].out).toMatch(/Not taken yet.*evasive/);
		expect(agent.calls[0].results[1].out).toMatch(/is written/);
		expect(own()).toEqual([]);
	});
	it('counts a practised word in their own texts once a day, not when misused, and brings back one that went missing again', async () => {
		await night({ words: [word] });
		await A1.answer(A1.start('en').attemptId, 'evasive');
		db.update(schema.card).set({ due: Date.now() + 1e10 }).run();
		const uses = () => db.select().from(schema.vocabEntry).all()[0];
		collected([{ source: 'journal', text: 'His answers were evasive again today.' }, { source: 'voice', text: SPEECH }]);
		await night({ words: [], misused: ['evasive'] });
		expect(uses().productiveUses).toBe(0);
		await night({ words: [] });
		await night({ words: [] });
		expect(sent().wordBank).toMatchObject([{ word: 'evasive', usedThatDay: true }]);
		expect(uses()).toMatchObject({ productiveUses: 1, useDays: [DAY], stage: 'learning' });
		// the same day read again is no second miss
		await night({ words: [word] });
		expect(db.select().from(schema.card).all()[0]).toMatchObject({ sticky: false });
		const NEXT = '2026-01-03';
		collected([{ source: 'voice', text: SPEECH }], NEXT);
		play([submit({ words: [word] })]);
		await runCoach(NEXT, true, localDate());
		expect(own()).toHaveLength(1);
		expect(db.select().from(schema.card).all()[0]).toMatchObject({ sticky: true });
		expect(db.select().from(schema.card).all()[0].due).toBeLessThanOrEqual(Date.now());
	});
	it('leaves room for the other language however many cards wait', async () => {
		const old = Array.from({ length: 20 }, (_, i) => ({ id: `own_${i}`, exercise: 'A1', lang: 'en', target: `word${'abcdefghijklmnopqrst'[i]}`, prompt: { definition: 'd', own: 'word' }, rating: 1500, rd: 200, vol: 0.06, source: 'coach', parallelSet: 0, active: true }));
		db.insert(schema.item).values(old as any).run();
		const PT = 'O barco ficou parado muito tempo no porto por causa do vento';
		collected([{ source: 'journal', text: PT }]);
		await night({ words: [{ ...word, lang: 'pt-PT', word: 'retido', meaning: 'Impedido de sair.', yours: PT, better: 'O barco ficou ___ no porto por causa do vento.', example: 'O comboio ficou ___ na linha.' }] });
		expect((planToday(15, 'mixed').plan as any[]).filter((p) => p.exercise === 'A1').map((p) => [p.lang, p.count])).toEqual([['en', 7], ['pt-PT', 1]]);
	});
	it('keeps a card waiting until it is answered, not only opened', async () => {
		await night({ words: [word] });
		A1.start('en');
		expect(ownWaiting('en').map((i) => i.target)).toEqual(['evasive']);
		await night({ words: [] });
		expect((planToday(15, 'mixed').plan as any[])[0]).toMatchObject({ exercise: 'A1', count: 1, items: [own()[0].id] });
		await A1.answer(A1.start('en').attemptId, 'evasive');
		expect(ownWaiting('en')).toEqual([]);
	});
	it('brings back a word they captured themselves, with the line, and writes no second card', async () => {
		db.insert(schema.vocabEntry).values({ id: 'v1', word: 'evasive', lang: 'en', stage: 'inbox', useDays: [] }).run();
		confirmWord('v1', { lemma: 'evasive', pos: 'adj', definition: 'x', gapped: 'His ___ reply.', examples: [], collocations: [], hints: {} } as any);
		db.update(schema.card).set({ due: Date.now() + 1e10 }).run();
		await night({ words: [word] });
		expect(own()).toEqual([]);
		expect(dueCards(5)).toMatchObject([{ sticky: true, item: { target: 'evasive' } }]);
		expect(nextReview('en')).toMatchObject({ mode: 'gap' });
	});
	it('joins a word still in the inbox instead of entering it twice', async () => {
		db.insert(schema.vocabEntry).values({ id: 'v1', word: 'Evasive', lang: 'en', stage: 'inbox', useDays: [] }).run();
		await night({ words: [word] });
		await A1.answer(A1.start('en').attemptId, 'evasive');
		expect(db.select().from(schema.vocabEntry).all()).toMatchObject([{ id: 'v1', stage: 'learning', itemId: own()[0].id }]);
	});
	it('makes one card of a grammar fault, however the line is put right the second time', async () => {
		await night({ words: [grammar] });
		await night({ words: [{ ...grammar, better: 'The harbour plan was entirely limited ___ the weather that week.' }] });
		expect(own()).toHaveLength(1);
	});
	it('changes nothing in the deck when the review could not be written', async () => {
		await night({ words: [word] });
		await A1.answer(A1.start('en').attemptId, 'evasive');
		db.update(schema.card).set({ due: Date.now() + 1e10 }).run();
		const file = join(coach, `${localDate()}.md`);
		rmSync(file);
		mkdirSync(file); // a folder in the way of the file
		const NEXT = '2026-01-03';
		collected([{ source: 'journal', text: 'His answers were evasive again today.' }, { source: 'voice', text: SPEECH }], NEXT);
		play([submit({ words: [word] })]);
		await runCoach(NEXT, true, localDate()).catch(() => {});
		expect(db.select().from(schema.card).all()).toMatchObject([{ sticky: false }]);
		expect(db.select().from(schema.vocabEntry).all()).toMatchObject([{ productiveUses: 0 }]);
	});
	it('takes another accepted word out of a card when the review names it', async () => {
		const o = { words: [{ ...word, accept: ['cagey'] }], summary: 'You were cagey about it.' };
		play([submit(o), submit(o)]);
		await runCoach(DAY, true, localDate());
		expect(agent.calls[0].results[0].out).toMatch(/Not taken yet/);
		expect(own().map((i) => i.prompt.accept)).toEqual([['evasive']]);
	});
	it('counts a word only in a text of its language', async () => {
		await night({ words: [word] });
		await A1.answer(A1.start('en').attemptId, 'evasive');
		db.update(schema.vocabEntry).set({ word: 'actual' }).run();
		collected([{ source: 'journal', text: 'O plano actual depende do tempo que faz e do porto.' }]);
		await night({ words: [] });
		expect(db.select().from(schema.vocabEntry).all()).toMatchObject([{ productiveUses: 0 }]);
	});
	it('lets the rules fill a session the coach planned nothing for', async () => {
		await night({ words: [word], plan: [] });
		const plan = planToday(15, 'mixed').plan as any[];
		expect(plan[0]).toMatchObject({ exercise: 'A1', lang: 'en', count: 1 });
		expect(plan.length).toBeGreaterThan(1);
	});
	it('never makes a card of a benchmark word', async () => {
		db.insert(schema.item).values({ id: 'b', exercise: 'A1', lang: 'en', target: 'evasive', prompt: { definition: 'd' }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 1, active: true } as any).run();
		await night({ words: [word] });
		expect(own()).toEqual([]);
	});
});

// The nightly coach: reads one day of training and of the owner's own words, writes a review into the journal folder,
// chooses what the next session should work on, and brings its notes on the learner up to date. It runs as one coach
// session (agent.ts), started in the coach's own folder: the session submits the review through a tool, this file
// checks it and writes the file, and the session then writes its notes itself. Neither the words, the review nor the
// notes are kept in the database.
import { z } from 'zod';
import { error } from '@sveltejs/kit';
import { desc, eq } from 'drizzle-orm';
import { db, schema, sqlite } from '../db';
import { localDate } from '../dates';
import { planToday } from '../planner';
import { env } from '../env';
import { getSettings } from '../settings';
import { coachCards, createCoachItem, getSkill, holdCard, unseenItems, zipfOf, type ItemRow } from '../services';
import { PAUSED } from '$lib/content/paused';
import { sentenceUsesWord } from '$lib/core/text';
import { guessLang, journalMetrics } from '$lib/core/journal';
import { addDays, basis, fiveOClock, isQuoteFrom, oneLine, onlyCards, provenMisreads, readSteps, reviewedDay, safeNew, safeSteps, sharesRun, stepsBlock, withoutSteps, workSection, type CoachStep, type CoachTask, type Misread, type NewItem, type TaskSource } from '$lib/core/coach';
import { reviewFields } from '$lib/core/translate';
import { journalAvailable, readCoach, readWork, writeCoach } from '../journal/store';
import { byKind, GAP, ownWords, wordsAvailable } from './words';
import { coachNotes, givesAway } from './notes';
import { session, unready } from './agent';
import { nightBrief } from './brief';
import { knownNow, lookTool } from './look';
import { answersOf, countUses, keepFindings, lineOf, newUses, ownItems, ownKind, ownWaiting, wordBank } from './own';
import { gives, inTurn, ownFirst, ownRoom, safeFindings } from '$lib/core/own';

// Tolerant on purpose: one null or missing field must not cost the night. The plan is checked by safeSteps().
const str = z.preprocess((v) => (typeof v === 'string' ? v : ''), z.string());
const list = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (Array.isArray(v) ? v.filter((x) => x != null) : []), z.array(t));
// anything that is not an object is left out, never a reason to lose the reply
const objs = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []), z.array(t));
const Review = z.object({
	summary: z.string(),
	going_well: list(str),
	focus: objs(z.object({ title: str, from: str, why: str, quote: str, better: str })),
	pieces: objs(z.object({ source: str, opening: str, grammar: z.unknown().optional(), memetic: z.unknown().optional(), errors: objs(z.object({ yours: str, better: str })), why: str, sharper: str })),
	misread: z.unknown().optional(),
	words: z.unknown().optional(), // checked by safeFindings()
	misused: list(str),
	plan: z.unknown().optional(),
	reviews: z.unknown().optional()
});

// What the session is shown of the review's shape. Loose on purpose: the tolerant schema above decides what is taken.
const any = z.array(z.any()).optional();
const SHAPE = { summary: z.string(), going_well: z.array(z.string()).optional(), pieces: any, misread: any, focus: any, words: any, misused: z.array(z.string()).optional(), plan: any, reviews: z.any().optional() };

/** Results only, no answer text: how each exercise went that day, which general words were missed, and how the skills stand. */
function training(day: string) {
	const from = fiveOClock(day, env.timezone);
	const to = fiveOClock(addDays(day, 1), env.timezone);
	const rows = sqlite
		.prepare('SELECT exercise, lang, hints_used h, metrics, scores FROM attempt WHERE finished_at >= ? AND finished_at < ? AND benchmark_run_id IS NULL')
		.all(from, to) as { exercise: string; lang: string; h: number; metrics: string; scores: string }[];
	const by: Record<string, { attempts: number; scores: number[]; hinted: number; tipOfTongue: number }> = {};
	for (const r of rows) {
		const g = (by[`${r.exercise} ${r.lang}`] ??= { attempts: 0, scores: [], hinted: 0, tipOfTongue: 0 });
		const m = JSON.parse(r.metrics ?? '{}') ?? {};
		g.attempts++;
		if (r.h > 0 || m.revealed) g.hinted++;
		if (m.tot) g.tipOfTongue++;
		const v = Object.values(JSON.parse(r.scores ?? '{}') ?? {})[0];
		if (typeof v === 'number') g.scores.push(v);
	}
	// Word by word, for general vocabulary only: how a word the owner captured went is not sent here, only that it is being learnt (wordBank).
	const words = sqlite
		.prepare(
			`SELECT a.exercise, a.lang, i.target word, a.state, a.hints_used hints FROM attempt a JOIN item i ON i.id = a.item_id
			 WHERE a.finished_at >= ? AND a.finished_at < ? AND a.benchmark_run_id IS NULL AND a.exercise IN ('A1', 'A4', 'B2') AND i.source IN ('seed', 'coach') AND coalesce(json_extract(i.prompt, '$.own'), '') != 'grammar' AND i.id NOT IN (SELECT item_id FROM tot_log WHERE item_id IS NOT NULL UNION SELECT item_id FROM vocab_entry WHERE item_id IS NOT NULL) ORDER BY a.finished_at LIMIT 120`
		)
		.all(from, to);
	return {
		words,
		results: Object.entries(by).map(([k, g]) => ({ exercise: k, attempts: g.attempts, averageScore: g.scores.length ? Math.round(g.scores.reduce((a, b) => a + b, 0) / g.scores.length) : null, neededHelp: g.hinted, tipOfTongue: g.tipOfTongue })),
		ratings: (['WR', 'FL', 'PR', 'VOC'] as const).flatMap((d) => (['en', 'pt-PT'] as const).map((l) => ({ skill: d, lang: l, rating: Math.round(getSkill(d, l).rating), uncertainty: Math.round(getSkill(d, l).rd) })))
	};
}

/** The work on the coach's exercises that a day's review reads: that date's file, and what was answered that day of an earlier day's plan. */
function workOn(day: string): string {
	const late = sqlite
		.prepare("SELECT id, json_extract(input, '$.date') d FROM attempt WHERE exercise = 'E1' AND finished_at >= ? AND finished_at < ? AND json_extract(input, '$.date') < ? ORDER BY finished_at")
		.all(fiveOClock(day, env.timezone), fiveOClock(addDays(day, 1), env.timezone), day) as { id: string; d: string }[];
	const sections = late.map((a) => workSection(readWork(a.d), a.id, [])).filter((s) => !!s).map((s) => `## ${s.title}\n\n${s.body}`);
	return [readWork(day), ...sections].filter(Boolean).join('\n\n');
}

/** Cards of each game the coach may choose from, not shown yet: the seed's and its own, nothing personal. A paused game offers only the coach's own cards. */
export function candidates(): ItemRow[] {
	const pick = (ex: string, lang: 'en' | 'pt-PT', n: number) => {
		const all = unseenItems(ex, lang).filter((w) => (PAUSED[ex] ? w.source === 'coach' : w.source === 'seed' || w.source === 'coach'));
		for (let i = all.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[all[i], all[j]] = [all[j], all[i]];
		}
		// what waits of their own words is always offered, ahead of the sample
		return [...all.filter((w) => ownKind(w)), ...all.filter((w) => !ownKind(w))].slice(0, n);
	};
	return [...pick('A1', 'en', 160), ...pick('A1', 'pt-PT', 80), ...(['en', 'pt-PT'] as const).flatMap((l) => [...pick('A4', l, 30), ...pick('A2', l, 20), ...pick('A8', l, 30)])];
}

/** The cards offered to a session, as it is shown them. */
export const offer = (words: ItemRow[]) => ({
	candidateWords: words.filter((w) => w.exercise === 'A1').map((w) => ({ id: w.id, lang: w.lang, word: w.target, ...(ownKind(w) ? { fromTheirWriting: true } : {}) })),
	candidateCards: Object.fromEntries(['A4', 'A2', 'A8'].map((ex) => [ex, words.filter((w) => w.exercise === ex).map(shownCard)]))
});

/** What the coach is shown of a card it may choose: never the answer of a word game. */
export function shownCard(w: ItemRow) {
	if (w.exercise === 'A2') return { id: w.id, lang: w.lang, kind: w.prompt.kind, prompt: w.prompt.prompt };
	if (w.exercise === 'A4') return { id: w.id, lang: w.lang, sentence: w.prompt.sentence, part: w.target };
	return { id: w.id, lang: w.lang, cue: w.prompt.cue, context: w.prompt.context };
}

export type CoachRun = { status: 'written' | 'exists' | 'nothing' | 'waiting' | 'off' | 'failed'; day: string; forDate: string; steps?: number; notes?: number; why?: string };

let running = false;

/** Review one day (05:00 to 05:00). The review is filed under the date of the session it shapes: the day after, unless another is given. */
export async function runCoach(day: string, force = false, forDate = addDays(day, 1)): Promise<CoachRun> {
	if (!wordsAvailable()) error(503, 'The folder of collected words is not mounted (WS_OWN_WORDS_DIR).');
	if (!journalAvailable()) error(503, 'The journal folder is not mounted (WS_JOURNAL_DIR).');
	if (running) error(409, 'The coach is already running');
	const why = getSettings().llm['coach-daily'] === false ? 'The nightly review is switched off in Settings.' : unready();
	if (why) return { status: 'off', day, forDate, why };
	const rerun = !!readCoach(forDate);
	if (rerun && !force) return { status: 'exists', day, forDate };
	running = true;
	try {
		const own = ownWords(day);
		// Nothing collected yet: wait for the collector rather than file a review that would block a better one.
		if (!own.files && !force) return { status: 'waiting', day, forDate };
		const t = training(day);
		if (!own.items.length && !t.results.length) return { status: 'nothing', day, forDate };
		const words = candidates();
		const kinds = byKind(own.items);
		if (!kinds.writing.length && !kinds.spoken.length && !kinds.conversations.length && !t.results.length) return { status: 'nothing', day, forDate };
		const text = kinds.writing.map((i) => i.text).join('\n');
		const lang = guessLang(text.slice(0, 4000));
		const cards = coachCards(fiveOClock(addDays(forDate, 1), env.timezone));
		const previous = earlier(day);
		const work = workOn(day);
		const texts = [...own.items.map((i) => i.text), work, ...previous.map((p) => p.focus)];
		const prompts = kinds.conversations.flat().filter((m) => m !== GAP);
		const drilled = (t.words as { exercise: string; word: string }[]).filter((w) => w.exercise !== 'A4').map((w) => w.word);
		// everything they wrote or said counts as use of a word they practised, a prompt too: this reads which word, not how well
		const bank = wordBank(own.items.map((i) => i.text), fiveOClock(addDays(forDate, 1), env.timezone));
		const spoken = kinds.spoken;
		const writing = kinds.writing.map((i) => i.text);
		let asked = false;
		let written: { steps: number; gives: (text: string) => boolean } | null = null;
		const submit = (raw: Record<string, unknown>): string => {
			if (written) return 'The review is already written. Go on to your notes.';
			const p = Review.safeParse(raw);
			if (!p.success) return `Not taken: ${p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 400)}. Correct it and submit the whole review again.`;
			const r = p.data;
			const misread = provenMisreads(r.misread, kinds.conversations, GAP);
			// A line that becomes a card is not corrected in the review as well, or the card would ask for what was just read.
			const found = safeFindings(r.words, { writing, spoken, prompts, all: texts });
			const shown = shownText(r, misread, checkedSteps(r, words, prompts, misread, [...writing, ...spoken]));
			const told = found.filter((f) => gives(shown, answersOf(f.item), f.kind, f.line));
			if (told.length && !asked) {
				asked = true;
				return `Not taken yet: the review or an exercise names the answer, or a word in "accept", of these cards in "words": ${told.map((f) => f.item.target).join(', ')}. Take it out of the rest of the review, or the card out of "words", and submit the whole review again.`;
			}
			// Still named after that: a card whose own word is there is left out, and one with only another accepted word there loses that word.
			const fair = found.filter((f) => !told.includes(f) || !gives(shown, [f.item.target!], f.kind, f.line)).map((f) => (told.includes(f) ? { ...f, item: { ...f.item, prompt: { ...f.item.prompt, accept: answersOf(f.item).filter((w) => !gives(shown, [w], f.kind, f.line)) } } } : f));
			const kept = keepFindings(fair, day);
			const steps = build(r, words, texts, prompts, misread, [...writing, ...spoken], kept.cards);
			const held = reviews(r.reviews, cards);
			// a rewrite must not name the answer to a card that is due
			const due = [...cards, ...bank].filter((c) => c.due);
			const answers = (s: string) => due.some((c) => sentenceUsesWord(s, c.word));
			const pieces = r.pieces.map((p) => (answers(p.sharper) ? { ...p, sharper: '' } : p));
			const used = newUses(bank, r.misused, day);
			writeCoach(forDate, render(forDate, day, { ...r, pieces }, steps, own, held, kinds, misread, { used: used.length, back: kept.back }));
			// what the review says happened, happens only once it is written
			countUses(used, day);
			kept.settle();
			// The notes come after the review, so a night whose review could not be written leaves them as they were. A note
			// may not name a word the plan, a card or the day's drills hold, nor say what a prompt exercise it just wrote
			// will be judged on.
			const planned = steps.filter((s) => s.exercise !== 'A4').flatMap((s) => s.items ?? []);
			const set = planned.length ? (sqlite.prepare(`SELECT target w FROM item WHERE coalesce(json_extract(prompt, '$.own'), '') != 'grammar' AND id IN (${planned.map(() => '?').join(',')})`).all(...planned) as { w: string | null }[]).map((x) => x.w ?? '') : [];
			const hidden = steps.flatMap((s) => s.tasks ?? []).filter((x) => x.kind === 'prompt').flatMap((x) => x.criteria);
			const also = [...cards.map((c) => c.word), ...drilled, ...set];
			written = { steps: steps.length, gives: (text) => givesAway({ also, hidden })(text) };
			return `The review is written. ${kept.cards.length} of the ${Array.isArray(r.words) ? r.words.length : 0} findings in "words" are cards for the coming sessions, and the session is ${steps.map((s) => `${s.exercise} ${s.lang} ×${s.count}`).join(', ')}. Now bring your notes up to date.`;
		};
		const out = await session({
			run: 'night',
			feature: 'coach-daily',
			brief: nightBrief,
			prompt: JSON.stringify({
				day,
				sessionFor: forDate,
				// asked for again: without this, a session that finds the earlier review declines to write another
				...(rerun ? { rerun: true } : {}),
				training: t,
				metrics: text ? journalMetrics(text, { lang, zipf: (w) => zipfOf(w, lang) }) : null,
				previous,
				// its own memory of the learner: what it wrote on earlier nights and in the chat, where the owner talks to it
				notes: coachNotes(),
				// the exercises it wrote for that day, with the answers and what was said about them
				exerciseWork: work.slice(-20_000),
				session: { minutes: getSettings().sessionMinutes, minutesEach: { A1: 1, A2: 1.5, A4: 3, A8: 1, B2: 0.5, B3: 2, E1: 'as you set it' } },
				...kinds,
				cards,
				// the words they are learning, and which of them stand in this day's texts
				wordBank: bank.slice(0, 120).map(({ id: _id, ...b }) => b),
				...offer(words)
			}),
			tools: [{ name: 'submit_review', about: 'Submit the review of the day and the plan of the next session. The app checks it and writes the review file. Once, unless it is refused.', shape: SHAPE, run: submit }, lookTool(knownNow())],
			day,
			gives: (text) => !!written?.gives(text),
			notesClosed: () => (written ? null : 'Submit the review first: the notes are brought up to date after it is written.'),
			minutes: 25,
			turns: 80,
			effort: 'high',
			budgetUsd: 8
		});
		const done = written as { steps: number } | null;
		if (!done) {
			// its last line says why it stopped; the log stays on the machine that runs the app
			console.error(`nightly coach for ${day} ended without a review:`, oneLine(out?.text ?? '').slice(0, 400) || '(no last message)');
			return { status: 'failed', day, forDate };
		}
		return { status: 'written', day, forDate, steps: done.steps, notes: out?.noted.length ?? 0 };
	} finally {
		running = false;
	}
}

/** The focus of the days before, newest first: only reviews of other, earlier days, written under the same rules. */
function earlier(day: string): { day: string; focus: string }[] {
	const out: { day: string; focus: string }[] = [];
	for (let i = 0; i <= 7; i++) {
		let md: string | null = null;
		try {
			md = readCoach(addDays(day, -i));
		} catch {
			// one review that cannot be read is one comparison fewer
		}
		const of = md ? reviewedDay(md) : null;
		if (!md || !of || of >= day || out.some((o) => o.day === of)) continue;
		const focus = withoutSteps(md).split(/^## /m).find((x) => x.startsWith('Focus')) ?? '';
		out.push({ day: of, focus: focus.split('\n').map(oneLine).join('\n').slice(0, 1500) });
	}
	return out.slice(0, 5);
}

/** The steps the coach planned, with the exercises that are sound. */
function checkedSteps(r: z.infer<typeof Review>, words: ItemRow[], prompts: string[], misread: Misread[], written: string[]): CoachStep[] {
	const offered = new Map(words.map((w) => [w.id, `${w.exercise}:${w.lang}`]));
	// a paused game is kept here for the cards build() writes, and dropped there when it has none
	return safeSteps(r.plan, {}, offered)
		.map((s) => {
			if (!s.tasks) return s;
			// an exercise may not be made of a prompt, and a prompt is trained only when one was misread
			// a prompt task needs a situation and things to get right, and its instruction may not list them: they are shown only with the grade
			const sound = (t: CoachTask) => t.kind !== 'prompt' || (!!misread.length && !!t.material && !!t.criteria.length && !sharesRun(t.criteria, [t.instruction], 5));
			// The line an exercise came from must be theirs, of four words or more, or it is left out. A prompt's wording is
			// never trained, so only a prompt task names a prompt, and only one proven to have been misread.
			const theirs = (t: CoachTask, s: TaskSource) => s.yours.split(' ').length >= 4 && isQuoteFrom(s.yours, t.kind === 'prompt' ? misread.map((m) => m.said) : written);
			const tasks = s.tasks.filter((t) => sound(t) && !sharesRun([t.title, t.instruction, t.material, ...t.criteria], prompts, 5)).map(({ source, ...t }): CoachTask => (source && theirs(t, source) ? { ...t, source } : t));
			return { ...s, tasks, count: tasks.length };
		})
		.filter((s) => !s.tasks || s.tasks.length);
}

/** Everything of the review and its exercises that the owner reads before or during the session. */
const shownText = (r: z.infer<typeof Review>, misread: Misread[], steps: CoachStep[]) =>
	[r.summary, ...r.going_well, ...r.focus.flatMap((x) => Object.values(x)), ...r.pieces.flatMap((p) => [p.why, p.sharper, ...p.errors.map((e) => e.better)]), ...misread.flatMap((m) => [m.said, m.then, m.missing, m.better]), ...steps.flatMap((s) => [s.reason, ...(s.tasks ?? []).flatMap((t) => [t.title, t.instruction, t.material, ...t.criteria, ...Object.values(t.source ?? {})])])].join('\n');

/**
 * The plan as the app will run it: the coach's own items are kept in the item table, and what would give an answer away
 * is left out. With "mine", the cards made from their lines that night, the session opens on their own words: those
 * first, then what still waits from earlier nights.
 */
function build(r: z.infer<typeof Review>, words: ItemRow[], texts: string[], prompts: string[], misread: Misread[], written: string[], mine?: { id: string; lang: string }[]): CoachStep[] {
	const raw = Array.isArray(r.plan) ? (r.plan as Record<string, unknown>[]).filter((s) => s && typeof s === 'object') : [];
	const byId = new Map(words.map((w) => [w.id, w]));
	const steps = checkedSteps(r, words, prompts, misread, written);
	const shown = shownText(r, misread, steps);
	// a card whose answer the review names is dropped; an A4 part and an A2 category are shown anyway, so they are no answer
	const named = (w: ItemRow | undefined) => !!w && (ownKind(w) ? gives(shown, answersOf(w), ownKind(w)!, lineOf(w)) : (w.exercise === 'A1' || w.exercise === 'A8') && [w.target ?? '', ...((w.prompt.accept as string[]) ?? [])].some((x) => x && sentenceUsesWord(shown, x)));
	const withCards = steps.map(({ items, ...s }) => {
		const own = raw.find((x) => x.exercise === s.exercise && x.lang === s.lang)?.new;
		const fresh = (Array.isArray(own) ? own : [])
			.slice(0, s.count)
			.map((n) => safeNew(s.exercise, s.lang, n, texts, sentenceUsesWord))
			.filter((n): n is NewItem => !!n && !((n.exercise === 'A1' || n.exercise === 'A8') && [n.target!, ...((n.prompt.accept as string[]) ?? [])].some((x) => sentenceUsesWord(shown, x))))
			.map((n) => (n.exercise === 'A8' ? { ...n, prompt: { ...n.prompt, ...reviewFields(String(n.prompt.cue), String(n.prompt.context), String(n.prompt.gapped), n.lang) } } : n))
			.map((n) => createCoachItem(n)?.id)
			.filter((id): id is string => !!id);
		const ids = [...new Set([...fresh, ...(items ?? []).filter((id) => !named(byId.get(id)))])].slice(0, s.count);
		return ids.length ? { ...s, items: ids } : s;
	});
	const planned = onlyCards(withCards, PAUSED);
	if (!mine) return planned;
	const older = (['en', 'pt-PT'] as const).map((l) => ownWaiting(l).filter((w) => !named(w) && !mine.some((m) => m.id === w.id)));
	return ownFirst(planned, [...mine, ...inTurn(older[0], older[1])], ownRoom(getSettings().sessionMinutes));
}

/** Hold back and bring back review cards, among those offered. */
function reviews(raw: unknown, cards: ReturnType<typeof coachCards>): { held: number; brought: number } {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const ids = (x: unknown) => new Set(Array.isArray(x) ? x.filter((i) => typeof i === 'string') : []);
	const [hold, bring] = [ids(r.hold), ids(r.bring)];
	let held = 0;
	let brought = 0;
	for (const c of cards) {
		if (!c.held && hold.has(c.id)) (holdCard(c.id, true), held++);
		else if (c.held && bring.has(c.id) && !hold.has(c.id)) (holdCard(c.id, false), brought++);
	}
	return { held, brought };
}

function render(forDate: string, day: string, r: z.infer<typeof Review>, steps: CoachStep[], own: ReturnType<typeof ownWords>, cards: { held: number; brought: number }, kinds: ReturnType<typeof byKind>, misread: Misread[], bank: { used: number; back: number }): string {
	const one = oneLine;
	const writing = kinds.writing.map((i) => i.text);
	const texts = [...writing, ...kinds.spoken];
	const prompts = kinds.conversations.flat().filter((m) => m !== GAP);
	const from: Record<string, string[]> = { posts: kinds.writing.filter((w) => w.source === 'posts').map((w) => w.text), journal: kinds.writing.filter((w) => w.source === 'journal').map((w) => w.text), spoken: kinds.spoken };
	const ofPrompts = (...s: string[]) => sharesRun(s, prompts, 4) && !sharesRun(s, texts, 4);
	// What is wrong with a prompt is whether it was understood. A point stands on a line of the text it names, on the training, or on a proven misreading.
	const focus = r.focus.filter((f) => {
		if (f.from === 'misread') return misread.some((m) => isQuoteFrom(f.quote, [m.said]) || isQuoteFrom(m.said, [f.quote]));
		if (ofPrompts(f.title, f.why, f.better)) return false;
		return f.from === 'training' || (Object.hasOwn(from, f.from) && isQuoteFrom(f.quote, from[f.from]));
	});
	const grade = (x: unknown) => Math.round(Number(String(x ?? '').match(/^[1-5](?:\.\d+)?(?=$|\/)/)?.[0])) || null;
	const n = (s: string) => own.items.filter((i) => i.source === s).length;
	const read = [['journal', 'journal entries'], ['voice', 'voice journals'], ['posts', 'files of posts'], ['message', 'messages'], ['late', 'older messages that arrived late']].filter(([k]) => n(k)).map(([k, l]) => `${n(k)} ${l}`).join(', ') || 'no text of yours';
	const out = [`# Coach, for ${forDate}`, '', one(r.summary), ''];
	if (r.going_well.length) out.push('## Going well', '', ...r.going_well.slice(0, 3).map((g) => `- ${one(g)}`), '');
	if (focus.length) {
		out.push('## Focus', '');
		for (const f of focus.slice(0, 3)) {
			out.push(`- **${one(f.title)}.** ${one(f.why)}`);
			// a quote the author never wrote is a made-up one: leave it out
			if (f.quote && f.from !== 'training' && isQuoteFrom(f.quote, f.from === 'misread' ? prompts : texts)) out.push(`  - You: *${one(f.quote)}*${f.better ? ` Better: *${one(f.better)}*` : ''}`);
		}
		out.push('');
	}
	const pieces = r.pieces.filter((p) => p.opening && isQuoteFrom(p.opening, writing, 4)).slice(0, 8);
	if (pieces.length) {
		out.push('## Your writing', '');
		for (const p of pieces) {
			const marks = [grade(p.grammar) && `Grammar ${grade(p.grammar)}/5`, grade(p.memetic) && `memetic ${grade(p.memetic)}/5`].filter(Boolean).join(', ');
			out.push(`- *${one(p.opening)}…* ${marks ? `${marks[0].toUpperCase()}${marks.slice(1)}. ` : ''}${one(p.why)}`);
			for (const e of p.errors.slice(0, 6)) if (e.better && isQuoteFrom(e.yours, writing, 2)) out.push(`  - *${one(e.yours)}* → *${one(e.better)}*`);
			if (p.sharper) out.push(`  - Sharper: *${one(p.sharper)}*`);
		}
		out.push('');
	}
	if (kinds.conversations.length) {
		const total = prompts.length;
		const claimed = Array.isArray(r.misread) && r.misread.length > 0;
		out.push('## Prompts', '', misread.length ? `${misread.length} of ${total} had to be explained again:` : claimed ? `Your next messages do not settle whether any of ${total} had to be explained again.` : `None of ${total} had to be explained again, as far as your next messages show.`, '');
		for (const m of misread) out.push(`- You: *${one(m.said)}* Then: *${one(m.then)}* ${one(m.missing)}${m.better ? ` Enough would have been: *${one(m.better)}*` : ''}`);
		if (misread.length) out.push('');
	}
	// never which words: they are about to be asked for
	const own_ = ownItems(steps.flatMap((s) => (s.exercise === 'A1' ? (s.items ?? []) : []))).length;
	const about = [own_ && `${own_} ${own_ === 1 ? 'card' : 'cards'} from your own lines ${own_ === 1 ? 'opens' : 'open'} this session. You see what you wrote and find what it was missing.`, bank.used && `${bank.used} ${bank.used === 1 ? 'word' : 'words'} you practised turned up in what you wrote or said.`, bank.back && `${bank.back} ${bank.back === 1 ? 'word' : 'words'} you had practised went missing again, so ${bank.back === 1 ? 'it is' : 'they are'} back in review.`].filter(Boolean);
	if (about.length) out.push('## Your words', '', about.join(' '), '');
	if (cards.held || cards.brought) out.push('## Review cards', '', [cards.held && `${cards.held} held back as of little use for now.`, cards.brought && `${cards.brought} brought back.`].filter(Boolean).join(' '), '');
	out.push('## What it read', '', `Your training and ${read} from ${day}, ${forDate === day ? 'so far' : '05:00 to 05:00'}.${own.dropped ? ` ${own.dropped} messages were left out as pasted, written by an agent or too short.` : ''}${own.truncated ? ' The day was longer than the limit, so part of it was left out.' : ''}${own.unreadable ? ` ${own.unreadable} collected files could not be read.` : ''} Read by ${env.modelCoach}. ${basis(day)}`);
	return out.join('\n') + '\n' + stepsBlock(steps);
}

/**
 * Today's session as the chat sets it, when the owner asks: the same checks as at night, on the cards the session was
 * offered and against the texts it was sent. A prompt task needs a proven misreading, which only the night has, so the
 * chat sets none. The steps replace those in today's review file, or start a file of their own, and the plan is built
 * again from them. Returns what was taken, never the cards' words.
 */
export function setToday(raw: unknown, words: ItemRow[], texts: string[], minutes?: number): { steps: { exercise: string; lang: string; count: number }[]; plan: string } | string {
	if (!journalAvailable()) return 'The journal folder is not mounted, so there is nowhere to keep the plan.';
	const date = localDate();
	const r = { summary: '', going_well: [], focus: [], pieces: [], words: [], misused: [], plan: raw } as z.infer<typeof Review>;
	const steps = build(r, words, texts, [], [], []);
	if (!steps.length) return 'Nothing was taken: no step was a known exercise in en or pt-PT with something to do.';
	const md = readCoach(date);
	writeCoach(date, (md ? withoutSteps(md) : `# Coach, for ${date}\n\nSet in the chat.\n`) + stepsBlock(steps));
	const now = db.select().from(schema.dailySession).where(eq(schema.dailySession.date, date)).orderBy(desc(schema.dailySession.createdAt)).get();
	const p = planToday(minutes ?? now?.minutes ?? getSettings().sessionMinutes, now?.lang ?? getSettings().defaultLang);
	return { steps: steps.map((s) => ({ exercise: s.exercise, lang: s.lang, count: s.count })), plan: (p.plan as { exercise: string; lang: string; count: number }[]).map((s) => `${s.exercise} ${s.lang} ×${s.count}`).join(', ') };
}

/** The exercises a date's review holds in a language. They hang on no card, so none is looked up. */
export function coachTasks(date: string, lang: string): CoachTask[] {
	if (!journalAvailable()) return [];
	try {
		return safeSteps(readSteps(readCoach(date) ?? ''), {}, new Map()).find((s) => s.exercise === 'E1' && s.lang === lang)?.tasks ?? [];
	} catch {
		return []; // as in coachFor()
	}
}

/** The review that shapes a date's session, or null. */
export function coachFor(date: string): { steps: CoachStep[]; md: string } | null {
	if (!journalAvailable()) return null;
	try {
		const md = readCoach(date);
		if (!md) return null;
		// The file can be edited or synced by anything, so its steps are checked again, against words still unseen.
		// a paused game's cards count only when the coach wrote them
		const open = new Map(['A1', 'A2', 'A4', 'A8'].flatMap((x) => (['en', 'pt-PT'] as const).flatMap((l) => unseenItems(x, l).filter((i) => !PAUSED[x] || i.source === 'coach').map((i) => [i.id, `${x}:${l}`] as [string, string]))));
		return { steps: safeSteps(readSteps(md), PAUSED, open), md: withoutSteps(md) };
	} catch {
		return null; // a missing or unreadable review never blocks the session
	}
}

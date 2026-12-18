// What a coach session may look up in the app's own records, and how each is shown to it. The answer of a drill that is
// still open is withheld here, so no session can be handed it: the lookups are a closed list (core/chat.ts), and an
// attempt is shown through promptFor() and targetFor().
import { z } from 'zod';
import { desc, eq } from 'drizzle-orm';
import { db, schema, sqlite } from '../db';
import { env } from '../env';
import { getSettings } from '../settings';
import { historyItem, listHistory, totals, type HistoryRow } from '../history';
import { stepProgress, weaknesses, type PlanStep } from '../planner';
import { snapshot, streak } from '../analytics';
import { dueCount, heldCount } from '../services';
import { localDate } from '../dates';
import { PAUSED } from '$lib/content/paused';
import { bounded, LOOKS, promptFor, safeLook, targetFor, type Look } from '$lib/core/chat';
import { listFeedback, openFeedback, sessionHookSet } from '../feedback';
import { coachFor } from './index';
import { tasksSeen } from '../exercises/e1';
import { coachDates, readWork } from '../journal/store';
import type { Tool } from './agent';

// busy: items and conversations with a drill open, each with the exercises that hold it open. What was shown or answered
// on them before would give the answer away, so it stays hidden too.
export type Known = { attempts: Set<string>; open: Set<string>; busy: Map<string, Set<string>>; looked: string[] };
const HIDDEN = 'A drill on the same item is open: this attempt stays hidden until that one is finished.';
const BUSY_WINDOW = 24 * 3_600_000; // a drill left open can still be answered, so what it hides stays hidden for a day

/** What a session knows at its start: no attempt shown yet, the feedback still open, and the drills that are open. */
export const knownNow = (): Known => ({ attempts: new Set(), open: new Set(openFeedback().map((f) => f.id)), busy: busyNow(), looked: [] });

const parse = (s: string | null) => (s ? JSON.parse(s) : null);
export const stamp = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: env.timezone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' }).format(ms).replace(',', '');

export const brief = (r: HistoryRow, known: Known) => {
	known.attempts.add(r.id);
	// "Use it" shows its word from the start, so an unfinished one is hidden as well while another drill asks for that word
	const by = r.itemId ? known.busy.get(r.itemId) : undefined;
	if (by && (r.finished || (r.exercise === 'B3' && [...by].some((x) => x !== 'B3')))) return { id: r.id, exercise: r.exercise, lang: r.lang, when: stamp(r.at), finished: r.finished, hidden: HIDDEN };
	return { id: r.id, exercise: r.exercise, lang: r.lang, when: stamp(r.at), finished: r.finished, what: r.title, detail: r.subtitle, score: r.score, skill: r.dim, ...(r.bench ? { benchmark: true } : {}) };
};

/** One attempt as the assistant may see it. An open one shows what the page shows and what was typed, and no trace of the answer. */
export function view(id: string, known: Known) {
	const h = historyItem(id);
	if (!h) return null;
	const r = h.raw;
	const finished = !!r.finished_at;
	const input = parse(r.input) ?? {};
	if ((r.item_id && known.busy.has(r.item_id)) || (finished && input.threadId && known.busy.has(input.threadId))) {
		const b = brief(h.row, known);
		if ('hidden' in b) return b;
		if (finished) return { id: r.id, exercise: r.exercise, lang: r.lang, when: stamp(r.started_at), finished: true, hidden: HIDDEN };
	}
	const base = { ...brief(h.row, known), shown: promptFor(parse(r.item_prompt), finished), answer: targetFor(r.exercise, r.target, finished), hintsUsed: r.hints_used };
	if (!finished) return { ...base, typedSoFar: input.answers ?? [], open: 'Still open: its answer is withheld from you too.' };
	const evals = db.select().from(schema.judgeEval).where(eq(schema.judgeEval.attemptId, id)).all();
	return {
		...base,
		state: r.state,
		typed: input,
		timings: parse(r.timings),
		metrics: parse(r.metrics),
		scores: parse(r.scores),
		feedback: parse(r.feedback),
		judge: evals.map((e) => ({ purpose: e.purpose, rubric: e.rubricId ? `${e.rubricId}.v${e.rubricVersion}` : null, model: e.model, ok: e.ok, said: e.parsed })),
		disputes: db.select().from(schema.scoreOverride).where(eq(schema.scoreOverride.attemptId, id)).all().map((o) => ({ criterion: o.criterion, from: o.oldScore, to: o.newScore, reason: o.reason })),
		...(['C2', 'C3'].includes(r.exercise) ? { reference: db.select().from(schema.threadPractice).where(eq(schema.threadPractice.attemptId, id)).get()?.points ?? null } : {})
	};
}

/** Today's plan as saved. Read only: asking the chat something must never build the day's plan before the coach has written. */
export function today() {
	const plan = db.select().from(schema.dailySession).where(eq(schema.dailySession.date, localDate())).orderBy(desc(schema.dailySession.createdAt)).get();
	if (!plan) return { plan: null, note: 'No plan built yet today.' };
	const progress = stepProgress(plan.id);
	return {
		minutes: plan.minutes,
		lang: plan.lang,
		steps: (plan.plan as PlanStep[]).filter((p) => !PAUSED[p.exercise] || (p.coach && p.items?.length)).map((p) => ({ exercise: p.exercise, lang: p.lang, count: p.count, done: Math.min(p.count, progress[`${p.exercise}:${p.lang}`] ?? 0), chosenBy: p.coach ? 'the nightly coach' : 'the rules', ...(p.coach ? {} : { reason: p.reason }) })),
		reviewsDue: dueCount()
	};
}

/** What the coach wrote for today: its review as the Today page shows it, and its exercises as the owner sees them now. */
export function coachToday() {
	const date = localDate();
	const r = coachFor(date);
	if (!r) return { note: 'No review was written for today.' };
	return { reviewFor: date, review: r.md.slice(0, 6000), exercises: bounded(tasksSeen(date), 1500, 12) };
}

export const filed = (rows = openFeedback()) => rows.map((f) => ({ id: f.id, route: f.route, title: f.title, status: f.status, filed: stamp(f.createdAt) }));

function run(l: Look, known: Known): unknown {
	switch (l.what) {
		case 'attempts': {
			const since = Date.now() - l.days * 86_400_000;
			const rows = listHistory({ exercise: l.exercise, lang: l.lang, unfinished: true, limit: l.limit }).rows.filter((r) => r.at >= since);
			return rows.length ? rows.map((r) => brief(r, known)) : 'None in that time.';
		}
		case 'attempt':
			return view(l.id, known) ?? 'No attempt has that id.';
		case 'progress':
			return { ratings: snapshot().map((s) => ({ skill: s.label, sevenDayAverage: s.r7, ratings: s.ratings.map((r) => ({ lang: r.lang, rating: Math.round(r.rating), uncertainty: Math.round(r.rd) })) })), weakest: weaknesses().slice(0, 8).map((w) => ({ area: w.label, attempts: w.attempts, neededHelp: `${Math.round(w.failRate * 100)}%`, lastWeek: `${Math.round(w.recentRate * 100)}%` })), totals: totals().map((t) => ({ exercise: t.exercise, attempts: t.n, averageScore: t.avg == null ? null : Math.round(t.avg) })), streakDays: streak() };
		case 'today':
			return today();
		case 'review': {
			if (!l.date) return { dates: coachDates() };
			const r = coachFor(l.date);
			return r ? { for: l.date, review: r.md, exercises: tasksSeen(l.date) } : { note: 'No review was written for that date.', dates: coachDates() };
		}
		case 'exercises':
			return (l.date && readWork(l.date)) || { note: 'Nothing was answered on that date.' };
		case 'captures':
			return {
				// a captured word that a drill is asking for right now is left out, with its meaning
				words: sqlite.prepare('SELECT word, lang, stage, productive_uses uses, created_at t, item_id item FROM vocab_entry ORDER BY created_at DESC LIMIT 40').all().filter((v: any) => !known.busy.has(v.item)).map((v: any) => ({ word: v.word, lang: v.lang, stage: v.stage, uses: v.uses, added: stamp(v.t) })),
				tipOfTongue: sqlite.prepare('SELECT meaning, resolution, word, lang, captured_at t, item_id item FROM tot_log ORDER BY captured_at DESC LIMIT 25').all().filter((t: any) => !known.busy.has(t.item)).map((t: any) => ({ meaning: t.meaning, resolution: t.resolution, word: t.resolution === 'open' ? null : t.word, lang: t.lang, captured: stamp(t.t) })),
				reviewCards: { due: dueCount(), heldBack: heldCount() }
			};
		case 'feedback':
			return listFeedback().slice(0, 40).map((f) => ({ id: f.id, route: f.route, title: f.title, text: f.body, status: f.status, outcome: f.resolution, filed: stamp(f.createdAt) }));
		case 'settings': {
			const { guidanceSeen: _seen, ...s } = getSettings();
			return { ...s, provider: env.provider, models: { quick: env.modelFast, judge: env.modelJudge, coach: env.modelCoach }, paused: PAUSED, sessionHook: sessionHookSet() };
		}
	}
}

/** What is held open right now: the items of unfinished attempts, every item with the same answer, and the conversations being recalled. */
export function busyNow(): Known['busy'] {
	const busy: Known['busy'] = new Map();
	const add = (key: string | null, exercise: string) => key && busy.set(key, (busy.get(key) ?? new Set()).add(exercise));
	const rows = sqlite.prepare("SELECT exercise, item_id item, json_extract(input, '$.threadId') thread FROM attempt WHERE finished_at IS NULL AND started_at > ?").all(Date.now() - BUSY_WINDOW) as { exercise: string; item: string | null; thread: string | null }[];
	const same = sqlite.prepare('SELECT o.id FROM item i JOIN item o ON o.lang = i.lang AND lower(o.target) = lower(i.target) WHERE i.id = ? AND i.target IS NOT NULL');
	for (const r of rows) {
		add(r.item, r.exercise);
		add(typeof r.thread === 'string' ? r.thread : null, r.exercise);
		if (r.item) for (const o of same.all(r.item) as { id: string }[]) add(o.id, r.exercise);
	}
	return busy;
}


/** The look tool of a session: one lookup from the closed list, cut to what a prompt can carry. */
export const lookTool = (known: Known): Tool => ({
	name: 'look',
	about: "Look something up in the app's own records: their attempts, progress, today's plan, your reviews and the work on your exercises, captured words, filed feedback, settings.",
	shape: {
		what: z.enum(LOOKS),
		id: z.string().optional().describe('for "attempt"'),
		date: z.string().optional().describe('YYYY-MM-DD, for "review" and "exercises"'),
		exercise: z.string().optional().describe('an exercise code, for "attempts"'),
		lang: z.string().optional().describe('"en" or "pt-PT", for "attempts"'),
		days: z.number().optional().describe('how far back, for "attempts"'),
		limit: z.number().optional().describe('how many, for "attempts"')
	},
	run: (args) => {
		const l = safeLook(args);
		if (!l) return 'That is not something that can be looked up.';
		known.busy = busyNow(); // the session takes a while: they may have moved on to the next card
		known.looked.push(l.what);
		// a review or a day of exercises is long by nature; everything else is cut to what a prompt can carry
		return bounded(run(l, known), l.what === 'review' || l.what === 'exercises' ? 16_000 : 1500);
	}
});

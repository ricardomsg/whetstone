import { and, desc, eq, gte, lt } from 'drizzle-orm';
import { db, schema, sqlite } from './db';
import { newId } from '$lib/core/ids';
import { localDate } from '$lib/server/dates';
import { addDays, startOfDay } from '$lib/core/ids';
import { env } from './env';
import { listDay, type HistoryRow } from './history';
import { getSettings } from './settings';
import { dueCount, reviewsToday, countWhere, getItem, unseenItems, type Dim, DIMS } from './services';
import { PAUSED } from '$lib/content/paused';
import { coachFor } from './coach';
import { graded, tasksLeft } from './exercises/e1';
import type { CoachStep, CoachTask } from '$lib/core/coach';
import type { Lang } from './db/schema';

// ---------------- F1 check-in ----------------
export function todayCheckin() {
	return db.select().from(schema.dailyCheckin).where(eq(schema.dailyCheckin.date, localDate())).get() ?? null;
}
export function saveCheckin(p: { sleepHours?: number; sleepQuality?: number; energy?: number; stress?: number; exercise?: string; mainLanguage?: string }) {
	const date = localDate();
	db.insert(schema.dailyCheckin).values({ date, ...p }).onConflictDoUpdate({ target: schema.dailyCheckin.date, set: p }).run();
}

// ---------------- weakness map ----------------
export interface Weakness {
	key: string;
	label: string;
	attempts: number;
	failRate: number;
	recentRate: number; // last 7 days
	priorRate: number | null; // the 21 days before
	exercise: string;
	lang: string;
}

const POS: Record<string, string> = { noun: 'nouns', verb: 'verbs', adj: 'adjectives', adv: 'adverbs' };
const BAND: Record<number, string> = { 1: 'very common', 2: 'common', 3: 'less common', 4: 'rare' };

/** Failure (A1: not solved unaided; others: score < 60) by sub-dimension over 28 days, min 5 attempts. */
export function weaknesses(): Weakness[] {
	const since = Date.now() - 28 * 86400_000;
	const week = Date.now() - 7 * 86400_000;
	const rows = sqlite
		.prepare(
			`SELECT exercise, lang, started_at t, metrics, scores FROM attempt
			 WHERE finished_at IS NOT NULL AND started_at > ? AND benchmark_run_id IS NULL AND exercise IN ('A1','A2','A4','A8','B2','B3','D1','D2')`
		)
		.all(since) as { exercise: string; lang: string; t: number; metrics: string; scores: string }[];
	const groups = new Map<string, { label: string; exercise: string; lang: string; n: number; f: number; rn: number; rf: number; pn: number; pf: number }>();
	const add = (key: string, label: string, ex: string, lang: string, fail: boolean, t: number) => {
		const g = groups.get(key) ?? { label, exercise: ex, lang, n: 0, f: 0, rn: 0, rf: 0, pn: 0, pf: 0 };
		g.n++;
		if (fail) g.f++;
		if (t > week) {
			g.rn++;
			if (fail) g.rf++;
		} else {
			g.pn++;
			if (fail) g.pf++;
		}
		groups.set(key, g);
	};
	for (const r of rows) {
		const m = JSON.parse(r.metrics ?? '{}');
		const s = JSON.parse(r.scores ?? '{}');
		const L = r.lang === 'pt-PT' ? 'PT' : r.lang === 'en' ? 'EN' : '';
		if (r.exercise === 'A1') {
			const fail = !!m.revealed || (m.hints ?? 0) > 0 || !!m.tot;
			if (m.pos && POS[m.pos]) add(`A1:pos:${m.pos}:${r.lang}`, `${POS[m.pos]} in ${L}`, 'A1', r.lang, fail, r.t);
			if (m.band) add(`A1:band:${m.band}:${r.lang}`, `${BAND[m.band]} words in ${L}`, 'A1', r.lang, fail, r.t);
			if (m.concreteness) add(`A1:conc:${m.concreteness}:${r.lang}`, `${m.concreteness} words in ${L}`, 'A1', r.lang, fail, r.t);
		} else if (r.exercise === 'A8') {
			const fail = !!m.revealed || (m.hints ?? 0) > 0 || !!m.tot || !!m.trapHit;
			const dir = r.lang === 'pt-PT' ? 'into Portuguese' : 'into English';
			if (m.category) add(`A8:cat:${m.category}:${r.lang}`, `${String(m.category).replace(/-/g, ' ')} ${dir}`, 'A8', r.lang, fail, r.t);
		} else {
			const v = Object.values(s)[0] as number | undefined;
			if (typeof v !== 'number') continue;
			const name: Record<string, string> = { A2: 'fluency sprints', A4: 'precision picks', B2: 'vocabulary recall', B3: 'using new words', C2: 'conversation recall', C3: 'conversation re-entry', D1: 'resume-note quality', D2: 'resume recall' };
			add(`${r.exercise}:${r.lang}`, `${name[r.exercise]}${L && !r.exercise.startsWith('D') ? ` in ${L}` : ''}`, r.exercise, r.lang, v < 60, r.t);
		}
	}
	return [...groups.entries()]
		.filter(([, g]) => g.n >= 5)
		.map(([key, g]) => ({ key, label: g.label, attempts: g.n, failRate: g.f / g.n, recentRate: g.rn ? g.rf / g.rn : 0, priorRate: g.pn >= 3 ? g.pf / g.pn : null, exercise: g.exercise, lang: g.lang }))
		.sort((a, b) => b.failRate - a.failRate);
}

// ---------------- daily session generator ----------------
export interface PlanStep {
	exercise: string;
	lang: string;
	count: number;
	reason: string;
	href: string;
	coach?: boolean; // chosen by the nightly coach; its reason stays in the review file
	items?: string[]; // words the coach chose, never sent to the browser
}

const MINUTES: Record<string, number> = { B2: 0.5, A1: 1, A2: 1.5, A4: 3, A8: 1, B3: 2, D2: 2 };

function sessionLang(pref: string): string {
	if (pref !== 'mixed') return pref;
	return Math.random() < 0.5 ? 'en' : 'pt-PT';
}

/** Words "Use it" can still serve today in a language. */
const useItLeft = (lang: string) =>
	db.select().from(schema.vocabEntry).where(eq(schema.vocabEntry.stage, 'learning')).all().filter((v) => v.lang === lang && !v.useDays.includes(localDate())).length;

/** The coach's exercises that fit in the time left; the first is taken even when it is longer than a short session. */
function fitting(tasks: CoachTask[], budget: number, first: boolean): CoachTask[] {
	const out: CoachTask[] = [];
	let left = budget;
	for (const t of tasks) {
		if (t.minutes > left && !(first && !out.length)) break;
		out.push(t);
		left -= t.minutes;
	}
	return out;
}

export const planToday = (minutes?: number, lang?: string) => planFor(localDate(), minutes, lang);

/** The plan of a date, today or a day gone by. A day whose plan was never opened gets it now, from the coach's review for that day when there is one. */
export function planFor(date: string, minutes?: number, lang?: string) {
	const s = getSettings();
	const existing = db.select().from(schema.dailySession).where(eq(schema.dailySession.date, date)).orderBy(desc(schema.dailySession.createdAt)).get();
	if (existing && !minutes && !lang) return existing;
	const mins = minutes ?? s.sessionMinutes;
	const L = lang ?? s.defaultLang;
	let budget = mins;
	const plan: PlanStep[] = [];
	const q = (ex: string, l: string) => `/x/${ex.toLowerCase()}?lang=${encodeURIComponent(l)}`;

	// 1. due reviews, capped; every due card in either language, so none is left behind
	// what the nightly coach chose, when there is a review for today and the language fits; it may also say when, and how many, reviews come
	// the coach chooses the languages too: the language asked for shapes only a plan built by the rules
	const coached = coachFor(date)?.steps ?? [];
	const reviewsPlaced = coached.some((c) => c.exercise === 'B2');
	const due = reviewsPlaced ? 0 : Math.min(dueCount(), s.reviewCap, Math.floor((mins * 0.35) / MINUTES.B2));
	if (due > 0) {
		plan.push({ exercise: 'B2', lang: 'mixed', count: due, reason: `${due} card${due > 1 ? 's' : ''} due for productive review.`, href: q('B2', 'mixed') });
		budget -= due * MINUTES.B2;
	}
	// 1b. The coach's steps, in its order, as far as the time goes.
	// The database keeps the choice, not the coach's sentence about it: dayPlan() reads that from the review.
	for (const c of coached) {
		if (c.exercise === 'E1') {
			const left = fitting(tasksLeft(date, c.lang), budget, plan.every((p) => p.exercise === 'B2'));
			if (!left.length) continue;
			plan.push({ exercise: 'E1', lang: c.lang, count: left.length, reason: 'Chosen by your coach.', href: q('E1', c.lang), coach: true });
			budget -= left.reduce((m, t) => m + t.minutes, 0);
			continue;
		}
		if (c.exercise === 'B2') {
			const n = Math.min(c.count, dueCount(), s.reviewCap, Math.floor(budget / MINUTES.B2));
			if (n > 0) plan.push({ exercise: 'B2', lang: 'mixed', count: n, reason: 'Chosen by your coach.', href: q('B2', 'mixed'), coach: true });
			budget -= Math.max(0, n) * MINUTES.B2;
			continue;
		}
		const n = Math.min(c.count, Math.floor(budget / (MINUTES[c.exercise] ?? 2)), c.exercise === 'B3' ? useItLeft(c.lang) : Infinity);
		if (n < 1) continue;
		plan.push({ exercise: c.exercise, lang: c.lang, count: n, reason: 'Chosen by your coach.', href: q(c.exercise, c.lang), coach: true, ...(c.items ? { items: c.items.slice(0, n) } : {}) });
		budget -= n * (MINUTES[c.exercise] ?? 2);
	}
	// The coach designs the whole session: the rules below build it only when there is no review for the day, or one that
	// planned nothing itself. Cards from the owner's own writing are put in by the app, so they alone are no plan.
	const ownOnly = (c: CoachStep) => c.exercise === 'A1' && !!c.items?.length && c.count === c.items.length && c.items.every((id) => !!getItem(id)?.prompt.own);
	const coachFilled = plan.some((p) => p.coach) && !coached.every(ownOnly);
	// 2. drills targeting the top weaknesses
	const weak = weaknesses().filter((w) => ['A1', 'A2', 'A4', 'A8', 'B3'].includes(w.exercise) && !PAUSED[w.exercise]);
	for (const w of coachFilled ? [] : weak.slice(0, mins >= 15 ? 2 : 1)) {
		if (budget <= 0 || plan.some((p) => p.exercise === w.exercise && p.lang === w.lang)) continue;
		const n = w.exercise === 'A1' || w.exercise === 'A8' ? 5 : w.exercise === 'A2' ? 2 : 1;
		const trend =
			w.priorRate != null && w.recentRate > w.priorRate + 0.05
				? `Your failure rate on ${w.label} rose from ${Math.round(w.priorRate * 100)}% to ${Math.round(w.recentRate * 100)}% this week.`
				: `${w.label[0].toUpperCase() + w.label.slice(1)} is your weakest area: ${Math.round(w.failRate * 100)}% of ${w.attempts} attempts needed help.`;
		plan.push({ exercise: w.exercise, lang: w.lang, count: n, reason: trend, href: q(w.exercise, w.lang) });
		budget -= n * (MINUTES[w.exercise] ?? 2);
	}
	// 3. core retrieval drill if not already present
	if (!coachFilled && !plan.some((p) => p.exercise === 'A1') && budget > 3) {
		const l = sessionLang(L);
		const n = Math.max(3, Math.min(8, Math.floor(budget / 2)));
		plan.push({ exercise: 'A1', lang: l, count: n, reason: 'Core word-retrieval practice, aimed at about 75% success.', href: q('A1', l) });
		budget -= n * MINUTES.A1;
	}
	// 3b. English → Portuguese retrieval every day
	if (!coachFilled && !PAUSED.A8 && !plan.some((p) => p.exercise === 'A8') && budget > 2) {
		const n = Math.max(3, Math.min(6, Math.floor(budget / 2)));
		plan.push({ exercise: 'A8', lang: 'pt-PT', count: n, reason: 'The English word tends to arrive first: practise finding the Portuguese one.', href: q('A8', 'pt-PT') });
		budget -= n * MINUTES.A8;
	}
	// 4. rotation: the least-recently practised skill
	const last = (ex: string) => (sqlite.prepare('SELECT max(started_at) t FROM attempt WHERE exercise = ?').get(ex) as { t: number | null }).t ?? 0;
	const rotation = ['A2', 'A4', 'B3']
		.filter((ex) => !plan.some((p) => p.exercise === ex))
		.filter((ex) => ex !== 'B3' || countWhere('vocab_entry', "stage = 'learning'") > 0)
		.sort((a, b) => last(a) - last(b));
	if (!coachFilled && rotation[0] && budget > 1) {
		const ex = rotation[0];
		const l = sessionLang(L);
		const days = last(ex) ? Math.round((Date.now() - last(ex)) / 86400_000) : null;
		plan.push({ exercise: ex, lang: l, count: 1, reason: days == null ? `Not practised yet: rotation keeps every skill in play.` : days === 0 ? 'Rotation keeps every skill in play.' : `Last practised ${days} day${days === 1 ? '' : 's'} ago: rotation keeps every skill in play.`, href: q(ex, l) });
	}
	const row = { id: newId('d'), date, minutes: mins, lang: L, plan, completed: [] as string[] };
	db.insert(schema.dailySession).values(row).run();
	return db.select().from(schema.dailySession).where(eq(schema.dailySession.id, row.id)).get()!;
}

type Session = typeof schema.dailySession.$inferSelect;

/**
 * A session's steps as they stand now. A step asks for no more than can still be done: exercises the coach has since
 * replaced, or done elsewhere, do not hold it open. A review step asks for no more cards than are done plus what the
 * drill can still serve (due, and within the daily cap), so it finishes when nothing is left; one begun on an earlier
 * day is over, because what is due now was not part of it.
 */
function stepsNow(s: Session, progress: Record<string, number>): PlanStep[] {
	const left = (p: PlanStep, done: number): number => {
		if (p.exercise === 'E1') return tasksLeft(s.date, p.lang).length;
		if (p.exercise === 'B3') return useItLeft(p.lang);
		if (p.exercise === 'B2') return done && s.date < localDate() && !reviewedToday(s.id) ? 0 : Math.min(dueCount(p.lang), Math.max(0, getSettings().reviewCap - reviewsToday()));
		// a paused game is served only on the coach's cards, and one shown elsewhere is gone
		if (PAUSED[p.exercise]) return unseenItems(p.exercise, p.lang as Lang).filter((i) => p.items?.includes(i.id)).length;
		return Infinity;
	};
	// a plan saved before an exercise was paused keeps its row; the paused step is only left out here, unless it holds the coach's cards
	return (s.plan as PlanStep[])
		.filter((p) => !PAUSED[p.exercise] || (p.coach && p.items?.length))
		.map((p) => {
			const done = progress[`${p.exercise}:${p.lang}`] ?? 0;
			return done >= p.count ? p : { ...p, count: Math.min(p.count, done + left(p, done)) };
		});
}

const reviewedToday = (sessionId: string) => countWhere('attempt', "daily_session_id = ? AND exercise = 'B2' AND finished_at >= ?", sessionId, startOfDay(localDate(), env.timezone)) > 0;

/** A date's plan with its progress, and what was practised for it. */
export function dayPlan(date = localDate()) {
	const plan = planFor(date);
	const progress = stepProgress(plan.id);
	const coach = coachFor(date);
	const why = (p: PlanStep) => (p.coach && coach?.steps.find((c) => c.exercise === p.exercise && c.lang === p.lang)?.reason) || p.reason;
	const steps = stepsNow(plan, progress).map(({ items: _hidden, ...p }) => ({ ...p, reason: why(p) }));
	// the title of a coach's exercise is in the journal folder, with the rest of its text
	const done: HistoryRow[] = listDay(date, startOfDay(date, env.timezone), startOfDay(addDays(date, 1), env.timezone)).map((r) => (r.exercise === 'E1' ? { ...r, title: graded(r.id)?.title ?? r.title } : r));
	return { plan: { ...plan, plan: steps }, progress, done, past: date < localDate(), coached: steps.some((p) => p.coach) };
}

// ---------------- the calendar on Home ----------------

/** The first day there is anything to show for. */
function firstDay(): string {
	const s = (sqlite.prepare('SELECT min(date) d FROM daily_session').get() as { d: string | null }).d;
	const a = (sqlite.prepare('SELECT min(started_at) t FROM attempt').get() as { t: number | null }).t;
	return [s, a && localDate(a), localDate()].filter((d): d is string => !!d).sort()[0];
}

/** The day a page asks for with ?day=, or today when it is no day that has been. */
export function pickDay(raw: string | null): string {
	const today = localDate();
	if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw)) || addDays(raw, 0) !== raw) return today;
	return raw <= today && raw >= firstDay() ? raw : today;
}

export type DayState = 'done' | 'some' | 'none' | 'closed'; // closed: before the first day, or still to come

/** The month a day is in, or the one asked for, with how far each day's plan is. Looking builds no plan. */
export function calendar(day: string, asked: string | null) {
	const [first, today] = [firstDay(), localDate()];
	const month = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) && asked >= first.slice(0, 7) && asked <= today.slice(0, 7) ? asked : day.slice(0, 7);
	const [from, next] = [`${month}-01`, `${addDays(`${month}-28`, 4).slice(0, 7)}-01`];
	const latest = new Map(db.select().from(schema.dailySession).where(and(gte(schema.dailySession.date, from), lt(schema.dailySession.date, next))).orderBy(schema.dailySession.createdAt).all().map((s) => [s.date, s]));
	const practised = new Set(
		(sqlite
			.prepare("SELECT s.date d, a.started_at t FROM attempt a LEFT JOIN daily_session s ON s.id = a.daily_session_id WHERE a.finished_at IS NOT NULL AND a.benchmark_run_id IS NULL AND a.exercise IN ('A1','A2','A4','A8','B2','B3','E1') AND (s.date >= ? AND s.date < ? OR s.date IS NULL AND a.started_at >= ? AND a.started_at < ?)")
			.all(from, next, startOfDay(from, env.timezone), startOfDay(next, env.timezone)) as { d: string | null; t: number }[]).map((r) => r.d ?? localDate(r.t))
	);
	const state = (date: string): DayState => {
		if (date > today || date < first) return 'closed';
		if (!practised.has(date)) return 'none';
		const s = latest.get(date);
		const progress = s ? stepProgress(s.id) : {};
		return s && stepsNow(s, progress).every((p) => (progress[`${p.exercise}:${p.lang}`] ?? 0) >= p.count) ? 'done' : 'some';
	};
	const days: { date: string; state: DayState }[] = [];
	for (let d = from; d < next; d = addDays(d, 1)) days.push({ date: d, state: state(d) });
	const months = { before: addDays(from, -1).slice(0, 7), after: next.slice(0, 7) };
	return { month, today, days, before: months.before >= first.slice(0, 7) ? months.before : null, after: months.after <= today.slice(0, 7) ? months.after : null };
}

/** The next word the coach chose for this session's step, if it has not been shown anywhere yet. */
export function plannedItem(sessionId: string | null | undefined, exercise: string, lang: Lang): string | undefined {
	if (!sessionId) return undefined;
	const s = db.select().from(schema.dailySession).where(eq(schema.dailySession.id, sessionId)).get();
	const items = ((s?.plan ?? []) as PlanStep[]).find((p) => p.exercise === exercise && p.lang === lang)?.items ?? [];
	if (!items.length) return undefined;
	const unseen = new Set(unseenItems(exercise, lang).map((i) => i.id)); // the rotation rule holds here too
	return items.find((id) => unseen.has(id));
}

export function stepProgress(sessionId: string) {
	const rows = sqlite
		.prepare('SELECT exercise, lang, count(*) n FROM attempt WHERE daily_session_id = ? AND finished_at IS NOT NULL GROUP BY exercise, lang')
		.all(sessionId) as { exercise: string; lang: string; n: number }[];
	const progress = Object.fromEntries(rows.map((r) => [`${r.exercise}:${r.lang}`, r.n]));
	for (const r of rows) {
		if (r.lang === 'en' || r.lang === 'pt-PT') {
			const key = `${r.exercise}:mixed`;
			progress[key] = (progress[key] ?? 0) + r.n;
		}
	}
	return progress;
}

export { DIMS, type Dim };

// The nightly coach's answer, made safe: what the app accepts from the model. Deterministic; tested in tests/coach.test.ts.

export interface CoachStep {
	exercise: string;
	lang: 'en' | 'pt-PT';
	count: number;
	reason: string;
	items?: string[]; // chosen words, A1 only
}

/** What the coach may schedule, and the most of each in one session. Reviews are not listed: they always come first, by due date. */
export const COACH_LIMITS: Record<string, number> = { A1: 10, A2: 3, A4: 2, A8: 6, B3: 3 };

/** Keep only known, unpaused exercises, one step per exercise and language, with counts and words inside what was offered. Takes anything. */
export function safeSteps(raw: unknown, paused: Record<string, string>, offered: Map<string, string>): CoachStep[] {
	const out: CoachStep[] = [];
	for (const x of Array.isArray(raw) ? raw : []) {
		if (!x || typeof x !== 'object') continue;
		const s = x as Record<string, unknown>;
		const ex = typeof s.exercise === 'string' ? s.exercise : '';
		if (!Object.hasOwn(COACH_LIMITS, ex) || paused[ex] || (s.lang !== 'en' && s.lang !== 'pt-PT')) continue;
		if (out.some((o) => o.exercise === ex && o.lang === s.lang)) continue;
		const count = Math.max(1, Math.min(COACH_LIMITS[ex], Math.round(Number(s.count)) || 1));
		const ids = ex === 'A1' && Array.isArray(s.items) ? s.items.filter((id): id is string => typeof id === 'string') : [];
		const items = [...new Set(ids)].filter((id) => offered.get(id) === s.lang).slice(0, count);
		out.push({ exercise: ex, lang: s.lang, count, reason: oneLine(typeof s.reason === 'string' ? s.reason : '').slice(0, 300), ...(items.length ? { items } : {}) });
		if (out.length === 5) break;
	}
	return out;
}

/**
 * One line of plain text for the review file, which other programs open too: no tags, links, images, embeds, code or
 * block markers, so nothing the model wrote can load an address or run in a note app.
 */
export function oneLine(s: string): string {
	return s
		.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\ufeff]+/g, ' ')
		.replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/\S*|\bwww\.\S*/gi, '')
		.replace(/[<>`[\]|\\$%{}*_]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^[#\-+=~\d.)!]+\s+/, '');
}

const squash = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A quote counts as evidence only when the words really are in what was sent. */
export function isQuoteFrom(quote: string, texts: string[], min = 8): boolean {
	const q = squash(quote);
	return q.length >= min && texts.some((t) => ` ${squash(t)} `.includes(` ${q} `));
}

/** The steps are kept in the review file itself, in one comment at its end, so the file is the only home of the review. */
const MARK = '<!-- coach-plan ';
export const stepsBlock = (steps: CoachStep[]) => `\n${MARK}${JSON.stringify(steps).replace(/[<>\-\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))} -->\n`;

/** Whatever the file holds: the caller passes it through safeSteps(). */
export function readSteps(md: string): unknown {
	const at = md.lastIndexOf(MARK);
	const end = md.indexOf(' -->', at);
	try {
		return at < 0 || end < 0 ? [] : JSON.parse(md.slice(at + MARK.length, end));
	} catch {
		return [];
	}
}

/** The review without the block, wherever it sits and even when it is broken. */
export function withoutSteps(md: string): string {
	const at = md.indexOf(MARK);
	return at < 0 ? md : md.slice(0, at).trimEnd() + '\n';
}

/** Calendar date and hour in a time zone. */
function wall(ms: number, tz: string): { date: string; hour: number } {
	const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }).formatToParts(ms).map((x) => [x.type, x.value]));
	return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

export function addDays(day: string, n: number): string {
	const d = new Date(`${day}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

/** The last day that ended, days running from 05:00 to 05:00 on the wall clock. */
export function lastDay(now: number, tz: string): string {
	const w = wall(now, tz);
	return addDays(w.date, w.hour < 5 ? -2 : -1);
}

/** The instant a wall clock shows 05:00 on a date, on days the clock changes too. */
export function fiveOClock(date: string, tz: string): number {
	let t = Date.parse(`${date}T05:00:00Z`);
	for (let i = 0; i < 3; i++) {
		const w = wall(t, tz);
		t += (5 - w.hour) * 3600_000 + (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${w.date}T00:00:00Z`));
	}
	return t;
}

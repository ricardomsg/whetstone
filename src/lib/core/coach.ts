// The nightly coach's answer, made safe: what the app accepts from the model. Deterministic; tested in tests/coach.test.ts.

export interface CoachTask {
	title: string;
	instruction: string;
	material: string; // text to work on, may be empty
	criteria: string[]; // what the answer is judged on
	minutes: number;
	kind: 'writing' | 'prompt' | 'other'; // a prompt is judged by what a reader with only the answer understands
	source?: TaskSource; // the line of theirs it was built on: shown only once the answer is graded
}

/** A line the learner wrote, how it could have been written, and what the exercise has to do with it. */
export interface TaskSource {
	yours: string;
	better: string;
	connection: string;
}

export interface CoachStep {
	exercise: string;
	lang: 'en' | 'pt-PT' | 'mixed'; // mixed: reviews only
	count: number;
	reason: string;
	items?: string[]; // chosen or newly written items of the step's exercise
	tasks?: CoachTask[]; // E1 only: exercises the coach wrote
}

/** What the coach may schedule, and a ceiling that only stops a runaway reply: how much fits is decided by the session's length. */
export const COACH_LIMITS: Record<string, number> = { A1: 20, A2: 8, A4: 8, A8: 10, B2: 60, B3: 8, E1: 12 };
const MAX_STEPS = 12;

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** An exercise the coach wrote: plain text with a ceiling on every field, or nothing. Takes anything. */
export function safeTask(raw: unknown): CoachTask | null {
	const t = obj(raw);
	const title = oneLine(typeof t.title === 'string' ? t.title : '').slice(0, 100);
	const instruction = plain(t.instruction).slice(0, 1200);
	if (!title || !instruction) return null;
	const criteria = [...new Set(arr(t.criteria).map((c) => plain(c).replace(/\s+/g, ' ').slice(0, 160)).filter(Boolean))].slice(0, 5);
	const s = obj(t.source);
	// the learner's line is kept as written, numbers and all, so it can be checked against what they wrote
	const line = (x: unknown, n: number) => plain(x).replace(/\s+/g, ' ').slice(0, n);
	const source = { yours: line(s.yours, 400), better: line(s.better, 400), connection: line(s.connection, 300) };
	return { title, instruction, material: plain(t.material).slice(0, 3000), criteria, minutes: Math.max(1, Math.min(10, Math.round(Number(t.minutes)) || 3)), kind: t.kind === 'writing' || t.kind === 'prompt' ? t.kind : 'other', ...(source.yours && source.better ? { source } : {}) };
}

/**
 * A task as the page gets it before the answer. Where it came from is kept until it is graded, as the better version of
 * the learner's line can be the answer. A prompt task also keeps what the reader must get right, and says only how many
 * there are: shown beforehand, that list is the prompt.
 */
export function taskShown({ source: _, ...t }: CoachTask): CoachTask & { hidden: number } {
	return t.kind === 'prompt' ? { ...t, criteria: [], hidden: t.criteria.length } : { ...t, hidden: 0 };
}

/** The share of an answer's words that stand in a run of three or more words taken from the texts. */
export function copiedShare(answer: string, texts: string[], n = 3): number {
	const words = (s: string) => squash(s).split(' ').filter(Boolean);
	const w = words(answer);
	const known = new Set(texts.map(words).flatMap((x) => x.slice(0, Math.max(0, x.length - n + 1)).map((_, i) => x.slice(i, i + n).join(' '))));
	const taken = new Set<number>();
	for (let i = 0; i + n <= w.length; i++) if (known.has(w.slice(i, i + n).join(' '))) for (let j = i; j < i + n; j++) taken.add(j);
	return w.length ? taken.size / w.length : 0;
}

/**
 * A prompt is a copy when it hands the task back: three quarters of its words are the task's own, and three quarters of
 * the material (the instruction, when there is none) are in it. Using some of the material's wording is no copy: a good
 * prompt gives the facts as they stand. An answer under twelve words is never one.
 */
export function isCopy(answer: string, instruction: string, material: string): boolean {
	if (squash(answer).split(' ').length < 12) return false;
	return copiedShare(answer, [instruction, material]) >= 0.75 && copiedShare(material || instruction, [answer]) >= 0.75;
}

/**
 * The lines of the material an answer holds as they stand, so a refused answer can be shown what counted as pasted. A
 * line of prose, over 25 words, is taken a sentence at a time; a single word is never listed.
 */
export function pastedLines(answer: string, material: string): string[] {
	const sentences = (l: string) => (squash(l).split(' ').length > 25 ? l.split(/(?<=[.!?])\s+(?=\S)/) : [l]);
	const pieces = material.split('\n').flatMap((l) => sentences(l.trim())).map((l) => l.trim().replace(/^[-*•]\s+/, ''));
	const all = ` ${squash(answer)} `;
	// a note of two words is shorter than a run, so it counts when it stands whole in the answer
	return pieces.filter((l) => {
		const n = squash(l).split(' ').filter(Boolean).length;
		return n >= 3 ? copiedShare(l, [answer]) >= 0.75 : n === 2 && all.includes(` ${squash(l)} `);
	});
}

/** Keep only known exercises, one step per exercise and language, with counts and items inside what was offered (id → "exercise:lang"). A paused exercise is kept only for the cards the coach set for it. Takes anything. */
export function safeSteps(raw: unknown, paused: Record<string, string>, offered: Map<string, string>): CoachStep[] {
	const out: CoachStep[] = [];
	for (const x of arr(raw)) {
		const s = obj(x);
		const ex = typeof s.exercise === 'string' ? s.exercise : '';
		if (!Object.hasOwn(COACH_LIMITS, ex)) continue;
		const lang = ex === 'B2' ? 'mixed' : s.lang;
		if (lang !== 'en' && lang !== 'pt-PT' && lang !== 'mixed') continue;
		if ((lang === 'mixed') !== (ex === 'B2') || out.some((o) => o.exercise === ex && o.lang === lang)) continue;
		const reason = oneLine(typeof s.reason === 'string' ? s.reason : '').slice(0, 300);
		if (ex === 'E1') {
			const same = (a: CoachTask, b: CoachTask) => a.title === b.title && a.instruction === b.instruction && a.material === b.material;
			const tasks = arr(s.tasks).map(safeTask).filter((t): t is CoachTask => !!t).filter((t, i, all) => all.findIndex((o) => same(o, t)) === i).slice(0, COACH_LIMITS.E1);
			if (tasks.length) out.push({ exercise: ex, lang, count: tasks.length, reason, tasks });
		} else {
			// reviews are the one step that may be set to none
			const asked = s.count == null || s.count === '' ? (ex === 'B2' ? 10 : NaN) : Math.round(Number(s.count));
			const count = Math.max(ex === 'B2' ? 0 : 1, Math.min(COACH_LIMITS[ex], Number.isFinite(asked) ? asked : 1));
			const items = [...new Set(arr(s.items).filter((id): id is string => typeof id === 'string'))].filter((id) => offered.get(id) === `${ex}:${lang}`).slice(0, count);
			out.push({ exercise: ex, lang, count, reason, ...(items.length ? { items } : {}) });
		}
		if (out.length === MAX_STEPS) break;
	}
	return onlyCards(out, paused);
}

/** A paused exercise runs only on the cards the coach set for it, as many as there are: nothing else of it is served. */
export function onlyCards(steps: CoachStep[], paused: Record<string, string>): CoachStep[] {
	return steps.filter((s) => !paused[s.exercise] || s.items?.length).map((s) => (paused[s.exercise] ? { ...s, count: s.items!.length } : s));
}

/** Items the coach wrote for a step: what the database may keep, so nothing that repeats the owner's text gets through. */
export interface NewItem {
	exercise: 'A1' | 'A2' | 'A4' | 'A8';
	lang: 'en' | 'pt-PT';
	target: string | null;
	prompt: Record<string, unknown>;
	pos?: string;
}

const str = (x: unknown, n: number) => oneLine(typeof x === 'string' ? x : '').slice(0, n).trim();
const GAP = '___';
// oneLine() would take the blank for markup, so it is carried through as one character
export const gapped = (x: unknown, n: number) => (typeof x === 'string' ? oneLine(x.replace(/_{2,}/g, '\u2423')).slice(0, n).replace(/\u2423/g, GAP) : '');

export function safeNew(ex: string, lang: unknown, raw: unknown, texts: string[], uses: (text: string, word: string) => boolean): NewItem | null {
	if (lang !== 'en' && lang !== 'pt-PT') return null;
	const r = obj(raw);
	let it: NewItem | null = null;
	if (ex === 'A1') {
		const target = str(r.word, 40).toLowerCase();
		const definition = str(r.definition, 220);
		const example = gapped(r.example, 220);
		if (!/^[\p{L}][\p{L}'’ -]*$/u.test(target) || target.split(' ').length > 3 || !definition) return null;
		if (uses(definition, target) || (example && uses(example, target))) return null; // it would give itself away
		const accept = [target, ...arr(r.accept).map((a) => str(a, 40).toLowerCase()).filter((a) => a && !uses(`${definition} ${example}`, a))].slice(0, 5);
		const n = Number(r.syllables);
		it = { exercise: 'A1', lang, target, pos: str(r.pos, 10) || undefined, prompt: { definition, example: example.includes(GAP) ? example : '', accept, hints: Number.isInteger(n) && n > 0 && n < 10 ? { syllables: n } : {} } };
	} else if (ex === 'A4') {
		const target = str(r.word, 120);
		const sentence = str(r.sentence, 260);
		const register = str(r.register, 30).toLowerCase().replace(/[^a-z-]+/g, '-') || 'neutral';
		if (!target || !sentence.toLowerCase().includes(target.toLowerCase())) return null;
		it = { exercise: 'A4', lang, target, prompt: { sentence, register } };
	} else if (ex === 'A2') {
		const prompt = str(r.category, 80);
		if (!prompt) return null;
		it = { exercise: 'A2', lang, target: null, prompt: { kind: 'semantic', prompt } };
	} else if (ex === 'A8') {
		// lang is the language of the answer; the cue and its sentence are in the other one
		const target = str(r.word, 60);
		const cue = str(r.cue, 60);
		const context = str(r.context, 220);
		const accept = arr(r.accept).map((a) => str(a, 60)).filter((a) => a && a.toLowerCase() !== target.toLowerCase()).slice(0, 5);
		if (!target || !cue || !context.toLowerCase().includes(cue.toLowerCase())) return null;
		if ([target, ...accept].some((w) => uses(context, w))) return null; // the sentence is shown before the answer
		const gap = gapped(r.gapped, 220);
		const kind = ['word', 'phrase', 'idiom'].includes(r.kind as string) ? (r.kind as string) : target.includes(' ') ? 'phrase' : 'word';
		it = { exercise: 'A8', lang, target, pos: str(r.pos, 10) || undefined, prompt: { cue, context, gapped: gap.includes(GAP) && !uses(gap, target) ? gap : '', trap: str(r.trap, 60), note: str(r.note, 200), kind, category: 'coach', accept, hints: {} } };
	}
	if (!it || sharesRun([it.target ?? '', ...Object.values(it.prompt).flat()].filter((v): v is string => typeof v === 'string'), texts)) return null;
	return it;
}

/** Whether any of the new texts repeats five words in a row from the texts that were sent. */
export function sharesRun(fresh: string[], texts: string[], n = 5): boolean {
	const runs = (s: string) => {
		const w = squash(s).split(' ').filter(Boolean);
		return w.slice(0, Math.max(0, w.length - n + 1)).map((_, i) => w.slice(i, i + n).join(' '));
	};
	const known = new Set(texts.flatMap(runs));
	// a text shorter than a run is protected whole
	const short = texts.map(squash).filter((t) => t.length >= 12 && t.split(' ').length >= 3 && t.split(' ').length < n);
	return fresh.flatMap(runs).some((r) => known.has(r)) || fresh.some((f) => short.some((t) => ` ${squash(f)} `.includes(` ${t} `)));
}

/** Plain text over several lines, for an exercise: no tags, links, embeds or code, nothing a note app would act on. */
export function plain(s: unknown): string {
	if (typeof s !== 'string') return '';
	return s
		.replace(/\r\n?|[\u2028\u2029]/g, '\n')
		.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\ufeff]+/g, ' ')
		// characters first: removing one must not join the halves of an address or a fence
		.replace(/[<>`[\]|\\$]/g, '')
		.replace(/~{2,}|%{2,}/g, (m) => m[0])
		.replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/\S*|\bwww\.\S*/gi, '')
		.replace(/[ \t]+/g, ' ')
		.replace(/ ?\n ?/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

/**
 * One line of plain text for the review file, which other programs open too: no tags, links, images, embeds, code or
 * block markers, so nothing the model wrote can load an address or run in a note app.
 */
export function oneLine(s: string): string {
	return s
		.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\ufeff]+/g, ' ')
		.replace(/[<>`[\]|\\$%{}*_]/g, '')
		.replace(/~{2,}/g, '~')
		.replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/\S*|\bwww\.\S*/gi, '')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^[#\-+=~\d.)!]+\s+/, '');
}

export const squash = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The line under an exercise's heading in the exercises file that says which attempt it records. */
export const workMark = (attemptId: string) => `<!-- attempt ${attemptId} -->`;

/**
 * The part of a day's exercises file that records one graded attempt: the section marked with its id, or, in a file
 * written before marks, the unmarked section at its place in the order the attempts were graded, when its heading
 * carries the same score. `graded` is every graded attempt of that date, in the order they were graded.
 */
export function workSection(md: string, attemptId: string, graded: { id: string; score: number }[]): { title: string; body: string } | null {
	const sections = md.replace(/\r\n?/g, '\n').split(/^(?=## )/m).filter((s) => s.startsWith('## '));
	const markOf = (s: string) => s.match(/^<!-- attempt (\S+) -->$/m)?.[1] ?? null;
	let hit = sections.find((s) => markOf(s) === attemptId);
	if (!hit) {
		const marked = new Set(sections.map(markOf));
		const order = graded.filter((g) => !marked.has(g.id));
		const i = order.findIndex((g) => g.id === attemptId);
		const s = i < 0 ? undefined : sections.filter((x) => !markOf(x))[i];
		if (s && Number(s.split('\n')[0].match(/\((\d+)\)\s*$/)?.[1]) === order[i].score) hit = s;
	}
	if (!hit) return null;
	const [head, ...rest] = hit.split('\n');
	return { title: head.slice(3).replace(/\s*\(\d+\)\s*$/, ''), body: rest.filter((l) => !/^<!-- attempt \S+ -->$/.test(l)).join('\n').trim() };
}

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

/** Marks a review written under these rules, so one written under older ones is never used as a comparison. */
const BASIS = 'Writing judged as writing, prompts by whether they were understood.';
export const basis = (day: string) => `${BASIS} Day reviewed: ${day}.`;

/** The day a review read, or null when it was written under older rules. */
export function reviewedDay(md: string): string | null {
	const at = md.indexOf(BASIS);
	return at < 0 ? null : (md.slice(at).match(/Day reviewed: (\d{4}-\d{2}-\d{2})\./)?.[1] ?? null);
}

export interface Misread {
	said: string;
	then: string;
	missing: string;
	better: string;
}

/** A prompt counts as misunderstood only when both lines are really there, the correction right for it, in one conversation, with no message missing before it. */
export function provenMisreads(raw: unknown, conversations: string[][], gap = ''): Misread[] {
	const text = (x: unknown) => (typeof x === 'string' ? x.slice(0, 400).trim() : '');
	const seen = new Set<string>();
	const follows = (then: string, message: string) => (squash(then).split(' ').length < 4 ? squash(then) !== '' && squash(then) === squash(message) : isQuoteFrom(then, [message]));
	return arr(raw)
		.map(obj)
		.map((m) => ({ said: text(m.said), then: text(m.then), missing: text(m.missing), better: text(m.better) }))
		.filter((m) => {
			if (!m.missing) return false;
			for (const [n, c] of conversations.entries()) {
				const i = c.findIndex((t) => t !== gap && isQuoteFrom(m.said, [t]));
				if (i < 0 || !c.some((u, j) => j > i && u !== gap && c[j - 1] !== gap && follows(m.then, u))) continue;
				if (seen.has(`${n}:${i}`)) return false;
				seen.add(`${n}:${i}`);
				return true;
			}
			return false;
		})
		.slice(0, 5);
}

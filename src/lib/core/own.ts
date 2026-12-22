// Practice made from the learner's own lines: what the nightly review found in their writing, made safe, and turned into
// cards for Definition → word and Review. Deterministic; tested in tests/own.test.ts.
import { gapped, isQuoteFrom, oneLine, plain, safeNew, squash, type CoachStep, type NewItem } from './coach';
import { namesWord } from './notes';
import { sentenceUsesWord } from './text';

/** word: a better word or expression for what they wrote. grammar: the small or changed word their sentence needed. */
export type OwnKind = 'word' | 'grammar';

/** A line of theirs and the same line said better, with the answer left out. It holds their text, so it lives in the journal folder only. */
export interface OwnLine {
	yours: string;
	gapped: string;
}

export interface Finding {
	kind: OwnKind;
	item: NewItem; // on neutral subjects: this is what the database may keep
	line: OwnLine | null; // null when it would show the answer: the card then stands on its meaning and example
}

const GAP = '___';
export const MAX_FINDINGS = 12;

const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/**
 * One finding of the review as a card, or null. The meaning and the example are written by the coach and may repeat
 * nothing of the texts. The line must be theirs, from writing or speech, so a prompt never becomes a card; a grammatical
 * fault only from writing, as speech is transcribed by machine.
 */
export function safeFinding(raw: unknown, from: { writing: string[]; spoken: string[]; all: string[] }): Finding | null {
	const r = obj(raw);
	const kind: OwnKind = r.kind === 'grammar' ? 'grammar' : 'word';
	const yours = plain(r.yours).replace(/\s+/g, ' ').slice(0, 300);
	// what they wrote already is no answer to what was missing
	const accept = arr(r.accept).filter((a) => typeof a === 'string' && a.trim() && !(kind === 'word' && namesWord(yours, a)));
	const item = safeNew('A1', r.lang, { word: r.word, definition: r.meaning, example: r.example, accept, pos: r.pos, syllables: r.syllables }, from.all, kind === 'grammar' ? namesWord : sentenceUsesWord);
	if (!item) return null;
	const target = item.target!;
	const better = gapped(r.better, 300);
	if (yours.split(' ').length < 4 || !isQuoteFrom(yours, kind === 'grammar' ? from.writing : [...from.writing, ...from.spoken])) return null;
	const fair =
		better.split(GAP).length === 2 &&
		better.split(' ').length >= 4 &&
		squash(better.replace(GAP, target)) !== squash(yours) &&
		// the word may not stand in what is shown before it is found; a small grammatical word can stand elsewhere in the line
		(kind === 'grammar' || ![target, ...((item.prompt.accept as string[]) ?? [])].some((w) => namesWord(`${yours} ${better}`, w)));
	const line = fair ? { yours, gapped: better } : null;
	if (!line && (kind === 'grammar' || !item.prompt.example)) return null; // nothing would show where the word goes
	return { kind, item: { ...item, prompt: { ...item.prompt, own: kind } }, line };
}

/** Every sound finding, the first of each word. Takes anything. */
export function safeFindings(raw: unknown, from: Parameters<typeof safeFinding>[1]): Finding[] {
	const out: Finding[] = [];
	for (const x of arr(raw)) {
		const f = safeFinding(x, from);
		if (f && !out.some((o) => o.item.lang === f.item.lang && o.item.target === f.item.target && (f.kind === 'word' || o.line?.gapped === f.line?.gapped))) out.push(f);
		if (out.length === MAX_FINDINGS) break;
	}
	return out;
}

/**
 * Whether a text gives an answer of a card away: the word asked for, or another that is accepted. For a word, the word itself. A small grammatical word stands in any text,
 * so there it is the word together with the one before it in the line (or after it, when the line opens on the gap).
 */
export function gives(shown: string, answers: string[], kind: OwnKind, line: OwnLine | null): boolean {
	if (kind === 'word' || !line) return kind === 'word' && answers.some((w) => w && namesWord(shown, w));
	const [before, after] = line.gapped.split(GAP).map((s) => squash(s).split(' ').filter(Boolean));
	return answers.some((w) => w && ` ${squash(shown)} `.includes(` ${squash((before.length ? [before.at(-1), w] : [w, after[0]]).join(' '))} `));
}

/** The most own cards a session takes: half its minutes, at one each, so there is room for the reviews that keep them. */
export const ownRoom = (minutes: number) => Math.max(1, Math.min(12, Math.round(minutes / 2)));

/**
 * The session with the learner's own words at its head: their cards open Definition → word in each language, the other
 * word games and the reviews follow in the coach's order, and its written exercises come last. Without any waiting, the
 * coach's plan stands as it is.
 */
export function ownFirst(steps: CoachStep[], own: { en: string[]; 'pt-PT': string[] }, room: number): CoachStep[] {
	let left = room;
	const head: CoachStep[] = [];
	for (const lang of ['en', 'pt-PT'] as const) {
		const ids = own[lang].slice(0, left);
		if (!ids.length) continue;
		left -= ids.length;
		const planned = steps.find((s) => s.exercise === 'A1' && s.lang === lang);
		const count = Math.max(ids.length, planned?.count ?? 0); // a step planned longer keeps its length: the drill chooses the rest
		const items = [...new Set([...ids, ...(planned?.items ?? [])])].slice(0, count);
		head.push({ exercise: 'A1', lang, count, reason: planned?.reason || (lang === 'en' ? 'Words your own sentences were missing: read your line and find the better word.' : 'Words your own Portuguese sentences were missing: read your line and find the better word.'), items });
	}
	if (!head.length) return steps;
	const rest = steps.filter((s) => !head.some((h) => h.exercise === s.exercise && h.lang === s.lang));
	return [...head, ...rest.filter((s) => s.exercise !== 'E1'), ...rest.filter((s) => s.exercise === 'E1')];
}

/** The practised words that turn up in a day's own texts: the word or a plain inflection, never one that merely starts alike. */
export const wordsUsed = <T extends { word: string }>(words: T[], texts: string[]): T[] => {
	const all = texts.map(oneLine).join('\n');
	return words.filter((w) => namesWord(all, w.word));
};

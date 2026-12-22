// Practice made from the learner's own lines: what the nightly review found in what they wrote or said, made safe, and turned into
// cards for Definition → word and Review. Deterministic; tested in tests/own.test.ts.
import { gapped, isQuoteFrom, oneLine, plain, safeNew, squash, type CoachStep, type NewItem } from './coach';
import { STOP_EN, STOP_PT } from './journal';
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
	prompt: boolean; // the line is from a message to an assistant, not from writing or speech
	line: OwnLine | null; // null when it would show the answer: the card then stands on its meaning and example
}

const GAP = '___';
export const MAX_FINDINGS = 12;
/** Prompts weigh less than writing and speech: they are many and written fast, and would crowd out the rest. */
export const MAX_FROM_PROMPTS = 2;

const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});

/**
 * One finding of the review as a card, or null. The meaning and the example are written by the coach and may repeat
 * nothing of the texts. The line must be theirs. A word may come from writing, speech or
 * a prompt; a grammatical fault only from writing, as speech is transcribed by machine and a prompt is judged on whether
 * it was understood.
 */
export function safeFinding(raw: unknown, from: { writing: string[]; spoken: string[]; prompts: string[]; all: string[] }): Finding | null {
	const r = obj(raw);
	const kind: OwnKind = String(r.kind ?? '').trim().toLowerCase() === 'grammar' ? 'grammar' : 'word';
	const yours = plain(r.yours).replace(/\s+/g, ' ').slice(0, 300);
	// what they wrote already is no answer to what was missing
	const accept = arr(r.accept).filter((a) => typeof a === 'string' && a.trim() && !(kind === 'word' && namesWord(yours, a)));
	const item = safeNew('A1', r.lang, { word: r.word, definition: r.meaning, example: r.example, accept, pos: r.pos, syllables: r.syllables }, from.all, kind === 'grammar' ? namesWord : sentenceUsesWord);
	if (!item) return null;
	const target = item.target!;
	const better = gapped(r.better, 300);
	const prompt = kind === 'word' && !isQuoteFrom(yours, [...from.writing, ...from.spoken]);
	if (yours.split(' ').length < 4 || !isQuoteFrom(yours, prompt ? from.prompts : kind === 'grammar' ? from.writing : [...from.writing, ...from.spoken])) return null;
	const fair =
		better.split(GAP).length === 2 &&
		better.split(' ').length >= 4 &&
		squash(better.replace(GAP, target)) !== squash(yours) &&
		// the word may not stand in what is shown before it is found; a small grammatical word can stand elsewhere in the line
		(kind === 'grammar' || ![target, ...((item.prompt.accept as string[]) ?? [])].some((w) => namesWord(`${yours} ${better}`, w)));
	// a small word is grammar whatever the finding calls itself, and a prompt gives none
	if (prompt && target.split(' ').every((w) => (item.lang === 'en' ? STOP_EN : STOP_PT).has(w))) return null;
	const line = fair ? { yours, gapped: better } : null;
	if (!line && (kind === 'grammar' || !item.prompt.example)) return null; // nothing would show where the word goes
	return { kind, item: { ...item, prompt: { ...item.prompt, own: kind } }, prompt, line };
}

/** Every sound finding, the first of each word: those from writing and speech, then the few from prompts. Takes anything. */
export function safeFindings(raw: unknown, from: Parameters<typeof safeFinding>[1]): Finding[] {
	const out: Finding[] = [];
	const sound = arr(raw).map((x) => safeFinding(x, from)).filter((f): f is Finding => !!f);
	for (const f of [...sound.filter((f) => !f.prompt), ...sound.filter((f) => f.prompt)]) {
		if (f.prompt && out.filter((o) => o.prompt).length === MAX_FROM_PROMPTS) break;
		if (!out.some((o) => o.item.lang === f.item.lang && o.item.target === f.item.target && (f.kind === 'word' || o.line?.gapped === f.line?.gapped))) out.push(f);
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
 * coach's plan stands as it is. "own" is in order of weight, both languages in one list, so that neither can take all the room.
 */
export function ownFirst(steps: CoachStep[], own: { id: string; lang: string }[], room: number): CoachStep[] {
	const taken = own.slice(0, room);
	const head: CoachStep[] = [];
	for (const lang of ['en', 'pt-PT'] as const) {
		const ids = taken.filter((o) => o.lang === lang).map((o) => o.id);
		if (!ids.length) continue;
		const planned = steps.find((s) => s.exercise === 'A1' && s.lang === lang);
		const count = Math.max(ids.length, planned?.count ?? 0); // a step planned longer keeps its length: the drill chooses the rest
		const items = [...new Set([...ids, ...(planned?.items ?? [])])].slice(0, count);
		head.push({ exercise: 'A1', lang, count, reason: planned?.reason || (lang === 'en' ? 'Words your own sentences were missing: read your line and find the better word.' : 'Words your own Portuguese sentences were missing: read your line and find the better word.'), items });
	}
	if (!head.length) return steps;
	const rest = steps.filter((s) => !head.some((h) => h.exercise === s.exercise && h.lang === s.lang));
	return [...head, ...rest.filter((s) => s.exercise !== 'E1'), ...rest.filter((s) => s.exercise === 'E1')];
}

/** One of each in turn, for as long as both last. */
export const inTurn = <T>(a: T[], b: T[]): T[] => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [...a.slice(i, i + 1), ...b.slice(i, i + 1)]).flat();

/** The practised words that turn up in a day's own texts: the word or a plain inflection, never one that merely starts alike. */
export const wordsUsed = <T extends { word: string }>(words: T[], texts: string[]): T[] => {
	const all = texts.map(oneLine).join('\n');
	return words.filter((w) => namesWord(all, w.word));
};

// The coach's notes: what it keeps about the learner between one day and the next, as Markdown files of dated lines.
// The coach writes the files itself, in a session; this file decides which writes go through. Deterministic; tested in
// tests/agent.test.ts (the write rule) and tests/notes.test.ts.
import { normWord, stripAccents, tokens } from './text';

/** The files every set of notes starts with, and what belongs in each. The chat may add others. */
export const NOTE_FILES: Record<string, string> = {
	Student: 'Who they are as a learner: what they write and say and for whom, how they take feedback, what keeps them going.',
	Goals: 'What they want to be able to do, in their own terms, and by when if they said.',
	Preferences: 'What they asked for: how they want to be taught, what to give more or less of, what to leave alone. Only from what they said themselves.',
	Progress: 'Where they stand and what has changed: what got better, since when, and what shows it.',
	Struggles: 'What keeps going wrong, as patterns: when it was first and last seen, and whether it is easing.',
	Teaching: 'What was tried and how it went, what works with this learner, and what to do next.'
};

export const LOG = 'Log'; // one file a day, added to and never rewritten
export const FILE_MAX = 6000; // characters of one file of notes
export const LOG_MAX = 3000; // characters of one day's log
export const FILES_MAX = 12;

/** One note as plain text on one line, for a line the app itself adds: no tags, links, embeds, code or block markers. */
export function noteLine(x: unknown, max = 400): string {
	if (typeof x !== 'string') return '';
	return x
		.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\ufeff]+/g, ' ')
		.replace(/[<>`[\]|\\${}*_]/g, '')
		.replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/\S*|\bwww\.\S*/gi, '')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^[#\-+=~>!\s]+/, '')
		.slice(0, max)
		.trim();
}

/** A file's name: one of the known ones in any case, or a new plain name. Never a path. */
export function noteFile(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const name = raw.trim().replace(/\.md$/i, '');
	const known = [...Object.keys(NOTE_FILES), LOG].find((k) => k.toLowerCase() === name.toLowerCase());
	if (known) return known;
	if (!/^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+){0,3}$/.test(name) || name.length > 30 || /^(readme|agents|claude)$/i.test(name)) return null;
	return name[0].toUpperCase() + name.slice(1);
}

/** One day's log, by its date. */
export const logFile = (raw: unknown): string | null => (typeof raw === 'string' && /^Log\/\d{4}-\d{2}-\d{2}$/.test(raw.trim().replace(/\.md$/i, '')) ? raw.trim().replace(/\.md$/i, '') : null);

// what a note app would load, run or follow: a tag, an embed, a link, code or a query, an address
const ACTS = /[<>`[\]{}$]|~~~|:\/\/|\bwww\./i;

/**
 * Why a session may not write a file of notes this way, or null when it may. "name" is the file's path inside the notes
 * folder, "before" the file as it stands (null when there is none) and "after" what it would hold. "day" is the day the
 * session works on: the only log it may write. The nightly review may not touch what the owner said themselves, nor
 * start a file. What is checked for giving something away (see givesAway) is only what the write adds.
 */
export function refuseNote(name: string, before: string | null, after: string, o: { run: 'chat' | 'night'; day: string; files: number; gives?: (text: string) => boolean }): string | null {
	const m = name.match(/^(Log\/)?([^/]+)\.md$/);
	const isLog = !!m?.[1];
	if (!m || (isLog ? !logFile(`${LOG}/${m[2]}`) : noteFile(m[2]) !== m[2] || m[2] === LOG)) return 'Notes are files with a plain name such as Student.md, directly in Notes/, and one file a day in Notes/Log/, named by its date.';
	if (isLog) {
		if (m[2] !== o.day) return `The only day of the log you may write is Log/${o.day}.md.`;
		if (before != null && !after.startsWith(before.trimEnd())) return "A day's log is added to at its end and never rewritten.";
	} else if (o.run === 'night') {
		if (m[2] === 'Preferences' || m[2] === 'Goals') return `${m[2]} is theirs: it is written only in the chat, from what they tell you themselves.`;
		if (before == null && !Object.hasOwn(NOTE_FILES, m[2])) return 'A new file of notes is started in the chat, not by the nightly review.';
	}
	if (before == null && !isLog && o.files >= FILES_MAX) return `There are ${FILES_MAX} files of notes already: merge two before starting another.`;
	const max = isLog ? LOG_MAX : FILE_MAX;
	if (after.length > max && after.length > (before?.length ?? 0)) return `That would take the file past ${max} characters: merge and trim it first.`;
	const had = new Set((before ?? '').split('\n').map((l) => l.trim()));
	const added = after.split('\n').filter((l) => l.trim() && !had.has(l.trim()));
	if (added.some((l) => ACTS.test(l))) return 'Notes are plain lines: no link, address, tag, embed, bracket or code.';
	if (o.gives && added.some(o.gives)) return 'A note may not name a word that a drill or a review card will ask for, nor say what an exercise still open is judged on. Describe the kind of word instead.';
	return null;
}

/** How full a file of notes is, so the coach can merge and trim before it has no room. */
export const nearlyFull = (name: string, text: string) => text.length > (name.startsWith(`${LOG}/`) ? LOG_MAX : FILE_MAX) * 0.8;

/**
 * Whether a text names a word: the word itself or a plain inflection of it, and nothing that merely starts alike
 * ("concise" is not "concrete"). Narrower than sentenceUsesWord() on purpose: that one checks an answer, and a guard
 * that loose would refuse ordinary notes.
 */
export function namesWord(text: string, word: string): boolean {
	const w = stripAccents(normWord(word));
	if (!w) return false;
	if (w.includes(' ')) return ` ${tokens(text).map(stripAccents).join(' ')} `.includes(` ${w} `);
	const last = w.at(-1)!;
	const forms = new Set([w, `${w}s`, `${w}es`, `${w}d`, `${w}ed`, `${w}ing`, `${w}${last}ed`, `${w}${last}ing`, `${w}ly`]);
	if (last === 'e') forms.add(`${w.slice(0, -1)}ing`);
	if (last === 'y') for (const end of ['ies', 'ied', 'ily']) forms.add(w.slice(0, -1) + end);
	return tokens(text).map(stripAccents).some((t) => forms.has(t));
}

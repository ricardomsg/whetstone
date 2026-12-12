// The coach's notes: what it keeps about the learner between one day and the next, as Markdown files of dated lines.
// The model proposes changes; this file decides what a change may be and applies it. Deterministic; tested in tests/notes.test.ts.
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
export const NOTE_MAX = 400; // characters of one note
export const FILE_MAX = 6000; // characters of one file of notes
export const LOG_MAX = 3000; // characters of one day's log
export const FILES_MAX = 12;

export interface NoteOp {
	file: string; // a file of notes, or "Log"
	kind: 'add' | 'replace' | 'remove';
	text: string; // the note to write (add, replace)
	old: string; // the note it replaces or removes, as it stands in the file
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const squash = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// what the app puts before a note: the list mark, and the day or the time it was written
const STAMP = /^(?:[-*+] +)?(?:(?:\d{4}-\d{2}-\d{2}|\d{2}:\d{2}|night): +)?/;

/**
 * One note as plain text on one line: no tags, links, embeds, code or block markers, so nothing a model wrote can load
 * an address or run in a note app. Figures stay ("2 of 3 posts", "80%"); a list mark or a date it came with does not.
 */
export function noteLine(x: unknown, max = NOTE_MAX): string {
	if (typeof x !== 'string') return '';
	return x
		.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\ufeff]+/g, ' ')
		.replace(/[<>`[\]|\\${}*_]/g, '')
		.replace(/~{2,}/g, '~')
		.replace(/%{2,}/g, '%')
		.replace(/\b[a-z][a-z0-9+.-]{1,20}:\/\/\S*|\bwww\.\S*/gi, '')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(STAMP, '')
		.replace(/^[#\-+=~>!\s]+/, '')
		.slice(0, max)
		.trim();
}

/** A file's name as the model may give it: one of the known ones in any case, or a new plain name. Never a path. */
export function noteFile(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const name = raw.trim().replace(/\.md$/i, '');
	const known = [...Object.keys(NOTE_FILES), LOG].find((k) => k.toLowerCase() === name.toLowerCase());
	if (known) return known;
	if (!/^[A-Za-z][A-Za-z0-9]*(?: [A-Za-z0-9]+){0,3}$/.test(name) || name.length > 30 || /^readme$/i.test(name)) return null;
	return name[0].toUpperCase() + name.slice(1);
}

/** One day's log, by its date: the only other thing in the folder that can be asked for. */
export const logFile = (raw: unknown): string | null => (typeof raw === 'string' && /^Log\/\d{4}-\d{2}-\d{2}$/.test(raw.trim().replace(/\.md$/i, '')) ? raw.trim().replace(/\.md$/i, '') : null);

/**
 * What the app takes as changes to the notes: {"file", "add"}, {"file", "replace", "with"} or {"file", "remove"},
 * each one line of plain text. "closed" names files this writer may not change, and "fixed" keeps it to the files
 * every set of notes starts with. Takes anything.
 */
export function safeNoteOps(raw: unknown, o: { max: number; closed?: string[]; fixed?: boolean }): NoteOp[] {
	const out: NoteOp[] = [];
	for (const x of Array.isArray(raw) ? raw : []) {
		const r = obj(x);
		const file = noteFile(r.file);
		if (!file || o.closed?.includes(file) || (o.fixed && file !== LOG && !Object.hasOwn(NOTE_FILES, file))) continue;
		const [add, old, fresh] = [noteLine(r.add), noteLine(r.replace ?? r.remove), noteLine(r.with)];
		let op: NoteOp | null = null;
		if (add) op = { file, kind: 'add', text: add, old: '' };
		else if (r.replace != null && old && fresh) op = { file, kind: 'replace', text: fresh, old };
		else if (r.remove != null && old) op = { file, kind: 'remove', text: '', old };
		// a day's log is a record of that day: it is added to and never rewritten
		if (!op || (file === LOG && op.kind !== 'add')) continue;
		out.push(op);
		if (out.length === o.max) break;
	}
	return out;
}

export interface NoteChange {
	file: string;
	kind: NoteOp['kind'];
	text: string;
}
export interface NoteSkip extends NoteChange {
	why: 'full' | 'not found' | 'gives something away' | 'too many files' | 'not written';
}

const BULLET = /^- (?:(?:\d{4}-\d{2}-\d{2}|\d{2}:\d{2}|night): )?(.*)$/;
const start = (name: string) => (name.startsWith(`${LOG}/`) ? `# ${name.slice(LOG.length + 1)}\n` : `# ${name}\n\n${NOTE_FILES[name] ?? 'Notes the coach keeps under this heading.'}\n`);

/**
 * Apply changes to the files, in order. "files" holds every file by name as it stands (a day's log as "Log/<date>");
 * what comes back holds only those that changed. A note is one top-level list line, dated by the app; lines a person
 * wrote any other way are left as they are. A note that would give something away (see givesAway) is refused.
 */
export function applyNoteOps(files: Record<string, string>, ops: NoteOp[], o: { day: string; logStamp: string; gives?: (text: string) => boolean }): { files: Record<string, string>; done: NoteChange[]; skipped: NoteSkip[] } {
	const now: Record<string, string> = { ...files };
	const changed = new Set<string>();
	const done: NoteChange[] = [];
	const skipped: NoteSkip[] = [];
	for (const op of ops) {
		const isLog = op.file === LOG;
		// a file that exists under another spelling of the name is that file
		const name = isLog ? `${LOG}/${o.day}` : (Object.keys(now).find((k) => k.toLowerCase() === op.file.toLowerCase()) ?? op.file);
		const shown = { file: name, kind: op.kind, text: op.text || op.old };
		const skip = (why: NoteSkip['why']) => void skipped.push({ ...shown, why });
		if (op.kind !== 'remove' && o.gives?.(op.text)) {
			skip('gives something away');
			continue;
		}
		const exists = Object.hasOwn(now, name);
		if (!exists && !isLog && Object.keys(now).filter((k) => !k.startsWith(`${LOG}/`)).length >= FILES_MAX) {
			skip('too many files');
			continue;
		}
		const lines = (exists ? now[name] : start(name)).replace(/\s+$/, '').split('\n');
		const notes = () => lines.map((l, i) => [squash(l.match(BULLET)?.[1] ?? ''), i] as const).filter(([t]) => t);
		const same = (text: string) => notes().find(([t]) => t === squash(text))?.[1] ?? -1;
		// the note itself, or its start when that names one note and no other
		const at = (old: string) => {
			const q = squash(old);
			if (!q) return -1;
			const exact = same(old);
			const hits = notes().filter(([t]) => q.length >= 12 && t.startsWith(q));
			return exact >= 0 ? exact : hits.length === 1 ? hits[0][1] : -1;
		};
		const line = `- ${isLog ? o.logStamp : o.day}: ${op.text}`;
		if (op.kind === 'add') {
			if (same(op.text) >= 0) continue; // already there, word for word: a second run of the same day adds nothing
			if (lines.join('\n').length + line.length + 2 > (isLog ? LOG_MAX : FILE_MAX)) {
				skip('full');
				continue;
			}
			if (!BULLET.test(lines.at(-1) ?? '') && !/^\s+\S/.test(lines.at(-1) ?? '')) lines.push('');
			lines.push(line);
		} else {
			const i = at(op.old);
			if (i < 0) {
				skip('not found');
				continue;
			}
			if (op.kind === 'replace') lines[i] = line;
			else {
				// what a person hung under a note goes with it
				let n = 1;
				while (i + n < lines.length && /^\s+\S/.test(lines[i + n])) n++;
				lines.splice(i, n);
			}
		}
		now[name] = lines.join('\n') + '\n';
		changed.add(name);
		done.push(shown);
	}
	return { files: Object.fromEntries([...changed].map((k) => [k, now[k]])), done, skipped };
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

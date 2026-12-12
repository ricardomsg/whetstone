// The coach's notes on disk: a folder of Markdown files that the nightly review and the chat both read and add to.
// It sits in the journal folder when there is one, so the notes stay with the texts they are about, and beside the
// database otherwise. Nothing of it is kept in the database.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync } from 'node:fs';
import { join, sep } from 'node:path';
import { env } from '../env';
import { sqlite } from '../db';
import { localDate } from '../dates';
import { openFeedback, setStatus } from '../feedback';
import { coachNotesDir, journalAvailable, writeAtomic } from '../journal/store';
import { PAUSED } from '$lib/content/paused';
import { sharesRun } from '$lib/core/coach';
import { applyNoteOps, FILE_MAX, LOG, LOG_MAX, NOTE_FILES, logFile, namesWord, nearlyFull, noteFile, noteLine, type NoteChange, type NoteOp, type NoteSkip } from '$lib/core/notes';

const README = `# The coach's notes

Whetstone's coach keeps these files about you, as a teacher keeps notes on a student: who you are as a learner, what you want, what you asked for, how you are doing, what keeps going wrong and what it has tried. It reads them before every review and every answer in the chat, and adds to them afterwards.

- Each note is one line, with the date it was written. \`Log/\` holds one file a day.
- The files are yours. Change or delete anything: the coach works from what is here. It adds to a file only while the file is under 6,000 characters, and to a day of the log under 3,000, so that everything fits in what it reads.
- \`Preferences.md\` holds only what you told it yourself. The nightly review never writes there.
- To have something remembered or forgotten, tell the coach in the chat.
`;

const LOGS_SENT = 5; // days of the log the coach is given without asking

/**
 * The folder, made if missing. Throws when it cannot be used, and the callers go on without notes. A journal folder
 * that is set but not there (a mount that is late) is such a case: notes written beside the database meanwhile would
 * be lost to the coach as soon as the folder came back.
 */
function root(): string {
	if (env.journalDir && !journalAvailable()) throw new Error('The journal folder is not there');
	const dir = env.journalDir ? coachNotesDir() : join(env.dataDir, 'coach-notes');
	mkdirSync(join(dir, LOG), { recursive: true });
	// neither the folder nor its log may be a link to somewhere else
	for (const d of [dir, join(dir, LOG)]) if (lstatSync(d).isSymbolicLink()) throw new Error('The notes folder is a link');
	if (env.journalDir) {
		const base = realpathSync(env.journalDir);
		if (!realpathSync(dir).startsWith(base + sep)) throw new Error('The notes folder is outside the journal folder');
	}
	return dir;
}

/** A file by its checked name ("Goals", "Log/2026-01-02"): the names come from noteFile() and logFile(), never from a path. */
const pathOf = (dir: string, name: string) => join(dir, `${name}.md`);
const isFile = (p: string) => existsSync(p) && lstatSync(p).isFile();

function read(dir: string, name: string): string | null {
	const p = pathOf(dir, name);
	return isFile(p) ? readFileSync(p, 'utf8') : null;
}

function write(dir: string, name: string, text: string) {
	const p = pathOf(dir, name);
	if (existsSync(p) && !lstatSync(p).isFile()) throw new Error('Not a file');
	renameSync(writeAtomic(p, text), p);
}

/** The files a fresh set of notes starts with. One that was deleted comes back empty the next time notes are read. */
function seeded(): string {
	const dir = root();
	if (!existsSync(join(dir, 'README.md'))) write(dir, 'README', README);
	for (const [name, what] of Object.entries(NOTE_FILES)) if (!existsSync(pathOf(dir, name))) write(dir, name, `# ${name}\n\n${what}\n`);
	adopt(dir);
	return dir;
}

const listed = (dir: string, sub = '') =>
	readdirSync(join(dir, sub), { withFileTypes: true })
		.filter((e) => e.isFile() && e.name.endsWith('.md'))
		.map((e) => e.name.slice(0, -3));

/** The files of notes, the starting ones first, then any the coach or the owner added. */
function names(dir: string): string[] {
	const all = listed(dir).filter((n) => noteFile(n) === n && n !== LOG);
	const first = Object.keys(NOTE_FILES).filter((n) => all.includes(n));
	return [...first, ...all.filter((n) => !first.includes(n)).sort()];
}

const logDays = (dir: string): string[] => listed(dir, LOG).filter((n) => logFile(`${LOG}/${n}`)).sort().reverse();

export interface Notes {
	files: { file: string; notes: string; nearlyFull?: true }[];
	log: { day: string; notes: string }[];
	olderLogDays: number;
}

/** Everything the coach is handed of its notes: every file, and the log of the last days. Null when there is no folder to keep them in. */
export function coachNotes(): Notes | null {
	try {
		const dir = seeded();
		const days = logDays(dir);
		return {
			files: names(dir).map((file) => {
				const notes = read(dir, file) ?? '';
				return { file, notes: notes.slice(0, FILE_MAX + 2000), ...(nearlyFull(file, notes) ? { nearlyFull: true as const } : {}) };
			}),
			log: days.slice(0, LOGS_SENT).reverse().map((day) => ({ day, notes: (read(dir, `${LOG}/${day}`) ?? '').slice(0, LOG_MAX + 1000) })),
			olderLogDays: Math.max(0, days.length - LOGS_SENT)
		};
	} catch (e) {
		console.error('coach notes unavailable', e);
		return null;
	}
}

/** One file, or one day of the log, by name; with no name, what there is to ask for. */
export function readNotes(name: string | null): unknown {
	try {
		const dir = seeded();
		if (!name) return { files: names(dir), logDays: logDays(dir).slice(0, 120) };
		const ok = logFile(name) ?? noteFile(name);
		const text = ok && ok !== LOG ? (read(dir, ok)?.slice(0, 20_000) ?? null) : null;
		return text == null ? { note: 'There is no such file of notes.', files: names(dir), logDays: logDays(dir).slice(0, 30) } : { file: ok, notes: text };
	} catch {
		return 'The notes cannot be read.';
	}
}

/** The notes as pages for the owner: each file as it stands. */
export function notesForOwner(): { where: string; files: { file: string; text: string }[]; log: { day: string; text: string }[] } | null {
	try {
		const dir = seeded();
		return {
			where: env.journalDir ? 'Whetstone/Coach/Notes in your journal folder' : 'coach-notes beside the database',
			files: names(dir).map((file) => ({ file, text: (read(dir, file) ?? '').slice(0, 40_000) })),
			log: logDays(dir).slice(0, 30).map((day) => ({ day, text: (read(dir, `${LOG}/${day}`) ?? '').slice(0, 20_000) }))
		};
	} catch {
		return null;
	}
}

/**
 * Whether a note would give something away. The notes are shown to the owner and quoted in the chat, so a note may not
 * name a word that a drill is about to ask for (one with a review card, in today's plan or in a drill that is open),
 * nor repeat four words in a row of "hidden": what an exercise not answered yet will be judged on. A4 is left out, as
 * its word stands in the sentence it shows, and so are paused drills. This holds when the note is written: a word
 * noted today can get a card tomorrow.
 */
export function givesAway(o: { also?: string[]; hidden?: string[] } = {}): (text: string) => boolean {
	const words = new Set((o.also ?? []).filter(Boolean));
	const add = (rows: unknown[]) => rows.forEach((r) => (r as { w: string | null }).w && words.add((r as { w: string }).w));
	const out = ['A4', ...Object.keys(PAUSED)];
	const not = `i.exercise NOT IN (${out.map(() => '?').join(',')})`;
	add(sqlite.prepare(`SELECT DISTINCT i.target w FROM card c JOIN item i ON i.id = c.item_id WHERE c.suspended = 0 AND ${not}`).all(...out));
	add(sqlite.prepare(`SELECT DISTINCT i.target w FROM attempt a JOIN item i ON i.id = a.item_id WHERE a.finished_at IS NULL AND a.started_at > ? AND ${not}`).all(Date.now() - 24 * 3_600_000, ...out));
	const plan = sqlite.prepare('SELECT plan FROM daily_session WHERE date = ? ORDER BY created_at DESC LIMIT 1').get(localDate()) as { plan: string } | undefined;
	const ids = plan ? (JSON.parse(plan.plan) as { exercise: string; items?: string[] }[]).filter((s) => !out.includes(s.exercise)).flatMap((s) => s.items ?? []) : [];
	if (ids.length) add(sqlite.prepare(`SELECT target w FROM item WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids));
	const list = [...words];
	const hidden = (o.hidden ?? []).filter(Boolean);
	return (text) => list.some((w) => namesWord(text, w)) || (hidden.length > 0 && sharesRun([text], hidden, 4));
}

const clock = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone: env.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);

/**
 * Write changes into the notes. "day" dates the notes and names the log file they go to; "logStamp" marks a log line
 * (a time of day from the chat, "night" from the review). Returns what was written and what was refused, and never throws.
 */
export function remember(ops: NoteOp[], o: { day?: string; logStamp?: string; also?: string[]; hidden?: string[] } = {}): { done: NoteChange[]; skipped: NoteSkip[] } {
	if (!ops.length) return { done: [], skipped: [] };
	const lost = (c: NoteChange): NoteSkip => ({ ...c, why: 'not written' });
	try {
		const dir = seeded();
		const day = o.day ?? localDate();
		const before: Record<string, string> = {};
		for (const n of names(dir)) before[n] = read(dir, n) ?? '';
		const log = read(dir, `${LOG}/${day}`);
		if (log != null) before[`${LOG}/${day}`] = log;
		const r = applyNoteOps(before, ops, { day, logStamp: o.logStamp ?? clock(Date.now()), gives: givesAway(o) });
		const failed = new Set<string>();
		for (const [name, text] of Object.entries(r.files)) {
			try {
				write(dir, name, text);
			} catch (e) {
				console.error('a file of coach notes could not be written', e);
				failed.add(name);
			}
		}
		return { done: r.done.filter((d) => !failed.has(d.file)), skipped: [...r.skipped, ...r.done.filter((d) => failed.has(d.file)).map(lost)] };
	} catch (e) {
		console.error('coach notes could not be written', e);
		return { done: [], skipped: ops.map((op) => lost({ file: op.file, kind: op.kind, text: op.text || op.old })) };
	}
}

/**
 * Standing notes filed for the coach before it kept notes of its own become lines under Preferences, once.
 * They are the owner's own wishes, so they are taken as they stand.
 */
let adopted = false;
function adopt(dir: string) {
	if (adopted) return;
	adopted = true;
	for (const f of openFeedback('coach').reverse()) {
		const text = noteLine(f.body, 600); // as much of it as the coach was sent each night
		const before = { Preferences: read(dir, 'Preferences') ?? '' };
		const r = applyNoteOps(before, [{ file: 'Preferences', kind: 'add', text, old: '' }], { day: new Date(f.createdAt).toISOString().slice(0, 10), logStamp: '' });
		if (r.skipped.length || !text) continue; // no room: it stays where it was, and is tried again when the app next starts
		if (r.files.Preferences) write(dir, 'Preferences', r.files.Preferences);
		setStatus(f.id, 'done', "Now in the coach's notes, under Preferences.");
	}
}

/** Move any standing note from before into the notes now, so that a page listing feedback shows what is true. Never throws. */
export function adoptStanding() {
	try {
		seeded();
	} catch {
		// no folder to move them to: they stay where they are
	}
}

/** For tests: forget that the standing notes were looked at. */
export const _forget = () => void (adopted = false);

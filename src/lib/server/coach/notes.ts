// The coach's folder on disk: its instructions (AGENTS.md) and the notes it keeps, as Markdown files. Every coach
// session starts in this folder, is handed the notes, and writes to them itself. It sits in the journal folder when
// there is one, so the notes stay with the texts they are about, and beside the database otherwise. Nothing of it is
// kept in the database.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync } from 'node:fs';
import { join, sep } from 'node:path';
import { env } from '../env';
import { sqlite } from '../db';
import { localDate } from '../dates';
import { openFeedback, setStatus } from '../feedback';
import { coachDir, journalAvailable, writeAtomic } from '../journal/store';
import { PAUSED } from '$lib/content/paused';
import { sharesRun } from '$lib/core/coach';
import { FILE_MAX, LOG, LOG_MAX, NOTE_FILES, logFile, namesWord, nearlyFull, noteFile, noteLine } from '$lib/core/notes';
import { AGENTS_MD, NOTES_README } from './brief';

export const NOTES = 'Notes';
const LOGS_SENT = 5; // days of the log a session is handed without asking

/**
 * The coach's folder, made if missing. Throws when it cannot be used, and the callers go on without it. A journal
 * folder that is set but not there (a mount that is late) is such a case: notes written beside the database meanwhile
 * would be lost to the coach as soon as the folder came back.
 */
function folder(): string {
	if (env.journalDir && !journalAvailable()) throw new Error('The journal folder is not there');
	const dir = env.journalDir ? coachDir() : join(env.dataDir, 'coach');
	// neither the folder, its notes nor its log may be a link to somewhere else: each is looked at before anything is made in it
	for (const d of [dir, join(dir, NOTES), join(dir, NOTES, LOG)]) {
		mkdirSync(d, { recursive: true });
		if (lstatSync(d).isSymbolicLink()) throw new Error("The coach's folder is a link");
	}
	if (env.journalDir && !realpathSync(dir).startsWith(realpathSync(env.journalDir) + sep)) throw new Error("The coach's folder is outside the journal folder");
	return dir;
}

const isFile = (p: string) => existsSync(p) && lstatSync(p).isFile();

function write(p: string, text: string) {
	if (existsSync(p) && !lstatSync(p).isFile()) throw new Error('Not a file');
	renameSync(writeAtomic(p, text), p);
}

/** A file of notes by its checked name ("Goals", "Log/2026-01-02"): the names come from noteFile() and logFile(), never from a path. */
const pathOf = (notes: string, name: string) => join(notes, `${name}.md`);
const read = (notes: string, name: string): string | null => (isFile(pathOf(notes, name)) ? readFileSync(pathOf(notes, name), 'utf8') : null);

/**
 * The coach's folder with what it starts with: its instructions, and the files of notes. A file that was deleted comes
 * back the next time: the instructions as the app ships them, a file of notes empty.
 */
export function coachFolder(): { dir: string; notes: string } {
	const dir = folder();
	const notes = join(dir, NOTES);
	if (!existsSync(join(dir, 'AGENTS.md'))) write(join(dir, 'AGENTS.md'), AGENTS_MD);
	if (!existsSync(join(notes, 'README.md'))) write(join(notes, 'README.md'), NOTES_README);
	for (const [name, what] of Object.entries(NOTE_FILES)) if (!existsSync(pathOf(notes, name))) write(pathOf(notes, name), `# ${name}\n\n${what}\n`);
	adopt(notes);
	return { dir, notes };
}

const listed = (dir: string) =>
	readdirSync(dir, { withFileTypes: true })
		.filter((e) => e.isFile() && e.name.endsWith('.md'))
		.map((e) => e.name.slice(0, -3));

/** The files of notes, the starting ones first, then any the coach or the owner added. */
export function noteNames(notes: string): string[] {
	const all = listed(notes).filter((n) => noteFile(n) === n && n !== LOG);
	const first = Object.keys(NOTE_FILES).filter((n) => all.includes(n));
	return [...first, ...all.filter((n) => !first.includes(n)).sort()];
}

const logDays = (notes: string): string[] => listed(join(notes, LOG)).filter((n) => logFile(`${LOG}/${n}`)).sort().reverse();

export interface Notes {
	files: { file: string; notes: string; nearlyFull?: true }[];
	log: { day: string; notes: string }[];
	olderLogDays: number;
}

/** Everything a session is handed of the notes: every file, and the log of the last days. Null when there is no folder to keep them in. */
export function coachNotes(): Notes | null {
	try {
		const { notes } = coachFolder();
		const days = logDays(notes);
		return {
			files: noteNames(notes).map((file) => {
				const text = read(notes, file) ?? '';
				return { file, notes: text.slice(0, FILE_MAX + 2000), ...(nearlyFull(file, text) ? { nearlyFull: true as const } : {}) };
			}),
			log: days.slice(0, LOGS_SENT).reverse().map((day) => ({ day, notes: (read(notes, `${LOG}/${day}`) ?? '').slice(0, LOG_MAX + 1000) })),
			olderLogDays: Math.max(0, days.length - LOGS_SENT)
		};
	} catch (e) {
		console.error('coach notes unavailable', e);
		return null;
	}
}

/** The notes as pages for the owner: each file as it stands, and the instructions the coach works by. */
export function notesForOwner(): { where: string; instructions: string; files: { file: string; text: string }[]; log: { day: string; text: string }[] } | null {
	try {
		const { dir, notes } = coachFolder();
		return {
			where: env.journalDir ? 'Whetstone/Coach in your journal folder' : 'the folder coach beside the database',
			instructions: (isFile(join(dir, 'AGENTS.md')) ? readFileSync(join(dir, 'AGENTS.md'), 'utf8') : '').slice(0, 40_000),
			files: noteNames(notes).map((file) => ({ file, text: (read(notes, file) ?? '').slice(0, 40_000) })),
			log: logDays(notes).slice(0, 30).map((day) => ({ day, text: (read(notes, `${LOG}/${day}`) ?? '').slice(0, 20_000) }))
		};
	} catch {
		return null;
	}
}

/**
 * Whether a note would give something away. The notes are shown to the owner and quoted in the chat, so a note may not
 * name a word that a drill is about to ask for (one with a review card, in today's plan or in a drill that is open),
 * nor repeat four words in a row of "hidden": what an exercise not answered yet will be judged on. A4 is left out, as
 * its word stands in the sentence it shows, and so are the cards of paused drills, unless the coach set them for today. This holds when the note is written: a word
 * noted today can get a card tomorrow.
 */
export function givesAway(o: { also?: string[]; hidden?: string[] } = {}): (text: string) => boolean {
	const words = new Set((o.also ?? []).filter(Boolean));
	// a small grammatical word would refuse every note, and says nothing without its line
	const notSmall = "coalesce(json_extract(i.prompt, '$.own'), '') != 'grammar'";
	const add = (rows: unknown[]) => rows.forEach((r) => (r as { w: string | null }).w && words.add((r as { w: string }).w));
	const resting = ['A4', ...Object.keys(PAUSED)];
	add(sqlite.prepare(`SELECT DISTINCT i.target w FROM card c JOIN item i ON i.id = c.item_id WHERE c.suspended = 0 AND ${notSmall} AND i.exercise NOT IN (${resting.map(() => '?').join(',')})`).all(...resting));
	// a paused drill opens only on a card the coach set, so what is open or planned counts for it too
	const out = ['A4'];
	add(sqlite.prepare(`SELECT DISTINCT i.target w FROM attempt a JOIN item i ON i.id = a.item_id WHERE a.finished_at IS NULL AND a.started_at > ? AND ${notSmall} AND i.exercise != 'A4'`).all(Date.now() - 24 * 3_600_000));
	const plan = sqlite.prepare('SELECT plan FROM daily_session WHERE date = ? ORDER BY created_at DESC LIMIT 1').get(localDate()) as { plan: string } | undefined;
	const ids = plan ? (JSON.parse(plan.plan) as { exercise: string; items?: string[] }[]).filter((s) => !out.includes(s.exercise)).flatMap((s) => s.items ?? []) : [];
	// words from their own writing that wait for a coming session
	add(sqlite.prepare(`SELECT DISTINCT i.target w FROM item i WHERE json_extract(i.prompt, '$.own') = 'word' AND i.active = 1 AND NOT EXISTS (SELECT 1 FROM card c WHERE c.item_id = i.id)`).all());
	if (ids.length) add(sqlite.prepare(`SELECT i.target w FROM item i WHERE ${notSmall} AND i.id IN (${ids.map(() => '?').join(',')})`).all(...ids));
	const list = [...words];
	const hidden = (o.hidden ?? []).filter(Boolean);
	return (text) => list.some((w) => namesWord(text, w)) || (hidden.length > 0 && sharesRun([text], hidden, 4));
}

/**
 * Standing notes filed for the coach before it kept notes of its own become lines under Preferences, once.
 * They are the owner's own wishes, so they are taken as they stand.
 */
let adopted = false;
function adopt(notes: string) {
	if (adopted) return;
	adopted = true;
	for (const f of openFeedback('coach').reverse()) {
		const text = noteLine(f.body, 600); // as much of it as the coach was sent each night
		const after = `${(read(notes, 'Preferences') ?? '').trimEnd()}\n- ${new Date(f.createdAt).toISOString().slice(0, 10)}: ${text}\n`;
		if (!text || after.length > FILE_MAX) continue; // no room: it stays where it was, and is tried again when the app next starts
		write(pathOf(notes, 'Preferences'), after);
		setStatus(f.id, 'done', "Now in the coach's notes, under Preferences.");
	}
}

/** Move any standing note from before into the notes now, so that a page listing feedback shows what is true. Never throws. */
export function adoptStanding() {
	try {
		coachFolder();
	} catch {
		// no folder to move them to: they stay where they are
	}
}

/** For tests: forget that the standing notes were looked at. */
export const _forget = () => void (adopted = false);

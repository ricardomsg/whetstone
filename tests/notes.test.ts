// Every text here is invented.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FILE_MAX, logFile, namesWord, noteFile, NOTE_FILES } from '../src/lib/core/notes';
import { env } from '../src/lib/server/env';
import { db, schema } from '../src/lib/server/db';
import { _forget, coachFolder, coachNotes, givesAway, notesForOwner } from '../src/lib/server/coach/notes';
import { localDate } from '../src/lib/server/dates';
import { fileFeedback, listFeedback } from '../src/lib/server/feedback';
import { ensureCard } from '../src/lib/server/services';

describe('a file of notes', () => {
	it('is named by one of the known names in any case, by a new plain name, or as one day of the log by its date, and never by a path', () => {
		expect(['goals', 'Goals.md', ' STRUGGLES ', 'log', 'reading habits', 'Tone'].map(noteFile)).toEqual(['Goals', 'Goals', 'Struggles', 'Log', 'Reading habits', 'Tone']);
		for (const bad of ['../Goals', 'Log/2026-01-02', 'a/b', '.hidden', 'README', 'readme.md', 'x'.repeat(31), 'two  spaces', 'semi;colon', 'one two three four five', '', null, 7]) expect(noteFile(bad)).toBeNull();
		expect(logFile('Log/2026-01-02')).toBe('Log/2026-01-02');
		expect(logFile('Log/2026-01-02.md')).toBe('Log/2026-01-02');
		for (const bad of ['Log/../Goals', 'Log/2026-1-2', 'log/2026-01-02', 'Log/2026-01-02/x', 'Goals', null]) expect(logFile(bad)).toBeNull();
	});
	it('takes a word to be named by itself or a plain inflection, never by a word that starts alike', () => {
		for (const [text, word] of [['Missed orchard again', 'orchard'], ['Two orchards', 'orchard'], ['Was meticulously slow', 'meticulous'], ['Kept hedging', 'hedge'], ['Tries, tried, trying', 'try'], ['Stopped there', 'stop'], ['Could not find by and large', 'by and large'], ['Órgão outra vez', 'orgao']]) expect(namesWord(text, word), `${text} / ${word}`).toBe(true);
		for (const [text, word] of [['Writes concrete nouns', 'concise'], ['An orchestra of words', 'orchard'], ['Sets goals well', 'go'], ['More drills', 'dr'], ['By the large door', 'by and large'], ['Anything', '']]) expect(namesWord(text, word), `${text} / ${word}`).toBe(false);
	});
});

describe('the notes on disk', () => {
	const root = mkdtempSync(join(tmpdir(), 'ws-notes-'));
	afterAll(() => rmSync(root, { recursive: true, force: true }));
	const coach = join(root, 'journal/Whetstone/Coach');
	const dir = join(coach, 'Notes');
	const text = (name: string) => readFileSync(join(dir, `${name}.md`), 'utf8');

	beforeEach(() => {
		rmSync(root, { recursive: true, force: true });
		mkdirSync(join(root, 'journal/Journal'), { recursive: true });
		mkdirSync(join(root, 'data'), { recursive: true });
		env.journalDir = join(root, 'journal');
		env.dataDir = join(root, 'data');
		for (const t of [schema.feedback, schema.attempt, schema.dailySession, schema.card, schema.item]) db.delete(t).run();
		_forget();
	});

	it('start in the coach\'s folder with its instructions and the six files, once: what the owner changed stays, a file of notes that was deleted comes back empty, and without a journal folder they live beside the database', () => {
		expect(coachFolder()).toEqual({ dir: coach, notes: dir });
		expect(readdirSync(coach).sort()).toEqual(['AGENTS.md', 'Notes']);
		expect(readdirSync(dir).sort()).toEqual(['Log', 'README.md', ...Object.keys(NOTE_FILES).map((n) => `${n}.md`)].sort());
		writeFileSync(join(coach, 'AGENTS.md'), 'My own rules.\n');
		writeFileSync(join(dir, 'Preferences.md'), '# Preferences\n\nMy own paragraph.\n');
		rmSync(join(dir, 'Progress.md'));
		coachFolder();
		expect(readFileSync(join(coach, 'AGENTS.md'), 'utf8')).toBe('My own rules.\n');
		expect(text('Preferences')).toBe('# Preferences\n\nMy own paragraph.\n');
		expect(text('Progress')).toBe(`# Progress\n\n${NOTE_FILES.Progress}\n`);
		env.journalDir = '';
		expect(coachFolder().dir).toBe(join(root, 'data/coach'));
		expect(existsSync(join(root, 'data/coach/Notes/Student.md'))).toBe(true);
	});
	it('are handed over as they stand: every file, the last days of the log, how many days are older, and which file is nearly full', () => {
		coachFolder();
		for (let d = 1; d <= 7; d++) writeFileSync(join(dir, `Log/2026-01-0${d}.md`), `# 2026-01-0${d}\n\n- night: day ${d}\n`);
		writeFileSync(join(dir, 'Tone.md'), '# Tone\n\n- 2026-01-07: Likes blunt feedback\n');
		writeFileSync(join(dir, 'Goals.md'), `# Goals\n\n${'- x\n'.repeat(FILE_MAX / 4.5)}`);
		writeFileSync(join(dir, 'a draft.txt'), 'x');
		writeFileSync(join(dir, 'Log/draft.md'), 'x');
		const n = coachNotes()!;
		expect(n.files.map((f) => f.file)).toEqual([...Object.keys(NOTE_FILES), 'Tone']);
		expect(n.files.find((f) => f.file === 'Tone')!.notes).toBe('# Tone\n\n- 2026-01-07: Likes blunt feedback\n');
		expect(n.files.filter((f) => f.nearlyFull).map((f) => f.file)).toEqual(['Goals']);
		expect(n.log.map((l) => l.day)).toEqual(['2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07']);
		expect(n.log[4].notes).toBe('# 2026-01-07\n\n- night: day 7\n');
		expect(n.olderLogDays).toBe(2);
		expect(notesForOwner()).toMatchObject({ instructions: expect.stringContaining('# The coach'), files: { length: 7 }, log: { length: 7 } });
	});
	it('may not name a word with a review card, in an open drill or in the plan, save the word of a synonym ladder or of a paused drill, nor repeat what an exercise not answered yet is judged on', () => {
		const item = (id: string, exercise: string, target: string) => ({ id, exercise, lang: 'en' as const, target, prompt: { definition: 'd', accept: [] }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true });
		db.insert(schema.item).values([item('w1', 'A1', 'orchard'), item('w2', 'A1', 'lantern'), item('w3', 'A1', 'harbour'), item('w4', 'A1', 'meadow'), item('p2', 'A4', 'good'), item('p3', 'A8', 'well')] as any).run();
		for (const id of ['w1', 'p2', 'p3']) ensureCard(id, []);
		db.insert(schema.attempt).values({ id: 'a_open', exercise: 'A1', itemId: 'w2', lang: 'en', startedAt: Date.now() - 1000, input: {}, hintsUsed: 0 }).run();
		db.insert(schema.dailySession).values({ id: 'd1', date: localDate(), minutes: 10, lang: 'en', plan: [{ exercise: 'A1', lang: 'en', count: 1, reason: 'r', href: '/', items: ['w3'] }, { exercise: 'A4', lang: 'en', count: 1, reason: 'r', href: '/', items: ['p2'] }], completed: [] } as any).run();
		const gives = givesAway({ also: ['quay'], hidden: ["It knows there are two bikes on the nine o'clock ferry"] });
		for (const t of ['Missed orchard again', 'Lanterns are hard', 'The harbour word was slow', 'A quay took three hints', 'Set a prompt task: it must say there are two bikes on the nine o clock ferry']) expect(gives(t), t).toBe(true);
		for (const t of ['Slow on words for places outdoors', 'A meadow is fine', 'Good at openings, writes well under time', 'Set a prompt task on leaving a fact unsaid']) expect(gives(t), t).toBe(false);
	});
	it('are not kept beside the database while a journal folder that is set is missing', () => {
		rmSync(join(root, 'journal'), { recursive: true, force: true });
		fileFeedback({ route: 'coach', title: 'Everyday words', body: 'Choose words from everyday speech.' });
		expect(coachNotes()).toBeNull();
		expect(readdirSync(join(root, 'data'))).toEqual([]);
		expect(listFeedback()[0].status).toBe('open');
	});
	it('take the standing notes filed before there were notes, once, and close them', () => {
		const old = fileFeedback({ route: 'coach', title: 'Everyday words', body: 'Choose words from everyday speech,\nnot farm vocabulary.' });
		fileFeedback({ route: 'coach', title: 'Short', body: '10 minutes a day at most.' });
		fileFeedback({ route: 'code', title: 'A bug', body: 'The button is broken' });
		notesForOwner(); // whichever way the notes are first read
		coachNotes();
		expect(text('Preferences').match(/Choose words from everyday speech, not farm vocabulary\./g)).toHaveLength(1);
		expect(text('Preferences')).toContain(': 10 minutes a day at most.');
		expect(listFeedback().map((f) => [f.route, f.status]).sort()).toEqual([['coach', 'done'], ['coach', 'done'], ['code', 'open']]);
		expect(listFeedback().find((f) => f.id === old.id)!.resolution).toContain('Preferences');
	});
	it('are not read nor written through a folder that is a link to somewhere else', () => {
		mkdirSync(join(root, 'elsewhere'));
		mkdirSync(coach, { recursive: true });
		symlinkSync(join(root, 'elsewhere'), dir);
		expect(coachNotes()).toBeNull();
		expect(notesForOwner()).toBeNull();
		expect(existsSync(join(root, 'elsewhere/Goals.md'))).toBe(false);
	});
});

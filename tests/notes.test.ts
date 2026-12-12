// Every text here is invented.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { applyNoteOps, FILE_MAX, FILES_MAX, LOG_MAX, logFile, namesWord, nearlyFull, noteFile, noteLine, NOTE_FILES, NOTE_MAX, safeNoteOps, type NoteOp } from '../src/lib/core/notes';
import { env } from '../src/lib/server/env';
import { db, schema } from '../src/lib/server/db';
import { _forget, coachNotes, givesAway, notesForOwner, readNotes, remember } from '../src/lib/server/coach/notes';
import { localDate } from '../src/lib/server/dates';
import { fileFeedback, listFeedback } from '../src/lib/server/feedback';
import { ensureCard } from '../src/lib/server/services';

const add = (file: string, text: string): NoteOp => ({ file, kind: 'add', text, old: '' });
const at = { day: '2026-01-02', logStamp: '14:05' };

describe('a file of notes', () => {
	it('is named by one of the known names in any case, or by a new plain name, and never by a path', () => {
		expect(['goals', 'Goals.md', ' STRUGGLES ', 'log', 'reading habits', 'Tone'].map(noteFile)).toEqual(['Goals', 'Goals', 'Struggles', 'Log', 'Reading habits', 'Tone']);
		for (const bad of ['../Goals', 'Log/2026-01-02', 'a/b', '.hidden', 'README', 'readme.md', 'x'.repeat(31), 'two  spaces', 'semi;colon', 'one two three four five', '', null, 7]) expect(noteFile(bad)).toBeNull();
	});
	it('is one day of the log only by its date', () => {
		expect(logFile('Log/2026-01-02')).toBe('Log/2026-01-02');
		expect(logFile('Log/2026-01-02.md')).toBe('Log/2026-01-02');
		for (const bad of ['Log/../Goals', 'Log/2026-1-2', 'log/2026-01-02', 'Log/2026-01-02/x', 'Goals', null]) expect(logFile(bad)).toBeNull();
	});
});

describe('what is accepted as a change to the notes', () => {
	it('takes the three shapes, as one line of plain text', () => {
		const ops = safeNoteOps([{ file: 'goals', add: '  Wants posts that\nget passed on <b>now</b> https://example.test/x ' }, { file: 'Struggles', replace: 'Old line', with: 'New line' }, { file: 'Teaching', remove: 'Gone' }], { max: 9 });
		expect(ops).toEqual([
			{ file: 'Goals', kind: 'add', text: 'Wants posts that get passed on bnow/b', old: '' },
			{ file: 'Struggles', kind: 'replace', text: 'New line', old: 'Old line' },
			{ file: 'Teaching', kind: 'remove', text: '', old: 'Gone' }
		]);
	});
	it('keeps the figures of a note, and drops a list mark or a date it came with', () => {
		expect(['2 of 3 posts now lead with the point', '80% of openings are under 12 words', '10 minutes a day at most', '- 2026-01-01: Buries the point', '14:05: Tired today', '# - > Heading marks'].map((x) => noteLine(x))).toEqual(['2 of 3 posts now lead with the point', '80% of openings are under 12 words', '10 minutes a day at most', 'Buries the point', 'Tired today', 'Heading marks']);
	});
	it('keeps a writer to the files every set of notes starts with, when told to', () => {
		const raw = [{ file: 'Preference', add: 'x' }, { file: 'Owner wishes', add: 'x' }, { file: 'Teaching', add: 'kept' }, { file: 'Log', add: 'kept too' }];
		expect(safeNoteOps(raw, { max: 9, fixed: true }).map((o) => o.file)).toEqual(['Teaching', 'Log']);
		expect(safeNoteOps(raw, { max: 9 })).toHaveLength(4);
	});
	it('refuses a file this writer may not change, a bad name, an empty note and a rewrite of the log', () => {
		const raw = [{ file: 'Preferences', add: 'x' }, { file: '../x', add: 'x' }, { file: 'Goals', add: '   ' }, { file: 'Goals', replace: 'a' }, { file: 'Log', remove: 'a' }, { file: 'Log', replace: 'a', with: 'b' }, { file: 'Log', add: 'kept' }, 'junk', null];
		expect(safeNoteOps(raw, { max: 9, closed: ['Preferences'] })).toEqual([{ file: 'Log', kind: 'add', text: 'kept', old: '' }]);
	});
	it('bounds the length of a note and the number of changes, and takes anything', () => {
		expect(safeNoteOps(Array(30).fill({ file: 'Goals', add: 'w '.repeat(900) }), { max: 4 })).toHaveLength(4);
		expect(safeNoteOps([{ file: 'Goals', add: 'w'.repeat(900) }], { max: 4 })[0].text).toHaveLength(NOTE_MAX);
		for (const x of [null, 'text', 4, {}, { file: 'Goals' }]) expect(safeNoteOps(x, { max: 4 })).toEqual([]);
	});
});

describe('a change to the notes', () => {
	it('starts a file with what belongs in it, and dates each note', () => {
		const r = applyNoteOps({}, [add('Goals', 'Wants to write posts that get passed on')], at);
		expect(r.files.Goals).toBe(`# Goals\n\n${NOTE_FILES.Goals}\n\n- 2026-01-02: Wants to write posts that get passed on\n`);
		expect(r.done).toEqual([{ file: 'Goals', kind: 'add', text: 'Wants to write posts that get passed on' }]);
	});
	it('adds nothing a second time', () => {
		const once = applyNoteOps({}, [add('Goals', 'Wants shorter openings')], at).files;
		const twice = applyNoteOps(once, [add('Goals', 'wants shorter openings.')], { ...at, day: '2026-01-03' });
		expect(twice.files).toEqual({});
		expect(twice.done).toEqual([]);
		expect(twice.skipped).toEqual([]);
	});
	it('rewrites and removes a note by its text, or by its start when that names one note', () => {
		const file = '# Struggles\n\nwritten by hand\n\n- 2026-01-01: Buries the point in the third sentence of a post\n- 2026-01-01: Buries the verb at the end\n- Long openings, seen twice\n';
		const r = applyNoteOps({ Struggles: file }, [
			{ file: 'Struggles', kind: 'replace', old: 'buries the point in the third sentence', text: 'Leads with the point now; two slips this week' },
			{ file: 'Struggles', kind: 'remove', old: 'Long openings, seen twice', text: '' },
			{ file: 'Struggles', kind: 'remove', old: 'Something never written', text: '' }
		], at);
		expect(r.files.Struggles).toBe('# Struggles\n\nwritten by hand\n\n- 2026-01-02: Leads with the point now; two slips this week\n- 2026-01-01: Buries the verb at the end\n');
		expect(r.skipped).toEqual([{ file: 'Struggles', kind: 'remove', text: 'Something never written', why: 'not found' }]);
	});
	it('finds a note quoted with its list mark and date, and one that starts with a figure', () => {
		const file = '# Progress\n\n- 2026-01-01: Buries the point in the third sentence\n- 3 posts of 5 lead with the point\n';
		const r = applyNoteOps({ Progress: file }, safeNoteOps([{ file: 'Progress', remove: '- 2026-01-01: Buries the point in the third sentence' }, { file: 'Progress', replace: '3 posts of 5 lead with the point', with: '4 posts of 5 lead with the point' }], { max: 9 }), at);
		expect(r.files.Progress).toBe('# Progress\n\n- 2026-01-02: 4 posts of 5 lead with the point\n');
		expect(r.skipped).toEqual([]);
	});
	it('adds a note that only starts like another, takes what hangs under a removed note with it, and finds a file under another spelling', () => {
		const file = '# Tone\n\n- Likes blunt feedback on posts\n  - said twice\n  - and once more\n- Dislikes praise\n';
		const r = applyNoteOps({ Tone: file }, [add('TONE', 'Likes blunt feedback'), { file: 'tone', kind: 'remove', old: 'Likes blunt feedback on posts', text: '' }], at);
		expect(Object.keys(r.files)).toEqual(['Tone']);
		expect(r.files.Tone).toBe('# Tone\n\n- Dislikes praise\n- 2026-01-02: Likes blunt feedback\n');
	});
	it('does not guess between two notes that start alike', () => {
		const file = '# Struggles\n\n- Buries the point in a post\n- Buries the point in a message\n';
		expect(applyNoteOps({ Struggles: file }, [{ file: 'Struggles', kind: 'remove', old: 'Buries the point', text: '' }], at).skipped[0].why).toBe('not found');
		expect(applyNoteOps({ Struggles: file }, [{ file: 'Struggles', kind: 'remove', old: 'Buries the point in a post', text: '' }], at).files.Struggles).toBe('# Struggles\n\n- Buries the point in a message\n');
	});
	it('writes the log under its day, with the time, and each file only when it changed', () => {
		const r = applyNoteOps({ Goals: '# Goals\n' }, [add('Log', 'Asked for harder sentences'), add('Log', 'Tired today')], at);
		expect(r.files).toEqual({ 'Log/2026-01-02': '# 2026-01-02\n\n- 14:05: Asked for harder sentences\n- 14:05: Tired today\n' });
	});
	it('refuses a note when the file is full, a file too many, and a note that gives a word away', () => {
		const full = `# Goals\n\n${'- x\n'.repeat(FILE_MAX / 4)}`;
		expect(applyNoteOps({ Goals: full }, [add('Goals', 'one more')], at).skipped[0].why).toBe('full');
		expect(applyNoteOps({ 'Log/2026-01-02': `# 2026-01-02\n\n${'- x\n'.repeat(LOG_MAX / 4)}` }, [add('Log', 'one more')], at).skipped[0].why).toBe('full');
		const many = Object.fromEntries(Array.from({ length: FILES_MAX }, (_, i) => [`File${i}`, '# x\n']));
		expect(applyNoteOps(many, [add('Another', 'x')], at).skipped[0].why).toBe('too many files');
		expect(applyNoteOps({ ...many, 'Log/2026-01-01': '# x\n' }, [add('Log', 'x')], at).done).toHaveLength(1);
		const gives = (t: string) => /orchard/.test(t);
		const r = applyNoteOps({}, [add('Struggles', 'Keeps missing orchard'), add('Struggles', 'Misses farm words'), { file: 'Struggles', kind: 'remove', old: 'Misses farm words', text: '' }], { ...at, gives });
		expect(r.skipped).toEqual([{ file: 'Struggles', kind: 'add', text: 'Keeps missing orchard', why: 'gives something away' }]);
		expect(r.done.map((d) => d.kind)).toEqual(['add', 'remove']);
	});
	it('takes a word to be named by itself or a plain inflection, never by a word that starts alike', () => {
		for (const [text, word] of [['Missed orchard again', 'orchard'], ['Two orchards', 'orchard'], ['Was meticulously slow', 'meticulous'], ['Kept hedging', 'hedge'], ['Tries, tried, trying', 'try'], ['Stopped there', 'stop'], ['Could not find by and large', 'by and large'], ['Órgão outra vez', 'orgao']]) expect(namesWord(text, word), `${text} / ${word}`).toBe(true);
		for (const [text, word] of [['Writes concrete nouns', 'concise'], ['An orchestra of words', 'orchard'], ['Sets goals well', 'go'], ['More drills', 'dr'], ['By the large door', 'by and large'], ['Anything', '']]) expect(namesWord(text, word), `${text} / ${word}`).toBe(false);
	});
	it('says when a file is nearly full', () => {
		expect(nearlyFull('Goals', 'x'.repeat(FILE_MAX * 0.9))).toBe(true);
		expect(nearlyFull('Goals', 'x'.repeat(LOG_MAX))).toBe(false);
		expect(nearlyFull('Log/2026-01-02', 'x'.repeat(LOG_MAX * 0.9))).toBe(true);
	});
});

describe('the notes on disk', () => {
	const root = mkdtempSync(join(tmpdir(), 'ws-notes-'));
	afterAll(() => rmSync(root, { recursive: true, force: true }));
	const dir = join(root, 'journal/Whetstone/Coach/Notes');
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

	it('start as the six files and a page that says what they are, in the journal folder', () => {
		const n = coachNotes()!;
		expect(n.files.map((f) => f.file)).toEqual(Object.keys(NOTE_FILES));
		expect(n.log).toEqual([]);
		expect(text('README')).toContain('as a teacher keeps notes on a student');
		expect(text('Goals')).toBe(`# Goals\n\n${NOTE_FILES.Goals}\n`);
	});
	it('live beside the database when there is no journal folder', () => {
		env.journalDir = '';
		remember([add('Goals', 'Wants to speak without hunting for words')], { day: '2026-01-02' });
		expect(readFileSync(join(root, 'data/coach-notes/Goals.md'), 'utf8')).toContain('- 2026-01-02: Wants to speak without hunting for words');
		expect(existsSync(dir)).toBe(false);
	});
	it('keep what is written, hand back every file and the last days of the log, and say how many days are older', () => {
		for (let d = 1; d <= 7; d++) remember([add('Log', `day ${d}`)], { day: `2026-01-0${d}`, logStamp: 'night' });
		remember([add('Goals', 'Wants posts that get passed on'), add('Tone', 'Likes blunt feedback')], { day: '2026-01-07' });
		const n = coachNotes()!;
		expect(n.files.map((f) => f.file)).toEqual([...Object.keys(NOTE_FILES), 'Tone']);
		expect(n.files.find((f) => f.file === 'Goals')!.notes).toContain('- 2026-01-07: Wants posts that get passed on');
		expect(n.log.map((l) => l.day)).toEqual(['2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07']);
		expect(n.log[4].notes).toBe('# 2026-01-07\n\n- night: day 7\n');
		expect(n.olderLogDays).toBe(2);
		expect(readNotes('Log/2026-01-01')).toEqual({ file: 'Log/2026-01-01', notes: '# 2026-01-01\n\n- night: day 1\n' });
		expect(readNotes(null)).toMatchObject({ files: [...Object.keys(NOTE_FILES), 'Tone'], logDays: expect.arrayContaining(['2026-01-01']) });
		expect(readNotes('Log/1999-01-01')).toMatchObject({ note: expect.any(String) });
		expect(notesForOwner()!.files).toHaveLength(7);
	});
	it('take what the owner changed by hand as it stands', () => {
		coachNotes();
		writeFileSync(join(dir, 'Preferences.md'), '# Preferences\n\nMy own paragraph.\n\n- No farm vocabulary\n');
		remember([add('Preferences', 'Ten minutes a day at most')], { day: '2026-01-02' });
		expect(text('Preferences')).toBe('# Preferences\n\nMy own paragraph.\n\n- No farm vocabulary\n- 2026-01-02: Ten minutes a day at most\n');
	});
	it('refuse a note that names a word with a review card, in an open drill or in the plan', () => {
		db.insert(schema.item).values(['w1', 'w2', 'w3', 'w4'].map((id, i) => ({ id, exercise: 'A1', lang: 'en' as const, target: ['orchard', 'lantern', 'harbour', 'meadow'][i], prompt: { definition: 'd', accept: [] }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true })) as any).run();
		ensureCard('w1', []);
		db.insert(schema.attempt).values({ id: 'a_open', exercise: 'A1', itemId: 'w2', lang: 'en', startedAt: Date.now() - 1000, input: {}, hintsUsed: 0 }).run();
		const r = remember([add('Struggles', 'Missed orchard again'), add('Struggles', 'Lanterns are hard'), add('Struggles', 'Harbour took three hints'), add('Struggles', 'Slow on words for places outdoors'), add('Struggles', 'A meadow is fine')], { day: '2026-01-02', also: ['harbour'] });
		expect(r.skipped.map((s) => s.why)).toEqual(['gives something away', 'gives something away', 'gives something away']);
		expect(text('Struggles')).toMatch(/Slow on words for places outdoors\n- 2026-01-02: A meadow is fine\n$/);
		expect(text('Struggles')).not.toMatch(/orchard|antern|arbour/);
	});
	it('refuse a note that names a word of the plan, but not the word of a synonym ladder or of a paused drill', () => {
		const item = (id: string, exercise: string, target: string) => ({ id, exercise, lang: 'en' as const, target, prompt: { definition: 'd', accept: [] }, rating: 1500, rd: 200, vol: 0.06, source: 'seed', parallelSet: 0, active: true });
		db.insert(schema.item).values([item('p1', 'A1', 'harbour'), item('p2', 'A4', 'good'), item('p3', 'A8', 'well')] as any).run();
		ensureCard('p2', []);
		ensureCard('p3', []);
		db.insert(schema.dailySession).values({ id: 'd1', date: localDate(), minutes: 10, lang: 'en', plan: [{ exercise: 'A1', lang: 'en', count: 1, reason: 'r', href: '/', items: ['p1'] }, { exercise: 'A4', lang: 'en', count: 1, reason: 'r', href: '/', items: ['p2'] }], completed: [] } as any).run();
		const gives = givesAway();
		expect(gives('The harbour word was slow')).toBe(true);
		expect(gives('Good at openings, writes well under time')).toBe(false);
	});
	it('refuse a note that repeats what an exercise not answered yet will be judged on', () => {
		const r = remember([add('Log', 'Set a prompt task: it must say there are two bikes on the nine o clock ferry'), add('Log', 'Set a prompt task on leaving a fact unsaid')], { day: '2026-01-02', logStamp: 'night', hidden: ['It knows there are two bikes on the nine o\'clock ferry'] });
		expect(r.skipped.map((s) => s.why)).toEqual(['gives something away']);
		expect(text('Log/2026-01-02')).toBe('# 2026-01-02\n\n- night: Set a prompt task on leaving a fact unsaid\n');
	});
	it('rewrite a long file the owner wrote without cutting it', () => {
		coachNotes();
		const long = `# Student\n\n${'A paragraph of my own. '.repeat(1400)}\n\n- Likes blunt feedback\n`;
		writeFileSync(join(dir, 'Student.md'), long);
		const r = remember([{ file: 'Student', kind: 'replace', old: 'Likes blunt feedback', text: 'Likes blunt feedback, in few words' }, add('Student', 'One more')], { day: '2026-01-02' });
		expect(r.skipped.map((s) => s.why)).toEqual(['full']);
		expect(text('Student')).toBe(long.replace('- Likes blunt feedback', '- 2026-01-02: Likes blunt feedback, in few words'));
	});
	it('are not kept beside the database while a journal folder that is set is missing', () => {
		rmSync(join(root, 'journal'), { recursive: true, force: true });
		fileFeedback({ route: 'coach', title: 'Everyday words', body: 'Choose words from everyday speech.' });
		expect(coachNotes()).toBeNull();
		expect(remember([add('Goals', 'x')]).skipped[0].why).toBe('not written');
		expect(existsSync(join(root, 'data/coach-notes'))).toBe(false);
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
	it('go without notes, and say what was lost, when the folder cannot be used', () => {
		mkdirSync(join(root, 'elsewhere'));
		mkdirSync(join(root, 'journal/Whetstone/Coach'), { recursive: true });
		symlinkSync(join(root, 'elsewhere'), dir);
		expect(coachNotes()).toBeNull();
		expect(remember([add('Goals', 'x')]).skipped).toEqual([{ file: 'Goals', kind: 'add', text: 'x', why: 'not written' }]);
		expect(existsSync(join(root, 'elsewhere/Goals.md'))).toBe(false);
		expect(notesForOwner()).toBeNull();
	});
});

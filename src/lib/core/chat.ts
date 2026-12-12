// The side chat's answer, made safe: what the app accepts from the model, and what the model may be shown.
// Deterministic; tested in tests/chat.test.ts.
import { oneLine, plain } from './coach';
import { LOG, logFile, noteFile, safeNoteOps, type NoteOp } from './notes';

/** Parts of an item that would give the answer away while its attempt is still open. The History page hides the same ones. */
export const HIDDEN_WHILE_OPEN = ['accept', 'hints', 'gapped', 'example', 'note', 'trap', 'reference'] as const;

/** An item's prompt as it may be shown for an attempt: whole once finished, without the answer's traces before. */
export function promptFor(prompt: Record<string, any> | null, finished: boolean): Record<string, any> | null {
	if (!prompt || finished) return prompt;
	const p = { ...prompt };
	for (const k of HIDDEN_WHILE_OPEN) delete p[k];
	return p;
}

/** The answer of an attempt: only once it is finished. A4's target is the flat word, which stands in the sentence shown. */
export const targetFor = (exercise: string, target: string | null, finished: boolean): string | null => (finished || exercise === 'A4' ? target : null);

export const DOCS = ['usage', 'design', 'scoring'] as const;
export type DocName = (typeof DOCS)[number];

export type Look =
	| { what: 'attempts'; exercise?: string; lang?: 'en' | 'pt-PT'; days: number; limit: number }
	| { what: 'attempt'; id: string }
	| { what: 'progress' | 'today' | 'captures' | 'feedback' | 'settings' }
	| { what: 'review' | 'exercises'; date: string } // the coach's review that shaped a date's session, and the work done on its exercises
	| { what: 'notes'; file: string } // one file of the coach's notes or one day of its log; empty for the list
	| { what: 'doc'; name: DocName; section: string }
	| { what: 'files'; under: string }
	| { what: 'source'; path: string; from: number };

export interface Filed {
	route: 'code'; // work on the app. What the coach should remember goes into its notes instead
	title: string;
	text: string;
	attempts: string[]; // attempts it is about, among those the model was shown
	start: boolean; // the owner asked for work to begin now
}

export interface Turn {
	looks: Look[];
	reply: string;
	file: Filed[];
	notes: NoteOp[]; // changes to the coach's notes
	drop: string[]; // filed items the owner withdrew
	start: string[]; // filed items the owner asked to have worked on now
}

/**
 * Whether the owner's own message asks for work to begin. The model's word alone never starts a session: something it
 * read while looking things up could have told it to. A phrasing this misses costs one tap on Start.
 */
export const asksToStart = (message: string) => /(^|[^\p{L}])(start|begin|go ahead|get on|do it|fix it|fix this|fix that|right away|now|session|come[cç]a|inicia|avan[cç]a|arranca|trata|resolve|corrige|j[aá]|agora|sess[aã]o)([^\p{L}]|$)/iu.test(message);

export const MAX_LOOKS = 4; // per round
export const MAX_FILED = 5; // per message
export const MAX_NOTES = 6; // changes to the notes, per message

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const word = (x: unknown, n = 80) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
const int = (x: unknown, lo: number, hi: number, d: number) => {
	const n = Math.round(Number(x));
	return Number.isFinite(n) && x != null && x !== '' ? Math.max(lo, Math.min(hi, n)) : d;
};

/**
 * A path the chat may read: the documentation, the rubrics, the app's own source and its command-line tools.
 * Never anything under seed/ (the items hold the answers of drills still to come, and its notes quote some), the
 * database, or anything outside the app.
 */
export function safeSourcePath(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const p = raw.trim().replace(/^\.\//, '').replace(/\/+$/, '');
	if (!p || p.length > 200 || p.startsWith('/') || /(^|\/)\.\.?(\/|$)/.test(p) || !/^[A-Za-z0-9_.\/[\]()+-]+$/.test(p)) return null;
	if (p === 'README.md') return p;
	if (!/^(docs|rubrics|src|cli)(\/|$)/.test(p)) return null;
	if (/(^|\/)migrations\/meta(\/|$)/.test(p)) return null;
	return p;
}

/** A file the chat may read has one of these endings; a folder is listed instead. */
export const isReadable = (path: string) => /\.(ts|svelte|md|ya?ml|mjs|css|sql|html)$/.test(path);

function safeLook(raw: unknown): Look | null {
	const l = obj(raw);
	switch (l.what) {
		case 'attempts': {
			const exercise = word(l.exercise, 6).toUpperCase();
			return { what: 'attempts', ...(/^[A-Z]\d$/.test(exercise) ? { exercise } : {}), ...(l.lang === 'en' || l.lang === 'pt-PT' ? { lang: l.lang } : {}), days: int(l.days, 1, 365, 7), limit: int(l.limit, 1, 60, 25) };
		}
		case 'attempt': {
			const id = word(l.id, 40);
			return /^[\w-]+$/.test(id) ? { what: 'attempt', id } : null;
		}
		case 'progress':
		case 'today':
		case 'captures':
		case 'feedback':
		case 'settings':
			return { what: l.what };
		case 'review':
		case 'exercises': {
			const date = word(l.date, 10);
			return { what: l.what, date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '' };
		}
		case 'notes': {
			const file = logFile(l.file) ?? noteFile(l.file);
			return { what: 'notes', file: file && file !== LOG ? file : '' };
		}
		case 'doc': {
			const name = DOCS.find((d) => d === l.name);
			return name ? { what: 'doc', name, section: word(l.section, 120) } : null;
		}
		case 'files': {
			const under = safeSourcePath(l.under ?? 'src');
			return under && !isReadable(under) ? { what: 'files', under } : null;
		}
		case 'source': {
			const path = safeSourcePath(l.path);
			return path && isReadable(path) ? { what: 'source', path, from: int(l.from, 1, 100_000, 1) } : null;
		}
		default:
			return null;
	}
}

/**
 * What the app takes from a reply: lookups from a closed list, a reply of bounded length, changes to the coach's notes
 * of a fixed shape, and feedback that names only attempts the model was shown, and withdraws or starts only items that
 * are open. Takes anything.
 */
export function safeTurn(raw: unknown, known: { attempts: Set<string>; open: Set<string> }): Turn {
	const r = obj(raw);
	const looks = arr(r.look).map(safeLook).filter((l): l is Look => !!l).slice(0, MAX_LOOKS);
	const file: Filed[] = [];
	for (const x of arr(r.file)) {
		const f = obj(x);
		const route = f.route == null || f.route === 'code' ? ('code' as const) : null; // nothing else can be filed
		const title = oneLine(typeof f.title === 'string' ? f.title : '').slice(0, 100);
		const text = plain(f.text).slice(0, 2000);
		if (!route || !title || !text) continue;
		const attempts = [...new Set(arr(f.attempts).filter((a): a is string => typeof a === 'string' && known.attempts.has(a)))].slice(0, 8);
		file.push({ route, title, text, attempts, start: f.start === true });
		if (file.length === MAX_FILED) break;
	}
	const ids = (x: unknown) => [...new Set(arr(x).filter((d): d is string => typeof d === 'string' && known.open.has(d)))];
	const drop = ids(r.drop);
	return { looks, reply: typeof r.reply === 'string' ? r.reply.trim().slice(0, 4000) : '', file, notes: safeNoteOps(r.notes, { max: MAX_NOTES }), drop, start: ids(r.start).filter((id) => !drop.includes(id)) };
}

const PAGES: [RegExp, string][] = [
	[/^\/$/, 'Home'],
	[/^\/today/, "Today's session"],
	[/^\/drills/, 'Train: the list of games and tools'],
	[/^\/x\/a1\/setup/, 'Definition → word (A1): choosing languages'],
	[/^\/x\/a1/, 'Definition → word (A1), in a drill'],
	[/^\/x\/a2/, 'Word Rush (A2), in a drill'],
	[/^\/x\/a4/, 'Synonym ladder (A4), in a drill'],
	[/^\/x\/a8/, 'Translate it (A8), in a drill'],
	[/^\/x\/b2/, 'Review (B2), in a drill'],
	[/^\/x\/b3/, 'Use it (B3), in a drill'],
	[/^\/x\/e1/, "Coach's exercise (E1), in a drill"],
	[/^\/journal\/report/, 'Journal: a report'],
	[/^\/journal/, 'Journal: writing an entry'],
	[/^\/capture\/recap/, 'Conversation recap (C1)'],
	[/^\/capture\/tot|^\/tot/, 'Tip-of-the-tongue log (A7)'],
	[/^\/capture\/word|^\/words/, 'Word inbox (B1)'],
	[/^\/capture\/missed/, 'Missing in Portuguese (A8 capture)'],
	[/^\/threads\/[^/]+\/practice/, 'Conversation recall (C2 or C3), in a drill'],
	[/^\/threads/, 'Saved conversations'],
	[/^\/sessions/, 'Work sessions and resume notes (D1, D2)'],
	[/^\/history\/[^/]+|^\/attempts\/[^/]+/, 'History: one attempt'],
	[/^\/history|^\/attempts/, 'History'],
	[/^\/dashboard/, 'Progress'],
	[/^\/benchmark/, 'Benchmark'],
	[/^\/checkin/, 'Check-in (F1)'],
	[/^\/feedback/, 'Feedback: what was filed from this chat'],
	[/^\/notes/, "The coach's notes about them"],
	[/^\/settings/, 'Settings']
];

/** Where the owner is, from the address the browser sent: a label, and the attempt or language it names. Only the path is trusted to be a path. */
export function describePage(raw: unknown): { path: string; about: string; attemptId?: string; lang?: string } {
	const full = typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') ? raw.slice(0, 300) : '/';
	const [path, query = ''] = full.split('#')[0].split('?');
	const about = PAGES.find(([re]) => re.test(path))?.[1] ?? 'another page';
	const attemptId = path.match(/^\/(?:history|attempts)\/([\w-]+)$/)?.[1];
	const lang = new URLSearchParams(query).get('lang');
	return { path, about, ...(attemptId ? { attemptId } : {}), ...(lang === 'en' || lang === 'pt-PT' || lang === 'mixed' ? { lang } : {}) };
}

/** The headings of a Markdown document, for choosing a section. */
export function docIndex(md: string): string[] {
	return md.split('\n').filter((l) => /^#{1,3}\s/.test(l)).map((l) => l.replace(/^#+\s+/, (m) => '  '.repeat(m.trim().length - 1)).trimEnd());
}

/** One section of a Markdown document: from the first heading that contains the words, to the next heading of its level or above. */
export function docSection(md: string, heading: string, max = 9000): string | null {
	const lines = md.split('\n');
	const want = heading.toLowerCase().replace(/^#+\s*/, '').trim();
	if (!want) return null;
	const level = (l: string) => l.match(/^(#{1,6})\s/)?.[1].length ?? 0;
	const at = lines.findIndex((l) => level(l) > 0 && l.toLowerCase().includes(want));
	if (at < 0) return null;
	const end = lines.findIndex((l, i) => i > at && level(l) > 0 && level(l) <= level(lines[at]));
	return lines.slice(at, end < 0 ? undefined : end).join('\n').trim().slice(0, max);
}

/** Cut any value down to what a prompt can carry: long strings shortened, long lists trimmed. */
export function bounded(v: unknown, str = 1500, list = 40, depth = 6): unknown {
	if (typeof v === 'string') return v.length > str ? `${v.slice(0, str)}… (cut)` : v;
	if (v == null || typeof v !== 'object') return v;
	if (depth <= 0) return '…';
	if (Array.isArray(v)) return v.slice(0, list).map((x) => bounded(x, str, list, depth - 1));
	return Object.fromEntries(Object.entries(v).slice(0, 60).map(([k, x]) => [k, bounded(x, str, list, depth - 1)]));
}

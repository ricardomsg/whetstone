// The chat with the coach, made safe: what the app accepts from a session, and what a session may be shown.
// Deterministic; tested in tests/chat.test.ts.
import { oneLine, plain } from './coach';

/** Parts of an item that would give the answer away while its attempt is still open. The History page hides the same ones. */
export const HIDDEN_WHILE_OPEN = ['accept', 'hints', 'gapped', 'example', 'note', 'trap', 'reference'] as const;

/** An item's prompt as it may be shown for an attempt: whole once finished, without the answer's traces before. */
export function promptFor(prompt: Record<string, any> | null, finished: boolean): Record<string, any> | null {
	if (!prompt || finished) return prompt;
	const p = { ...prompt };
	for (const k of HIDDEN_WHILE_OPEN) delete p[k];
	return p;
}

/** The answer of an attempt: only once it is finished. A4's target is the flat word or phrase, which stands in the sentence shown. */
export const targetFor = (exercise: string, target: string | null, finished: boolean): string | null => (finished || exercise === 'A4' ? target : null);

export type Look =
	| { what: 'attempts'; exercise?: string; lang?: 'en' | 'pt-PT'; days: number; limit: number }
	| { what: 'attempt'; id: string }
	| { what: 'progress' | 'today' | 'captures' | 'feedback' | 'settings' }
	| { what: 'review' | 'exercises'; date: string }; // the coach's review that shaped a date's session, and the work done on its exercises

export const LOOKS = ['attempts', 'attempt', 'progress', 'today', 'review', 'exercises', 'captures', 'feedback', 'settings'] as const;

export interface Filed {
	route: 'code'; // work on the app. What the coach should remember goes into its notes instead
	title: string;
	text: string;
	attempts: string[]; // attempts it is about, among those the model was shown
}

/**
 * Whether the owner's own message asks for work to begin. The model's word alone never starts a session: something it
 * read while looking things up could have told it to. A phrasing this misses costs one tap on Start.
 */
export const asksToStart = (message: string) => /(^|[^\p{L}])(start|begin|go ahead|get on|do it|fix it|fix this|fix that|right away|now|session|come[cç]a|inicia|avan[cç]a|arranca|trata|resolve|corrige|j[aá]|agora|sess[aã]o)([^\p{L}]|$)/iu.test(message);

/**
 * Whether the owner's own message asks for today's training to be set or changed: it names the training and asks for
 * something. As with a start, the model's word alone never changes the plan. A phrasing this misses is asked again.
 */
export const asksForPlan = (message: string) =>
	/(^|[^\p{L}])(plan|session|today|exercises?|drills?|games?|cards?|words?|rounds?|ladder|rush|translat\w*|definitions?|plano|sess[aã]o|hoje|exerc[ií]cios?|jogos?|cartas?|palavras?|rondas?)([^\p{L}]|$)/iu.test(message) &&
	/(^|[^\p{L}])(give|set|make|change|swap|replace|put|add|create|write|build|redo|rebuild|another|more|fewer|less|instead|want|need|d[aá]|d[aá]-me|muda|troca|p[oõ]e|cria|faz|escreve|outr[oa]s?|mais|menos|quero|preciso)([^\p{L}]|$)/iu.test(message);

/**
 * Whether the owner's own message names a model: its id, or the words of its name after the first, the family, with
 * the version left to the session ("opus" for Claude Opus 5.6, "sol" for gpt-6.2-sol). The session passes a model on;
 * code checks it was asked for, as with the start itself.
 */
export function namesModel(message: string, m: { id: string; label: string }): boolean {
	const said = ` ${message.toLowerCase().replace(/[^\p{L}\p{N}.-]+/gu, ' ')} `;
	if (said.includes(` ${m.id.toLowerCase()} `)) return true;
	const words = m.label.toLowerCase().split(/[\s-]+/).slice(1).filter((w) => /\p{L}/u.test(w));
	return words.length > 0 && words.every((w) => said.includes(` ${w} `));
}

export const MAX_FILED = 5; // per message

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const word = (x: unknown, n = 80) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
const int = (x: unknown, lo: number, hi: number, d: number) => {
	const n = Math.round(Number(x));
	return Number.isFinite(n) && x != null && x !== '' ? Math.max(lo, Math.min(hi, n)) : d;
};

/**
 * A path inside the app that a coach session may read: the documentation, the rubrics, the app's own source and its
 * command-line tools. Never anything under seed/ (the items hold the answers of drills still to come, and its notes
 * quote some), the database, or anything outside the app.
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

/** A file of the app that a session may read has one of these endings; a folder is listed instead. */
export const isReadable = (path: string) => /\.(ts|svelte|md|ya?ml|mjs|css|sql|html)$/.test(path);

/** A lookup from the closed list, with its numbers bounded, or null. Takes anything. */
export function safeLook(raw: unknown): Look | null {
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
		default:
			return null;
	}
}

/** Feedback as the app files it: complete, of bounded length, as plain text, and about attempts the session was shown. Takes anything. */
export function safeFiled(raw: unknown, shown: Set<string>): Filed | null {
	const f = obj(raw);
	const title = oneLine(typeof f.title === 'string' ? f.title : '').slice(0, 100);
	const text = plain(f.text).slice(0, 2000);
	if (!title || !text) return null;
	return { route: 'code', title, text, attempts: [...new Set(arr(f.attempts).filter((a): a is string => typeof a === 'string' && shown.has(a)))].slice(0, 8) };
}

const PAGES: [RegExp, string][] = [
	[/^\/$/, 'Home: a day\'s plan and the calendar'],
	[/^\/today/, "A day's plan: today's, unless they chose an earlier day"],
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
	[/^\/learn\/[^/]+/, 'Learn: a topic, in conversation with the tutor'],
	[/^\/learn/, 'Learn: the list of topics'],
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

/** Cut any value down to what a prompt can carry: long strings shortened, long lists trimmed. */
export function bounded(v: unknown, str = 1500, list = 40, depth = 6): unknown {
	if (typeof v === 'string') return v.length > str ? `${v.slice(0, str)}… (cut)` : v;
	if (v == null || typeof v !== 'object') return v;
	if (depth <= 0) return '…';
	if (Array.isArray(v)) return v.slice(0, list).map((x) => bounded(x, str, list, depth - 1));
	return Object.fromEntries(Object.entries(v).slice(0, 60).map(([k, x]) => [k, bounded(x, str, list, depth - 1)]));
}

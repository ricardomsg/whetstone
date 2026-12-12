// What a coach session may open and search. A session is a real agent with file tools, started in the coach's folder;
// every call it makes is checked here first. Paths are absolute and already followed through links by the caller.
// Deterministic; tested in tests/agent.test.ts. What it may write is in notes.ts (refuseNote).
import { isReadable, safeSourcePath } from './chat';

export interface Roots {
	coach: string; // the coach's own folder, where the session starts
	journal: string | null; // the journal folder, when there is one
	words: string | null; // the day's collected texts, when there are any
	app: string; // the app's own folder: documentation and code
}

const under = (p: string, dir: string | null) => !!dir && (p === dir || p.startsWith(`${dir}/`));
const within = (p: string, dir: string) => p.slice(dir.length + 1);
// A review, or a copy of one that a sync or an editor left beside it: any file in the coach's folder that starts with a
// date, other than the record of the answers. It holds what an exercise still open is judged on.
const isReview = (inCoach: string) => /^\d{4}-\d{2}-\d{2}/.test(inCoach) && !/^\d{4}-\d{2}-\d{2} exercises\.md$/.test(inCoach);
// Folders a sync tool or a note app keeps for itself: settings and old versions of files, reviews among them.
const hidden = (inside: string) => /(^|\/)\.[^/]/.test(inside);
const OUTSIDE = "That is outside what you may read: your folder, the journal folder, the collected texts, and the app's documentation and code.";
const OF_APP = 'Of the app you may read README.md and what is under docs/, rubrics/, src/ and cli/.';
const HIDDEN = 'A folder whose name starts with a dot holds settings and old versions, not their writing: it stays closed.';

/**
 * Why a file may not be read, or null when it may. A review in the coach's folder is the one file there it does not
 * open itself: the file holds what an exercise still open is judged on, and the look tool leaves that out.
 */
export function refuseRead(path: string, r: Roots): string | null {
	if (under(path, r.coach)) return hidden(within(path, r.coach)) ? HIDDEN : isReview(within(path, r.coach)) ? 'Read a review with the look tool ("review" and its date): it leaves out what an exercise still open holds back.' : null;
	if (under(path, r.journal)) return hidden(within(path, r.journal!)) ? HIDDEN : null;
	if (under(path, r.words)) return null;
	if (under(path, r.app) && path !== r.app) {
		const p = within(path, r.app);
		return safeSourcePath(p) && isReadable(p) ? null : OF_APP;
	}
	return OUTSIDE;
}

/**
 * Why a folder or file may not be searched, or null when it may. Listing names (Glob) is allowed wherever a file could
 * be read. Searching contents (Grep) is not allowed over the reviews: neither in the coach's folder itself nor in a
 * folder that holds it.
 */
export function refuseSearch(tool: 'Grep' | 'Glob', path: string, r: Roots): string | null {
	if (under(path, r.coach)) return hidden(within(path, r.coach)) ? HIDDEN : tool === 'Grep' && (path === r.coach || isReview(within(path, r.coach))) ? 'Search Notes/ in your folder, not the folder itself: the reviews are read with the look tool.' : null;
	if (under(path, r.journal)) {
		if (hidden(within(path, r.journal!))) return HIDDEN;
		return tool === 'Grep' && under(r.coach, path) ? "Search one of the journal's own folders, or Notes/ in yours: a search from here would run over the reviews." : null;
	}
	if (under(path, r.words)) return null;
	if (under(path, r.app) && path !== r.app) return safeSourcePath(within(path, r.app)) ? null : OF_APP;
	return path === r.app ? OF_APP : OUTSIDE;
}

/** A pattern for listing files: relative to the folder given, never a way out of it. */
export const safePattern = (pattern: unknown) => typeof pattern === 'string' && !!pattern && !/^[/~]|\.\.|[{,]\s*[/~]/.test(pattern);

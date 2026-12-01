// The owner's own words for one day, as collected on their machines by cli/coach/collect.mjs. Read-only.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from '../env';

export interface OwnText {
	source: string;
	text: string;
	c?: string; // the conversation a message belongs to
	gap?: boolean; // a message between this one and the one before it was left out
}

export interface OwnWords {
	files: number;
	unreadable: number;
	items: OwnText[];
	dropped: number;
	truncated: boolean;
}

// About 20k tokens. Journal and voice first, so a busy day of messages never crowds them out.
const MAX_CHARS = 80_000;
const ORDER = ['journal', 'voice', 'posts', 'message', 'late'];

export const wordsAvailable = () => !!env.ownWordsDir && existsSync(env.ownWordsDir);

export function ownWords(day: string): OwnWords {
	const all: OwnWords['items'] = [];
	let dropped = 0;
	let files = 0;
	let unreadable = 0;
	const seen = new Set<string>();
	for (const f of readdirSync(env.ownWordsDir, { withFileTypes: true })) {
		// the collector's own names only, so a sync conflict copy or a half-written file is not read as another machine
		if (!f.isFile() || !/^\d{4}-\d{2}-\d{2}\.[\w-]+\.json$/.test(f.name) || !f.name.startsWith(`${day}.`)) continue;
		let d: any;
		try {
			d = JSON.parse(readFileSync(join(env.ownWordsDir, f.name), 'utf8'));
		} catch {
			d = null;
		}
		if (!d || !Array.isArray(d.items)) {
			unreadable++;
			continue;
		}
		if (d.day !== day) continue;
		files++;
		for (const it of d.items) {
			if (!it || !ORDER.includes(it.source) || typeof it.text !== 'string') continue;
			const c = typeof it.c === 'string' && /^[0-9a-f]{12}$/.test(it.c) ? it.c : undefined;
			const words = it.text.toLowerCase().replace(/\s+/g, ' ').trim();
			if (words && (c || !seen.has(words))) all.push({ source: it.source, text: it.text, ...(c ? { c, ...(it.gap === true ? { gap: true } : {}) } : {}) });
			if (!c) seen.add(words); // the same entry synced to two machines is one entry
		}
		dropped += Object.values((d.dropped ?? {}) as Record<string, number>).reduce((a, b) => a + (Number(b) || 0), 0);
	}
	all.sort((a, b) => ORDER.indexOf(a.source) - ORDER.indexOf(b.source));
	const items: OwnWords['items'] = [];
	let left = MAX_CHARS;
	const sendable = withCompany(all);
	for (const it of sendable) {
		if (left <= 0) break;
		items.push({ ...it, text: it.text.slice(0, left) });
		left -= it.text.length;
	}
	return { files, unreadable, items, dropped, truncated: left < 0 || items.length < sendable.length };
}

const isMessage = (i: OwnText) => i.source === 'message' || i.source === 'late';
const inOrder = (items: OwnText[]) => items.filter(isMessage).sort((a, b) => Number(b.source === 'late') - Number(a.source === 'late'));

function groups(items: OwnText[]): Map<string, OwnText[]> {
	const g = new Map<string, OwnText[]>();
	for (const m of inOrder(items)) if (m.c) g.set(m.c, [...(g.get(m.c) ?? []), m]);
	return g;
}

/** A message that nothing follows shows nothing about whether it was understood, so it is not sent; nor is a conversation another machine or log also holds. */
function withCompany(all: OwnText[]): OwnText[] {
	const g = groups(all);
	const flat = (c: string) => g.get(c)!.map((m) => m.text.toLowerCase().replace(/\s+/g, ' ').trim());
	const ids = [...g.keys()].filter((c) => g.get(c)!.length > 1).sort((a, b) => g.get(b)!.length - g.get(a)!.length);
	const kept: string[] = [];
	for (const c of ids) if (!kept.some((k) => { const has = flat(k); return flat(c).every((t) => has.includes(t)); })) kept.push(c);
	return all.filter((i) => !isMessage(i) || (i.c && kept.includes(i.c)));
}

/** Stands where a message was left out. */
export const GAP = '(a message of theirs is not shown)';

/** What is judged as writing, what as speech, and what only by whether it was understood. */
export function byKind(items: OwnText[]) {
	const of = (...s: string[]) => items.filter((i) => s.includes(i.source));
	return {
		writing: of('journal', 'posts').map(({ source, text }) => ({ source, text })),
		spoken: of('voice').map((i) => i.text),
		conversations: [...groups(items).values()].filter((g) => g.length > 1).map((g) => g.flatMap((m, i) => (m.gap && i ? [GAP, m.text] : [m.text])))
	};
}

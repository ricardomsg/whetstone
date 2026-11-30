// The owner's own words for one day, as collected on their machines by cli/coach/collect.mjs. Read-only.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from '../env';

export interface OwnWords {
	files: number;
	unreadable: number;
	items: { source: string; text: string }[];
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
			const key = it.text.toLowerCase().replace(/\s+/g, ' ').trim();
			if (key && !seen.has(key)) all.push({ source: it.source, text: it.text });
			seen.add(key); // the same entry synced to two machines is one entry
		}
		dropped += Object.values((d.dropped ?? {}) as Record<string, number>).reduce((a, b) => a + (Number(b) || 0), 0);
	}
	all.sort((a, b) => ORDER.indexOf(a.source) - ORDER.indexOf(b.source));
	const items: OwnWords['items'] = [];
	let left = MAX_CHARS;
	for (const it of all) {
		if (left <= 0) break;
		items.push({ source: it.source, text: it.text.slice(0, left) });
		left -= it.text.length;
	}
	return { files, unreadable, items, dropped, truncated: left < 0 || items.length < all.length };
}

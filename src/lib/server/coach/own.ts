// The learner's own words: cards the nightly review makes from their writing, and what became of the words since. The
// item table keeps a card's word, meaning and neutral example. The line of theirs it came from stays in the journal folder.
import { and, eq } from 'drizzle-orm';
import { db, schema, sqlite } from '../db';
import { newId, startOfDay } from '$lib/core/ids';
import { addDays } from '$lib/core/coach';
import { guessLang } from '$lib/core/journal';
import { initialItemRating } from '$lib/core/glicko2';
import { inTurn, wordsUsed, type Finding, type OwnKind, type OwnLine } from '$lib/core/own';
import { bandOf, ensureCard, getItem, markSticky, unseenItems, zipfOf, type ItemRow } from '../services';
import { journalAvailable, readLines, writeLines } from '../journal/store';
import { getSettings } from '../settings';
import { localDate } from '../dates';
import { env } from '../env';
import type { Lang } from '../db/schema';

export const ownKind = (it: ItemRow): OwnKind | null => (it.prompt.own === 'word' || it.prompt.own === 'grammar' ? it.prompt.own : null);

/** The line of theirs that goes with a card, or null when it has none or the journal folder is away. */
export function lineOf(it: ItemRow): OwnLine | null {
	if (!journalAvailable()) return null;
	const l = readLines()[it.id];
	return l && typeof l.yours === 'string' && typeof l.gapped === 'string' ? { yours: l.yours, gapped: l.gapped } : null;
}

/** Everything that answers a card: the word asked for and the others it takes. */
export const answersOf = (i: { target: string | null; prompt: Record<string, any> }): string[] => [...new Set([i.target ?? '', ...((i.prompt.accept as string[]) ?? [])])].filter(Boolean);

/** Own cards not practised yet, newest first: yesterday's sentence is the one still in mind. */
export const ownWaiting = (lang: Lang): ItemRow[] =>
	unseenItems('A1', lang)
		.filter((i) => ownKind(i))
		.sort((a, b) => b.createdAt - a.createdAt);

/**
 * Keep a day's findings as cards. A word that waits already gets the newer line. One already in review that their writing
 * was missing again, on another day than the one its line is from, comes due now whatever its schedule said: the miss
 * that counts is the one in real use. That last part is done by settle(), once the review is written, so that a review
 * that has to be submitted again changes nothing twice.
 */
export function keepFindings(found: Finding[], day: string): { cards: { id: string; lang: Lang }[]; back: number; settle: () => void } {
	const cards: { id: string; lang: Lang; prompt: boolean }[] = [];
	const lines = readLines();
	const fresh: (typeof schema.item.$inferInsert)[] = [];
	const back: { id: string; line: OwnLine }[] = [];
	for (const f of found) {
		const { lang, target } = f.item;
		const same = sqlite
			.prepare("SELECT i.id, i.parallel_set s, json_extract(i.prompt, '$.own') own, EXISTS (SELECT 1 FROM card c WHERE c.item_id = i.id AND c.direction = 'productive') carded FROM item i WHERE i.exercise = 'A1' AND i.lang = ? AND lower(i.target) = ? AND i.active = 1")
			.all(lang, target!.toLowerCase()) as { id: string; s: number; own: string | null; carded: number }[];
		if (same.some((i) => i.s > 0)) continue; // a benchmark word is never practised
		// A word in review is that word, wherever it came from. One small word is many faults ("by" after one verb and after
		// another), so a grammar card is only itself: the same line of theirs, or the same line put right.
		const known =
			f.kind === 'word'
				? (same.find((i) => i.carded && i.own !== 'grammar') ?? same.find((i) => i.own === 'word'))
				: same.find((i) => i.own === 'grammar' && f.line && (lines[i.id]?.yours === f.line.yours || lines[i.id]?.gapped === f.line.gapped));
		if (known?.carded) {
			if (f.line && lines[known.id]?.day !== day) back.push({ id: known.id, line: f.line });
			continue;
		}
		const id = known?.id ?? newId('own');
		if (f.line) lines[id] = { ...f.line, day };
		cards.push({ id, lang, prompt: f.prompt });
		if (known) continue;
		const zipf = zipfOf(target!, lang);
		const band = bandOf(zipf);
		fresh.push({ id, exercise: 'A1', lang, target, prompt: f.item.prompt, pos: f.item.pos ?? null, zipf, band, concreteness: null, rating: initialItemRating({ band, pos: f.item.pos, concreteness: undefined }), rd: 250, vol: 0.06, source: 'coach', parallelSet: 0, active: true });
	}
	if (found.length) writeLines(lines); // first: a line without its card harms nothing, a card without its line asks for a word out of nowhere
	db.transaction((tx) => fresh.forEach((row) => tx.insert(schema.item).values(row).run()));
	const settle = () => {
		if (!back.length) return;
		const now = readLines();
		for (const { id, line } of back) {
			now[id] = { ...line, day };
			const c = db.select().from(schema.card).where(and(eq(schema.card.itemId, id), eq(schema.card.direction, 'productive'))).get();
			if (c) db.update(schema.card).set({ due: Math.min(c.due, Date.now()) }).where(eq(schema.card.id, c.id)).run();
			ensureCard(id, ['own']); // first among the due, and no longer held back
			markSticky(id);
		}
		writeLines(now);
	};
	// from writing and speech first, the two languages in turn, then the few from prompts
	const of = (lang: Lang) => cards.filter((c) => !c.prompt && c.lang === lang);
	return { cards: [...inTurn(of('en'), of('pt-PT')), ...cards.filter((c) => c.prompt)], back: back.length, settle };
}

/**
 * An own card once it has been practised: it goes into spaced review whatever the result, from the next day on, and a
 * word joins the vocabulary, where "Use it" and their own writing can graduate it. A word they captured themselves keeps
 * its entry. A grammar card has no life outside its line.
 */
export function adoptOwn(it: ItemRow) {
	const kind = ownKind(it);
	if (!kind) return;
	const known = db.select().from(schema.card).where(and(eq(schema.card.itemId, it.id), eq(schema.card.direction, 'productive'))).get();
	if (known) return known;
	let vocabId: string | undefined;
	if (kind === 'word') {
		const enrichment = { lemma: it.target, pos: it.pos ?? '', definition: it.prompt.definition, examples: [], gapped: it.prompt.example ?? '' };
		const same = db.select().from(schema.vocabEntry).where(eq(schema.vocabEntry.lang, it.lang)).all().find((v) => v.stage !== 'discarded' && v.word.toLowerCase() === it.target!.toLowerCase());
		vocabId = same?.id ?? newId('v');
		if (!same) db.insert(schema.vocabEntry).values({ id: vocabId, word: it.target!, lang: it.lang, stage: 'learning', useDays: [], itemId: it.id, enrichment }).run();
		else if (!same.itemId) db.update(schema.vocabEntry).set({ itemId: it.id, stage: 'learning', enrichment: same.enrichment ?? enrichment }).where(eq(schema.vocabEntry.id, same.id)).run();
	}
	const card = ensureCard(it.id, ['own'], vocabId);
	// asked again minutes after it was answered, a word is only echoed
	const due = startOfDay(addDays(localDate(), 1), env.timezone);
	db.update(schema.card).set({ due, fsrs: { ...(card.fsrs as any), due } }).where(eq(schema.card.id, card.id)).run();
	return { ...card, due };
}

export interface Banked {
	id: string;
	word: string;
	lang: Lang;
	stage: string;
	uses: number;
	missed: number;
	due: boolean;
	usedThatDay: boolean;
}

/** The words being learnt, and which of them stand in a day's own texts. A word counts only in a text of its language: many are spelt alike in both. */
export function wordBank(texts: string[], until: number): Banked[] {
	const rows = sqlite
		.prepare(
			`SELECT v.id, v.word, v.lang, v.stage, v.productive_uses uses, coalesce(c.due, 0) due,
			   (SELECT count(*) FROM review_log r WHERE r.card_id = c.id AND r.grade_final = 1) missed
			 FROM vocab_entry v LEFT JOIN card c ON c.item_id = v.item_id WHERE v.stage IN ('learning', 'active') ORDER BY v.created_at DESC`
		)
		.all() as (Omit<Banked, 'due' | 'usedThatDay'> & { due: number })[];
	const used = new Set((['en', 'pt-PT'] as const).flatMap((l) => wordsUsed(rows.filter((r) => r.lang === l), texts.filter((t) => guessLang(t) === l))).map((r) => r.id));
	return rows.map((r) => ({ ...r, due: r.due > 0 && r.due <= until, usedThatDay: used.has(r.id) }));
}

/** The words they used by themselves that day, and rightly, that were not counted for it yet. */
export function newUses(bank: Banked[], misused: string[], day: string): string[] {
	const wrong = new Set(misused.map((w) => w.trim().toLowerCase()));
	return bank.filter((b) => b.usedThatDay && !wrong.has(b.word.toLowerCase()) && !db.select().from(schema.vocabEntry).where(eq(schema.vocabEntry.id, b.id)).get()?.useDays.includes(day)).map((b) => b.id);
}

/** Count them, once a day each. Enough of them on enough days makes a word active. */
export function countUses(ids: string[], day: string) {
	const s = getSettings();
	for (const id of ids) {
		const v = db.select().from(schema.vocabEntry).where(eq(schema.vocabEntry.id, id)).get();
		if (!v || v.useDays.includes(day)) continue;
		const uses = v.productiveUses + 1;
		const useDays = [...v.useDays, day];
		const active = v.stage === 'active' || (uses >= s.graduateUses && useDays.length >= s.graduateDays);
		db.update(schema.vocabEntry)
			.set({ productiveUses: uses, useDays, stage: active ? 'active' : v.stage, activatedAt: active ? (v.activatedAt ?? Date.now()) : null })
			.where(eq(schema.vocabEntry.id, id))
			.run();
	}
}

/** The own cards with these ids, for a check on what a text gives away. */
export const ownItems = (ids: string[]) => ids.map(getItem).filter((i): i is ItemRow => !!i && !!ownKind(i));

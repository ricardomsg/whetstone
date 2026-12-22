import { z } from 'zod';
import { error } from '@sveltejs/kit';
import { matchAnswer, sentenceUsesWord, stripAccents } from '$lib/core/text';
import { scoreA1 } from '$lib/core/scoring';
import { check } from '../judge/run';
import { getSettings } from '../settings';
import { zipfOf, chooseItem, recentItems, getItem, startAttempt, getAttempt, patchAttempt, finishAttempt, rate, ensureCard, markSticky, countWhere, type ItemRow } from '../services';
import type { Lang } from '../db/schema';
import { adoptOwn, lineOf, ownWaiting } from '../coach/own';

// A1 — Definition → Word. The answer never reaches the browser before the reveal,
// and hints unlock only after the effort window (P2).

export function publicItem(it: ItemRow) {
	return { id: it.id, definition: it.prompt.definition as string, example: (it.prompt.example as string) || '', pos: it.pos, lang: it.lang, source: it.source, line: lineOf(it) };
}

export function hintText(it: ItemRow, level: number): string {
	const h = (it.prompt.hints ?? {}) as Record<string, any>;
	const pt = it.lang === 'pt-PT';
	const target = it.target ?? '';
	switch (level) {
		case 1: {
			if (!h.syllables) return pt ? `${target.length} letras` : `${target.length} letters`;
			const n = h.syllables;
			const s = h.stress;
			return pt
				? `${n} sílaba${n === 1 ? '' : 's'}${s ? `, acento na ${s}.ª` : ''}`
				: `${n} syllable${n === 1 ? '' : 's'}${s ? `, stress on syllable ${s}` : ''}`;
		}
		case 2:
			return h.firstSound || (pt ? `Começa por "${target.slice(0, 1)}"` : `Starts with "${target.slice(0, 1)}"`);
		case 3:
			return h.similar || (pt ? `Tem ${target.length} letras` : `${target.length} letters long`);
		case 4:
			return h.lastSound || (pt ? `Acaba em "-${target.slice(-2)}"` : `Ends in "-${target.slice(-2)}"`);
		default:
			return target;
	}
}

/** Shared by Definition → word and Review: is an answer the code could not match the same word, an equal, or not it? */
export const wordCheckPrompt = (lang: Lang) => `You check one answer in an exercise where the learner reads a definition (and a sentence with a gap) and must produce the word. The answer did not match the target letter for letter. Decide:
- "spelling": the learner has the word and only misspelt it. Read what they typed aloud: it must sound like the target, or be an obvious slip of the keys. A guess at the sound with a wrong vowel or ending, a different word, or an invented one that merely starts like the target shows they do not have it yet: that is "wrong" or "close".
- "form": the target in another form (inflected, plural, or from the same root with the same meaning).
- "equal": a different word that fits this definition, and the gap when there is one, as well as the target. Put it into the sentence and read it as a native reader would. Accept a word a careful writer could really have used; do not refuse it for lacking a nuance the definition does not state.
- "close": related, but a reader would notice it is broader, weaker or off in sense.
- "wrong": it does not fit.
"reason" is one short sentence to the learner that says what their word means that the definition does not ask for, or the reverse. State only what is true of these words, and never write the target or a word from its root. ${lang === 'pt-PT' ? 'The words are European Portuguese; write the reason in European Portuguese.' : 'The words are English.'}
Reply as {"verdict": "spelling" | "form" | "equal" | "close" | "wrong", "reason": ""}.`;

const letters = (s: string) => stripAccents(s.toLowerCase()).replace(/[^a-z]/g, '');
/** A reason that names the answer, inside another word or spelt out, would give it away. */
export const safeReason = (reason: string, it: ItemRow) =>
	[it.target ?? '', ...((it.prompt.accept as string[]) ?? [])].some((w) => w && (sentenceUsesWord(reason, w) || (letters(w).length >= 4 && letters(reason).includes(letters(w))))) ? '' : reason;

export const HINT_LABELS = ['Syllables and stress', 'First sound', 'Sounds like', 'Last sound', 'Reveal'];

export function start(lang: Lang, ctx: { dailySessionId?: string | null; benchmarkRunId?: string | null; parallelSet?: number; itemId?: string } = {}) {
	// a word their own writing was missing comes before any other card, in a free round too
	const it = ctx.itemId ? getItem(ctx.itemId) : (!ctx.parallelSet && !ctx.benchmarkRunId && ownWaiting(lang)[0]) || chooseItem('A1', lang, 'WR', { parallelSet: ctx.parallelSet, preferSources: ['tot_log', 'inbox'] });
	if (!it) error(404, `No A1 items for ${lang}. Run the seed.`);
	const a = startAttempt({ exercise: 'A1', lang, itemId: it.id, dailySessionId: ctx.dailySessionId, benchmarkRunId: ctx.benchmarkRunId, input: { answers: [], states: [] } });
	return { attemptId: a.id, item: publicItem(it), effortWindowMs: getSettings().effortWindowSec * 1000, startedAt: a.startedAt };
}

/**
 * Cross-language play: the definition is read in `defLang` and the word is
 * answered in `lang`. Every practice card has a matching card in the other language (prompt.pair);
 * the shown card's id is the concept, so a second answer language reuses the same definition.
 */
export function startCross(defLang: Lang, lang: Lang, ctx: { dailySessionId?: string | null; conceptId?: string } = {}) {
	const answerOf = (c: ItemRow) => (lang === defLang ? c : getItem(c.prompt.pair as string));
	// The shown definition and example must not contain the matching word (cognates such as "volume"),
	// whichever language is answered, so both steps of a two-language round keep the same card.
	const fair = (c: ItemRow) => {
		const a = c.prompt.pair ? getItem(c.prompt.pair as string) : undefined;
		if (!a) return false;
		const text = `${c.prompt.definition ?? ''} ${c.prompt.example ?? ''}`;
		return ![a.target ?? '', ...((a.prompt.accept as string[]) ?? [])].some((w) => w && sentenceUsesWord(text, w));
	};
	let shown = ctx.conceptId ? getItem(ctx.conceptId) : undefined;
	if (shown && (shown.exercise !== 'A1' || shown.lang !== defLang || !shown.prompt.pair || !fair(shown))) shown = undefined;
	if (!shown) {
		// The answer card should be fresh too: skip concepts whose answer card was played recently.
		const recent = lang === defLang ? new Set<string>() : recentItems('A1', lang, 14);
		const where = (c: ItemRow) => !!c.prompt.pair && !recent.has(c.prompt.pair as string) && fair(c);
		shown = chooseItem('A1', defLang, 'WR', { where }) ?? chooseItem('A1', defLang, 'WR', { where: (c) => !!c.prompt.pair && fair(c) });
	}
	if (!shown) error(404, `No cards with a match in both languages yet. Run the seed.`);
	const it = answerOf(shown);
	if (!it) error(404, 'This card has no match in the other language.');
	const a = startAttempt({ exercise: 'A1', lang, itemId: it.id, dailySessionId: ctx.dailySessionId, input: { answers: [], states: [], shownDef: shown.id } });
	return {
		attemptId: a.id,
		conceptId: shown.id,
		item: { ...publicItem(it), definition: shown.prompt.definition as string, example: (shown.prompt.example as string) || '', defLang },
		effortWindowMs: getSettings().effortWindowSec * 1000,
		startedAt: a.startedAt
	};
}

function load(attemptId: string) {
	const a = getAttempt(attemptId);
	if (!a || a.exercise !== 'A1') error(404, 'attempt not found');
	if (a.finishedAt) error(409, 'attempt already finished');
	const it = getItem(a.itemId!)!;
	return { a, it, input: (a.input ?? {}) as { answers: any[]; states: any[]; revealed?: boolean; solvedAt?: number; nearMiss?: boolean; synonym?: string; awaitingSentence?: boolean } };
}

export async function answer(attemptId: string, text: string) {
	const { a, it, input } = load(attemptId);
	if (input.awaitingSentence) error(409, 'write the sentence first');
	const m = matchAnswer(text, it.target!, (it.prompt.accept as string[]) ?? [], (w) => zipfOf(w, it.lang) != null);
	let verdict: 'correct' | 'near_miss' | 'synonym' | 'close' | 'wrong' | 'unchecked';
	let note = '';
	if (m === 'exact' || m === 'accent' || m === 'typo') {
		verdict = 'correct';
		if (m !== 'exact') note = `Spelling: "${it.target}".`;
	} else if (m === 'form') {
		verdict = 'near_miss';
		note = `Right word, different form: "${it.target}".`;
	} else {
		const line = lineOf(it);
		const r = await check(
			'a1-synonym',
			z.object({ verdict: z.enum(['spelling', 'form', 'equal', 'close', 'wrong']), reason: z.string() }),
			wordCheckPrompt(it.lang),
			{ definition: it.prompt.definition, example: line?.gapped ?? it.prompt.example, target: it.target, answer: text },
			{ attemptId, keepRaw: !line } // a reply about a line of theirs may quote it
		);
		// No verdict is not a wrong answer: the model is off or unreachable, so nothing is held against the learner.
		verdict = !r ? 'unchecked' : r.verdict === 'equal' ? 'synonym' : r.verdict === 'spelling' ? 'correct' : r.verdict === 'form' ? 'near_miss' : r.verdict;
		note = r ? safeReason(r.reason, it) : 'That is not the word, but whether it also fits could not be checked just now.';
		if (verdict === 'correct') note = `Spelling: "${it.target}".`;
		if (verdict === 'near_miss') note = `Right word, different form: "${it.target}".`;
		if (verdict === 'synonym') note = `Accepted as an equally good fit. The intended word was "${it.target}".`;
	}
	const answers = [...input.answers, { text, at: Date.now() - a.startedAt, verdict }];
	const solved = verdict === 'correct' || verdict === 'near_miss' || verdict === 'synonym';
	if (!solved) {
		patchAttempt(attemptId, { input: { ...input, answers } });
		return { verdict, note, done: false };
	}
	const nextInput = { ...input, answers, solvedAt: Date.now() - a.startedAt, nearMiss: verdict === 'near_miss', synonym: verdict === 'synonym' ? text : undefined };
	if (a.hintsUsed > 0) {
		patchAttempt(attemptId, { input: { ...nextInput, awaitingSentence: true } });
		return { verdict, note, done: false, needSentence: true, target: it.target };
	}
	return { verdict, note, done: true, result: finalize(attemptId, nextInput) };
}

export function markState(attemptId: string, state: 'tot' | 'dont_know') {
	const { a, input } = load(attemptId);
	patchAttempt(attemptId, { input: { ...input, states: [...input.states, { state, at: Date.now() - a.startedAt }] } });
	const remaining = Math.max(0, a.startedAt + getSettings().effortWindowSec * 1000 - Date.now());
	return { ok: true, hintsInMs: remaining };
}

export function hint(attemptId: string, giveUp = false) {
	const { a, it, input } = load(attemptId);
	if (input.awaitingSentence) error(409, 'write the sentence first');
	const windowEnd = a.startedAt + getSettings().effortWindowSec * 1000;
	if (!giveUp && Date.now() < windowEnd) error(425, `Keep trying for ${Math.ceil((windowEnd - Date.now()) / 1000)} more seconds`);
	const level = giveUp ? 5 : a.hintsUsed + 1;
	if (level >= 5) {
		patchAttempt(attemptId, { input: { ...input, revealed: true, awaitingSentence: true, revealedAt: Date.now() - a.startedAt } as any });
		return { level: 5, label: 'Reveal', text: it.target!, reveal: true, needSentence: true };
	}
	patchAttempt(attemptId, { hintsUsed: level });
	return { level, label: HINT_LABELS[level - 1], text: hintText(it, level), reveal: false };
}

export async function sentence(attemptId: string, text: string, skip = false) {
	const { it, input } = load(attemptId);
	if (!input.awaitingSentence) error(409, 'no sentence needed');
	if (skip) return { ok: true, feedback: '', result: finalize(attemptId, { ...input, awaitingSentence: false, sentenceSkipped: true } as any) };
	const word = input.synonym ?? it.target!;
	if (!sentenceUsesWord(text, word) && !sentenceUsesWord(text, it.target!)) return { ok: false, feedback: `Use "${it.target}" in the sentence.` };
	if (text.trim().split(/\s+/).length < 4) return { ok: false, feedback: 'Write a full sentence of your own (at least four words).' };
	const r = await check(
		'a1-sentence',
		z.object({ ok: z.boolean(), feedback: z.string() }),
		`A learner just retrieved a word and wrote a sentence with it. ok is false only when a careful native reader would say the word is misused: the wrong meaning, the wrong part of speech, or a construction the word does not take. Clumsy style, a missing comma or an unusual but correct sentence is ok. "feedback" is one short, specific sentence: when ok is false, what is wrong and a corrected version; when it is true, a more natural wording if there is a real one, otherwise what the sentence gets right. Never invent a fault, and check that every correction you give is itself right. Language: ${it.lang === 'pt-PT' ? 'European Portuguese' : 'English'}. Reply as {"ok": true | false, "feedback": ""}.`,
		{ word: it.target, definition: it.prompt.definition, sentence: text },
		{ attemptId }
	);
	if (r && !r.ok) return { ok: false, feedback: r.feedback };
	return { ok: true, feedback: r?.feedback ?? '', result: finalize(attemptId, { ...input, awaitingSentence: false, sentence: text } as any) };
}

function finalize(attemptId: string, input: any) {
	const a = getAttempt(attemptId)!;
	if (a.finishedAt) error(409, 'attempt already finished');
	const it = getItem(a.itemId!)!;
	const s = getSettings();
	const revealed = !!input.revealed;
	const solved = !revealed && input.solvedAt != null;
	const tot = (input.states ?? []).some((x: any) => x.state === 'tot');
	const dontKnow = (input.states ?? []).some((x: any) => x.state === 'dont_know');
	const score = scoreA1({ solved, nearMiss: !!input.nearMiss, hintsUsed: a.hintsUsed, revealed }, s.hintPenalty);
	const state = revealed ? 'revealed' : input.synonym ? 'synonym' : input.nearMiss ? 'near_miss' : 'correct';
	const metrics = {
		tot,
		dontKnow,
		selfResolvedTot: tot && solved && a.hintsUsed === 0,
		latencyMs: input.solvedAt ?? null,
		hints: a.hintsUsed,
		revealed,
		wrongAnswers: (input.answers ?? []).filter((x: any) => x.verdict === 'wrong' || x.verdict === 'close').length,
		pos: it.pos,
		band: it.band,
		concreteness: it.concreteness,
		source: it.source
	};
	finishAttempt(attemptId, { state, input, metrics, scores: { WR: score } });
	const rating = a.benchmarkRunId ? null : rate('WR', a.lang, it.id, score / 100, attemptId);
	let card = a.benchmarkRunId ? null : (adoptOwn(it) ?? null);
	if (!a.benchmarkRunId && (tot || a.hintsUsed > 0 || revealed)) {
		card = ensureCard(it.id, [tot ? 'tot_item' : 'a1_hinted']);
		const priorTots = countWhere('attempt', "item_id = ? AND json_extract(metrics, '$.tot') = 1", it.id);
		if (priorTots >= 2) markSticky(it.id);
	}
	return { score, state, metrics, target: it.target, definition: it.prompt.definition, rating, addedToDeck: !!card };
}

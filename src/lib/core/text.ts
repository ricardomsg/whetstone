// Word matching used by the retrieval drills. Deterministic, language-aware where it matters.

export function stripAccents(s: string): string {
	return s.normalize('NFD').replace(/\p{M}+/gu, '');
}

export function normWord(s: string): string {
	return s
		.toLowerCase()
		.normalize('NFC')
		.trim()
		.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
		.replace(/\s+/g, ' ');
}

export function tokens(s: string): string[] {
	return (s.toLowerCase().normalize('NFC').match(/[\p{L}][\p{L}'’-]*/gu) ?? []).map((t) => t.replace(/[’']$/, ''));
}

export function editDistance(a: string, b: string): number {
	if (a === b) return 0;
	const m = a.length,
		n = b.length;
	let prev = Array.from({ length: n + 1 }, (_, j) => j);
	for (let i = 1; i <= m; i++) {
		const cur = [i];
		for (let j = 1; j <= n; j++) {
			cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		}
		prev = cur;
	}
	return prev[n];
}

function commonPrefix(a: string, b: string): number {
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	return i;
}

export type MatchKind = 'exact' | 'accent' | 'typo' | 'form' | 'none';

/**
 * Compare an answer with the target (and accepted forms).
 * exact  — same word;
 * accent — same letters, accents differ (counted correct, spelling flagged);
 * typo   — one edit away on a word of 6+ letters, unless what was typed is a word of its own ("contract" for "contrast");
 * form   — the same word inflected ("supervised" for "supervise"): a near miss;
 * none   — anything else: a synonym, a rough spelling or a wrong word. That is the judge's call, never a guess here.
 */
export function matchAnswer(answer: string, target: string, accept: string[] = [], isWord: (w: string) => boolean = () => false): MatchKind {
	const a = normWord(answer);
	if (!a) return 'none';
	const forms = [target, ...accept].map(normWord);
	if (forms.includes(a)) return 'exact';
	const a0 = stripAccents(a);
	if (forms.some((f) => stripAccents(f) === a0)) return 'accent';
	if (forms.some((f) => isForm(stripAccents(f), a0))) return 'form';
	if (!isWord(a) && forms.some((f) => f.length >= 6 && editDistance(stripAccents(f), a0) === 1)) return 'typo';
	return 'none';
}

// Endings that make another form of one word. Sharing a beginning is not enough ("rickter" is not a form of "rickshaw"),
// and neither is any ending ("belly" is not a form of "bell"): what is not listed here goes to the judge.
const EN_SWAP = [new Set(['e', 'ing', 'es', 'ed']), new Set(['y', 'ies', 'ied', 'ying'])];
// A Portuguese verb's endings by the vowel of its infinitive, so "sentou" (sentar) is not taken for "sentir".
const PT_VERB: Record<string, RegExp> = {
	ar: /^(?:[aeo]|as|am|ei|ou|amos|aram|aste|ando|ad[ao]s?|ava[ms]?|avamos|aria[ms]?)$/,
	er: /^(?:[aeo]|es|em|eu|emos|eram|este|endo|id[ao]s?|ia[ms]?|iamos|eria[ms]?)$/,
	ir: /^(?:[aeo]|es|em|iu|imos|iram|iste|indo|id[ao]s?|ia[ms]?|iamos|iria[ms]?)$/
};

function isForm(target: string, answer: string): boolean {
	const cp = commonPrefix(target, answer);
	const [t, a] = [target.slice(cp), answer.slice(cp)];
	const added = t === '' ? a : a === '' ? t : null;
	const base = t === '' ? target : answer;
	if (added && base.length >= 4 && (/^e?s$/.test(added) || (base.length >= 5 && /^(?:d|ed|ing)$/.test(added)))) return true;
	for (const cut of [cp, cp - 1, cp - 2]) {
		const [x, y] = [target.slice(cut), answer.slice(cut)];
		if (cut >= 4 && cut >= cp - 1 && EN_SWAP.some((s) => s.has(x) && s.has(y))) return true;
		if (cut >= 3 && (PT_VERB[x]?.test(y) || PT_VERB[y]?.test(x))) return true;
	}
	return false;
}

/** Does the sentence use the word, allowing inflection (walk → walked, andar → andámos)? */
export function sentenceUsesWord(sentence: string, word: string): boolean {
	const w = stripAccents(normWord(word));
	if (!w) return false;
	const parts = w.split(' ');
	const toks = tokens(sentence).map(stripAccents);
	if (parts.length > 1) return stripAccents(sentence.toLowerCase()).includes(w);
	const stem = w.length <= 4 ? w : w.slice(0, Math.max(4, w.length - 3));
	return toks.some((t) => t === w || (t.startsWith(stem) && t.length - w.length <= 5 && t.length >= stem.length));
}

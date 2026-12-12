import { describe, it, expect } from 'vitest';
import { matchAnswer, sentenceUsesWord } from '../src/lib/core/text';
import { scoreA1, rubricToScore, scoreFluency, scoreA4 } from '../src/lib/core/scoring';
import { gradeFromOutcome, newCardState, review, Rating } from '../src/lib/core/srs';
import { update, expected, pickForTarget } from '../src/lib/core/glicko2';
import { fluencyMetrics } from '../src/lib/core/fluency';

describe('matchAnswer', () => {
	it('grades an answer as exact, accent, typo or none', () => {
		expect(matchAnswer('  Ephemeral ', 'ephemeral')).toBe('exact'); // case and spacing
		expect(matchAnswer('grey', 'gray', ['grey'])).toBe('exact'); // a listed form
		expect(matchAnswer('ecra', 'ecrã')).toBe('accent');
		expect(matchAnswer('ephemerl', 'ephemeral')).toBe('typo'); // one typo on a long word
		expect(matchAnswer('cap', 'cat')).toBe('none'); // short words need exact
		expect(matchAnswer('transient', 'ephemeral')).toBe('none');
		expect(matchAnswer('ephemerality', 'ephemeral')).toBe('none'); // a derived word is the judge's call
	});
	it('does not take another word for a typo or a form', () => {
		// an invented word that starts alike is not the word
		for (const [a, t] of [['lanthorp', 'lantern'], ['gouasque', 'gouache'], ['orchestra', 'orchard']]) expect(matchAnswer(a, t), a).toBe('none');
		// a word of its own is never a typo
		expect(matchAnswer('contract', 'contrast')).toBe('typo');
		expect(matchAnswer('contract', 'contrast', [], () => true)).toBe('none');
		// an ending that makes another word is not a form
		for (const [a, t] of [['portal', 'port'], ['belly', 'bell'], ['important', 'import'], ['university', 'universe'], ['conta', 'conto'], ['authority', 'author'], ['priority', 'prior'], ['evening', 'even'], ['scared', 'scar'], ['sentou', 'sentir'], ['falou', 'falir'], ['pariu', 'parar']]) expect(matchAnswer(a, t), a).toBe('none');
	});
	it('takes inflections of the word as a form', () => {
		for (const [a, t] of [['supervised', 'supervise'], ['supervising', 'supervise'], ['carries', 'carry'], ['adiaram', 'adiar'], ['andámos', 'andar'], ['cancelo', 'cancelar'], ['cancelei', 'cancelar'], ['partiu', 'partir'], ['walked', 'walk']]) expect([a, matchAnswer(a, t)]).toEqual([a, a === 'walked' ? 'none' : 'form']);
	});
});

it('sentenceUsesWord finds the word and its inflections in both languages, and not its absence', () => {
	expect(sentenceUsesWord('We mitigated the risk early.', 'mitigate')).toBe(true);
	expect(sentenceUsesWord('Ontem andámos muito.', 'andar')).toBe(true);
	expect(sentenceUsesWord('We reduced the risk.', 'mitigate')).toBe(false);
});

describe('scores', () => {
	it('A1: 100 unaided, minus 15 a hint and 10 for a near miss, 0 after a reveal', () => {
		const a1 = (o: object) => scoreA1({ solved: true, nearMiss: false, hintsUsed: 0, revealed: false, ...o });
		expect(a1({})).toBe(100);
		expect(a1({ hintsUsed: 2 })).toBe(70);
		expect(a1({ nearMiss: true })).toBe(90);
		expect(a1({ nearMiss: true, hintsUsed: 4 })).toBe(30);
		expect(a1({ solved: false, hintsUsed: 4, revealed: true })).toBe(0);
	});
	it('a rubric is a weighted mean of 1 to 5 mapped to 0 to 100, and A4 takes 5 off per duplicate or unchanged word', () => {
		const w = { validity: 0.25, breadth: 0.2, pick_precision: 0.35, justification: 0.2 };
		expect(rubricToScore({ validity: 5, breadth: 5, pick_precision: 5, justification: 5 }, w)).toBe(100);
		expect(rubricToScore({ validity: 1, breadth: 1, pick_precision: 1, justification: 1 }, w)).toBe(0);
		expect(rubricToScore({ validity: 4, breadth: 2, pick_precision: 2, justification: 1 }, w)).toBe(33);
		expect(scoreA4(60, { duplicates: 1, sameAsFlat: 1 })).toBe(50);
	});
	it('A2: a fixed reference before three sprints, then the baseline mean is 50 and one deviation is 20', () => {
		expect(scoreFluency(20, [15])).toBe(80);
		expect(scoreFluency(20, [15, 25])).toBe(80); // two sprints are not yet a baseline
		expect(scoreFluency(20, [18, 20, 22])).toBe(50);
		expect(scoreFluency(22, [18, 20, 22])).toBe(70);
	});
});

describe('FSRS', () => {
	it('maps an outcome to a grade', () => {
		const grade = (o: object) => gradeFromOutcome({ correct: true, hints: 0, latencyMs: 3000, revealed: false, ...o });
		expect(grade({})).toBe(Rating.Easy); // fast and unaided
		expect(grade({ latencyMs: 8000 })).toBe(Rating.Good);
		expect(grade({ latencyMs: 20000 })).toBe(Rating.Hard); // slow
		expect(grade({ hints: 1 })).toBe(Rating.Hard);
		expect(grade({ hints: 3 })).toBe(Rating.Again);
		expect(grade({ correct: false, revealed: true })).toBe(Rating.Again);
	});
	it('schedules a new card into the future, Easy later than Again', () => {
		const now = Date.UTC(2026, 8, 24);
		const s = newCardState(now);
		const r = review(s, Rating.Good, now);
		expect(r.card.due).toBeGreaterThan(now);
		expect(r.card.reps).toBe(1);
		expect(review(s, Rating.Easy, now).card.due).toBeGreaterThan(review(s, Rating.Again, now).card.due);
	});
});

describe('Glicko-2', () => {
	it('a win raises the rating and narrows its deviation, a loss lowers it', () => {
		// One game from Glickman's example: player 1500/200/0.06 beats a 1400/30 opponent.
		const r = update({ rating: 1500, rd: 200, vol: 0.06 }, { rating: 1400, rd: 30, vol: 0.06 }, 1);
		expect(r.rating).toBeGreaterThan(1500);
		expect(r.rd).toBeLessThan(200);
		expect(update({ rating: 1500, rd: 100, vol: 0.06 }, { rating: 1500, rd: 100, vol: 0.06 }, 0).rating).toBeLessThan(1500);
	});
	it('expects 0.5 between equals, and picks the item nearest 75% expected success', () => {
		expect(expected({ rating: 1500, rd: 50, vol: 0.06 }, { rating: 1500, rd: 0.0001, vol: 0.06 })).toBeCloseTo(0.5);
		const me = { rating: 1500, rd: 50, vol: 0.06 };
		const items = [1100, 1300, 1310, 1500, 1700].map((r) => ({ rating: r, rd: 50, vol: 0.06 }));
		expect(pickForTarget(me, items, 0.75, 1)!.rating).toBe(1310);
	});
});

describe('fluency metrics', () => {
	it('counts repetitions, intrusions, clusters and switches (semantic)', () => {
		const sem = {
			dog: { valid: true, subcategory: 'pets' },
			cat: { valid: true, subcategory: 'pets' },
			lion: { valid: true, subcategory: 'wild' },
			tiger: { valid: true, subcategory: 'wild' },
			leopard: { valid: true, subcategory: 'wild' },
			chair: { valid: false }
		};
		const m = fluencyMetrics({ words: ['dog', 'cat', 'dog', 'lion', 'tiger', 'leopard', 'chair'], kind: 'semantic', semantic: sem });
		expect(m.valid).toBe(5);
		expect(m.repetitions).toBe(1);
		expect(m.intrusions).toBe(1);
		expect(m.clusters).toBe(2);
		expect(m.switches).toBe(1);
		expect(m.meanClusterSize).toBe(1.5);
	});
	it('letter fluency checks the letter and the lexicon', () => {
		const lex = new Set(['pan', 'pat', 'plan', 'zebra']);
		const m = fluencyMetrics({ words: ['pan', 'pat', 'plan', 'zebra', 'pxq'], kind: 'letter', letter: 'p', isWord: (w) => lex.has(w) });
		expect(m.valid).toBe(3);
		expect(m.intrusions).toBe(2);
		expect(m.switches).toBe(1);
	});
});

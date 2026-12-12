import { beforeEach, describe, expect, it, vi } from 'vitest';

const complete = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/server/llm/provider', async (orig) => ({ ...(await orig<object>()), complete }));

import { db, schema } from '../src/lib/server/db';
import { dueCards, dueCount, ensureCard, applyReview } from '../src/lib/server/services';
import { nextReview, reviewAnswer, reviewHint } from '../src/lib/server/exercises/vocab';
import * as A1 from '../src/lib/server/exercises/a1';
import { Rating } from '../src/lib/core/srs';

beforeEach(() => {
	db.delete(schema.reviewLog).run();
	db.delete(schema.card).run();
	db.delete(schema.item).run();
});

const item = (id: string, lang: 'en' | 'pt-PT') =>
	db.insert(schema.item).values({ id, exercise: 'A1', lang, target: id, prompt: { definition: 'd' }, rating: 1500, rd: 250, vol: 0.06, source: 'test', parallelSet: 0, active: true }).run();

it('a card answered today, even with Again, is not served again until tomorrow', () => {
	item('psicanalista', 'pt-PT');
	item('wilt', 'en');
	const c = ensureCard('psicanalista', []);
	ensureCard('wilt', []);
	expect(dueCount()).toBe(2);
	const next = applyReview(c.id, Rating.Again, Rating.Again, {});
	expect(next.due - Date.now()).toBeLessThan(15 * 60_000); // FSRS's own learning step is minutes away
	db.update(schema.card).set({ due: Date.now() - 1 }).run(); // the learning step has passed: both cards look due
	expect(dueCount()).toBe(1);
	expect(dueCount('pt-PT')).toBe(0);
	expect(dueCards(10).map((x) => x.itemId)).toEqual(['wilt']);
});

it('cards of a paused exercise wait, and keep their schedule', () => {
	item('wilt', 'en');
	db.insert(schema.item).values({ id: 'vigiar', exercise: 'A8', lang: 'pt-PT', target: 'vigiar', prompt: { cue: 'keep an eye on' }, rating: 1500, rd: 250, vol: 0.06, source: 'test', parallelSet: 0, active: true }).run();
	ensureCard('wilt', []);
	const paused = ensureCard('vigiar', []);
	db.update(schema.card).set({ due: Date.now() - 1 }).run();
	expect(dueCount()).toBe(1);
	expect(dueCount('pt-PT')).toBe(0);
	expect(dueCards(10).map((x) => x.itemId)).toEqual(['wilt']);
	expect(db.select().from(schema.card).all().find((c) => c.id === paused.id)?.due).toBeLessThan(Date.now());
});

it('a definition drill sends no trace of the word before it is produced or revealed, and no hint inside the effort window', async () => {
	db.delete(schema.attempt).run();
	db.insert(schema.item).values({ id: 'w', exercise: 'A1', lang: 'en', target: 'orchard', prompt: { definition: 'a place where fruit trees grow', accept: ['grove'], hints: { syllables: 2, firstSound: 'or' } }, rating: 1500, rd: 250, vol: 0.06, source: 'test', parallelSet: 0, active: true }).run();
	const begun = A1.start('en', { itemId: 'w' });
	expect(JSON.stringify(begun)).not.toMatch(/orchard|grove|syllables|"or"/);
	expect(() => A1.hint(begun.attemptId)).toThrow(expect.objectContaining({ status: 425 }));
	complete.mockRejectedValue(new Error('down'));
	expect(JSON.stringify(await A1.answer(begun.attemptId, 'harbour'))).not.toContain('orchard');
	db.update(schema.attempt).set({ startedAt: Date.now() - 60_000 }).run(); // the window has passed
	expect(A1.hint(begun.attemptId)).toMatchObject({ level: 1, reveal: false });
	expect(A1.hint(begun.attemptId, true)).toMatchObject({ reveal: true, text: 'orchard' });
});

describe('an answer the letters cannot settle', () => {
	const start = () => {
		db.delete(schema.attempt).run();
		item('orchard', 'en');
		ensureCard('orchard', []);
		return (nextReview('en') as any).attemptId as string;
	};
	const verdict = (v: string, reason = '') => complete.mockResolvedValue({ text: JSON.stringify({ verdict: v, reason }), provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' });
	beforeEach(() => void complete.mockReset());

	it('is never counted against the learner when nobody could check it', async () => {
		const id = start();
		complete.mockRejectedValue(new Error('down'));
		for (const t of ['one', 'two', 'three', 'four']) expect(await reviewAnswer(id, t)).toMatchObject({ retry: true, free: true });
		expect(await reviewAnswer(id, 'orchard')).toMatchObject({ correct: true });
	});
	it('that fits as well costs no try, and a wrong one does', async () => {
		const id = start();
		verdict('equal');
		for (const t of ['grove', 'grove', 'grove']) expect(await reviewAnswer(id, t)).toMatchObject({ retry: true, free: true });
		verdict('wrong', 'A harbour is for ships.');
		expect(await reviewAnswer(id, 'harbour')).toMatchObject({ retry: true, note: 'A harbour is for ships.' });
		await reviewAnswer(id, 'harbour');
		expect(await reviewAnswer(id, 'harbour')).toMatchObject({ correct: false, target: 'orchard' });
	});
	it('never gets the answer back in the reason', async () => {
		const id = start();
		for (const r of ['An orchard has trees.', 'It is orchardlike.', 'Think o-r-c-h-a-r-d.']) {
			verdict('wrong', r);
			const a = (await reviewAnswer(id, 'harbour')) as any;
			if (a.retry) expect(a.note).toBe('');
		}
	});
	it('keeps a reveal that came in while the judge was reading', async () => {
		const id = start();
		complete.mockImplementation(async () => {
			for (let i = 0; i < 5; i++) reviewHint(id);
			return { text: '{"verdict":"spelling","reason":""}', provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' };
		});
		expect(await reviewAnswer(id, 'orcherd tree')).toMatchObject({ correct: false, gradeName: 'again' });
	});
	it('does not count the judge\'s time', async () => {
		const id = start();
		const now = vi.spyOn(Date, 'now');
		const t0 = now.getMockImplementation() ? 0 : new Date().getTime();
		db.update(schema.attempt).set({ startedAt: t0 }).run();
		now.mockReturnValue(t0 + 2000);
		complete.mockImplementation(async () => {
			now.mockReturnValue(t0 + 22000);
			return { text: '{"verdict":"equal","reason":""}', provider: 'p', model: 'm', tokensIn: 1, tokensOut: 1, costUsd: 0, promptHash: 'h' };
		});
		await reviewAnswer(id, 'grove');
		now.mockReturnValue(t0 + 24000);
		expect(await reviewAnswer(id, 'orchard')).toMatchObject({ gradeName: 'easy' });
		now.mockRestore();
	});
});

import { error } from '@sveltejs/kit';
import { objective } from './a4-objective';
import { scoreA4 } from '$lib/core/scoring';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { judge, check } from '../judge/run';
import { db, schema } from '../db';
import { chooseItem, getItem, startAttempt, getAttempt, finishAttempt, rate } from '../services';
import type { Lang } from '../db/schema';

export function start(lang: Lang, ctx: { dailySessionId?: string | null; benchmarkRunId?: string | null; parallelSet?: number; itemId?: string } = {}) {
	const own = ctx.itemId ? getItem(ctx.itemId) : undefined;
	const it = own && own.active && own.exercise === 'A4' && own.lang === lang ? own : chooseItem('A4', lang, 'PR', { parallelSet: ctx.parallelSet });
	if (!it) error(404, `No A4 items for ${lang}. Run the seed.`);
	const a = startAttempt({ exercise: 'A4', lang, itemId: it.id, dailySessionId: ctx.dailySessionId, benchmarkRunId: ctx.benchmarkRunId });
	void referenceFor(it).catch(() => null); // ready by the time the answer is in, and kept on the server until then
	return { attemptId: a.id, sentence: it.prompt.sentence as string, target: it.target!, register: it.prompt.register as string, n: 5, lang };
}

export async function submit(attemptId: string, body: { alternatives: string[]; pick: string; justification: string }) {
	const a = getAttempt(attemptId);
	if (!a || a.exercise !== 'A4' || a.finishedAt) error(404, 'attempt not found');
	const it = getItem(a.itemId!)!;
	const alternatives = body.alternatives.map((s) => s.trim()).filter(Boolean);
	const obj = objective(alternatives, it.target!);
	const latencyMs = Date.now() - a.startedAt;
	// The judge reads the list the learner is about to see, so the two cannot disagree.
	const reference = await referenceFor(it).catch(() => null);
	const j = await judge(
		'a4-synonym-ladder',
		{ sentence: it.prompt.sentence, flat: it.target, register: it.prompt.register, alternatives, pick: body.pick, justification: body.justification, language: a.lang, reference: reference ? { alternatives: reference.alternatives, best: reference.best } : null },
		{ attemptId }
	);
	if (getAttempt(attemptId)?.finishedAt) error(409, 'attempt already finished');
	const score = j ? scoreA4(j.score, obj) : null;
	finishAttempt(attemptId, {
		state: j ? 'done' : 'ungraded',
		input: { alternatives, pick: body.pick, justification: body.justification },
		timings: { latencyMs },
		metrics: { ...obj, latencyMs, register: it.prompt.register },
		scores: score != null ? { PR: score } : {},
		feedback: j ? { rubric: j.rubricId, version: j.rubricVersion, scores: j.scores, evidence: j.evidence, tips: j.tips, evalId: j.evalId } : { note: 'Not graded: the judge is off or unavailable.' }
	});
	if (score != null && !a.benchmarkRunId) rate('PR', a.lang, it.id, score / 100, attemptId);
	return { attemptId, score, objective: obj, judge: j, reference };
}

const Reference = z.object({
	alternatives: z
		.array(z.object({ word: z.string(), nuance: z.string(), fits: z.boolean().default(true) }))
		.min(4)
		.max(10),
	best: z.object({ word: z.string(), why: z.string() })
});
/** Raised when the way references are written changes, so older cached ones are written again. */
const REFERENCE_VERSION = 2;
const writing = new Map<string, Promise<ReferenceT | null>>();
export type ReferenceT = z.infer<typeof Reference>;

/** Model answer to learn from: generated once per item, then cached on the item. */
export async function referenceFor(it: NonNullable<ReturnType<typeof getItem>>): Promise<ReferenceT | null> {
	const cached = it.prompt.reference as (ReferenceT & { v?: number }) | undefined;
	if (cached?.v === REFERENCE_VERSION) return cached;
	// Opening and submitting may both ask for it: one call serves both.
	const running = writing.get(it.id) ?? writeReference(it).finally(() => writing.delete(it.id));
	writing.set(it.id, running);
	return (await running) ?? cached ?? null;
}

async function writeReference(it: NonNullable<ReturnType<typeof getItem>>): Promise<ReferenceT | null> {
	const L = it.lang === 'pt-PT' ? 'European Portuguese (never Brazilian forms)' : 'English';
	const r = await check(
		'a4-reference',
		Reference,
		`You are a precise ${L} writing coach. The flat part of the sentence is a single word, a phrase, a clause or the whole sentence. List 6 to 8 alternatives a skilled writer might put in its place, changing nothing else in the sentence, in ${L}, each with a one-line nuance (what it adds or claims: strength, register, connotation, grammar pattern). Mark fits=false for tempting ones that break this sentence's grammar or meaning, and say why in the nuance. For a single word, include rewrites of the phrase around it when it cannot be swapped one-for-one (e.g. "made X unavailable" → "left X unavailable", "rendered X unavailable"). For a phrase or longer, include the tightest version, often one word, and rephrasings that change the structure. Put each one into the sentence before you decide whether it fits: ordinary idiom counts, and an alternative is unfit only when a native reader would say so. Judge the register given, and do not call a plain word stiff or a common one odd without cause. Then give the single best choice for this sentence and register, with why. Write nuances in ${L}. Reply exactly in this shape: {"alternatives": [{"word": "<the alternative>", "nuance": "<one line>", "fits": true}], "best": {"word": "<the alternative>", "why": "<one line>"}}`,
		{ sentence: it.prompt.sentence, flat: it.target, register: it.prompt.register },
		{ maxTokens: 2500, think: true }
	);
	if (r) db.update(schema.item).set({ prompt: { ...(getItem(it.id) ?? it).prompt, reference: { ...r, v: REFERENCE_VERSION } } }).where(eq(schema.item.id, it.id)).run();
	return r;
}

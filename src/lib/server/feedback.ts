// Feedback filed from the chat: work on the app that waits for a coding session. What the coach should remember about
// the owner goes into its notes (coach/notes.ts); rows on the "coach" route are from before it kept any.
import { and, desc, eq, inArray } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import { db, schema } from './db';
import { env } from './env';
import { getSettings, saveSettings, type SessionModel } from './settings';
import { oneLine } from '$lib/core/coach';
import { newId } from '$lib/core/ids';

export type FeedbackRow = typeof schema.feedback.$inferSelect;
export type Route = FeedbackRow['route'];
export type Status = FeedbackRow['status'];

export function fileFeedback(p: { route: Route; title: string; body: string; context?: Record<string, any>; messageId?: string }): FeedbackRow {
	const id = newId('f');
	db.insert(schema.feedback).values({ id, ...p }).run();
	return getFeedback(id)!;
}

export const getFeedback = (id: string) => db.select().from(schema.feedback).where(eq(schema.feedback.id, id)).get();

/** By id, or by the start of one when that names a single item: ids are long to type in a terminal. */
export function findFeedback(idOrStart: string): FeedbackRow {
	const all = db.select().from(schema.feedback).all().filter((f) => f.id === idOrStart || (idOrStart.length >= 4 && f.id.startsWith(idOrStart)));
	if (all.length !== 1) error(all.length ? 409 : 404, all.length ? 'several items start like that' : 'no such feedback');
	return all[0];
}

export function listFeedback(o: { route?: Route; status?: Status[] } = {}): FeedbackRow[] {
	const where = [o.route ? eq(schema.feedback.route, o.route) : undefined, o.status?.length ? inArray(schema.feedback.status, o.status) : undefined].filter((w) => !!w);
	return db.select().from(schema.feedback).where(and(...where)).orderBy(desc(schema.feedback.createdAt)).all();
}

/** Items still wanted: app work not finished yet. */
export const openFeedback = (route?: Route) => listFeedback({ route, status: ['open', 'started'] });

/** A line in the chat that is not part of the conversation: what became of something filed there. */
export function chatNote(body: string, meta: Record<string, any> = {}) {
	db.insert(schema.chatMessage).values({ id: newId('m'), role: 'note', body, meta }).run();
}

export function setStatus(id: string, status: Status, resolution?: string): FeedbackRow {
	const f = findFeedback(id);
	const text = resolution?.trim().slice(0, 2000) || null;
	db.update(schema.feedback).set({ status, resolution: text ?? (status === 'open' ? null : f.resolution), updatedAt: Date.now() }).where(eq(schema.feedback.id, f.id)).run();
	return getFeedback(f.id)!;
}

/** Close an item from outside the chat, and say so in the chat, where the owner will see what came of it. */
export function resolve(id: string, status: 'done' | 'dropped', resolution: string): FeedbackRow {
	const f = setStatus(id, status, resolution);
	chatNote(`${status === 'done' ? 'Done' : 'Not done'}: ${f.title}${f.resolution ? `\n\n${f.resolution}` : ''}`, { feedbackId: f.id, status });
	return f;
}

export const sessionHookSet = () => !!env.feedbackWebhook;

const NAME = /^[\w.:/-]{1,80}$/;

/**
 * The models a coding session can run on, from T3 Code's orchestrator_capabilities answer (providers that are not
 * disabled, with their models) or from a plain list of { provider, id, label }. Anything else is dropped.
 */
export function safeModels(raw: unknown): SessionModel[] {
	const r = raw as any;
	const listed = Array.isArray(r)
		? r
		: (Array.isArray(r?.providers) ? r.providers : [])
				.filter((p: any) => !(Array.isArray(p?.constraints) ? p.constraints : []).some((c: unknown) => /disabled/i.test(String(c))))
				.flatMap((p: any) => (Array.isArray(p?.models) ? p.models : []).map((m: any) => ({ provider: p.providerInstanceId, id: m?.id, label: m?.label })));
	const out: SessionModel[] = [];
	for (const m of listed) {
		if (!m || typeof m.provider !== 'string' || typeof m.id !== 'string' || !NAME.test(m.provider) || !NAME.test(m.id)) continue;
		if (out.some((o) => o.provider === m.provider && o.id === m.id)) continue;
		out.push({ provider: m.provider, id: m.id, label: oneLine(String(m.label ?? m.id)).slice(0, 80) || m.id });
	}
	return out.slice(0, 60);
}

const keyOf = (m: SessionModel) => `${m.provider}/${m.id}`;

/** A reported model by "provider/id", or by a bare id that only one provider offers. */
export function findModel(key: string): SessionModel | string {
	const known = getSettings().sessionModels?.models ?? [];
	const hits = known.filter((m) => keyOf(m) === key || m.id === key);
	return hits.length === 1 ? hits[0] : `"${oneLine(key).slice(0, 80)}" is ${hits.length ? 'offered by more than one provider' : 'not among the models last reported'}: name one as provider/id (${known.map(keyOf).join(', ') || 'none reported yet'}).`;
}

/** Keep the list a coding session reported, replacing the last one. */
export function setSessionModels(raw: unknown): SessionModel[] {
	const models = safeModels(raw);
	if (!models.length) error(400, 'No model in that list.');
	saveSettings({ sessionModels: { at: Date.now(), models } });
	return models;
}

/**
 * Ask for a coding session on app feedback. The call carries ids, and the model when one was asked for, and nothing
 * else: the session reads the text itself, with the API token, so no feedback leaves the machine through the hook.
 * Without a model, the session runs on the default its hook sets.
 */
export async function startSession(ids: string[], pick?: SessionModel): Promise<{ started: string[]; why?: string }> {
	const items = ids.map((id) => getFeedback(id)).filter((f): f is FeedbackRow => !!f && f.route === 'code' && f.status === 'open');
	if (!items.length) return { started: [], why: 'Nothing is waiting.' };
	if (!env.feedbackWebhook) return { started: [], why: 'No session hook is set up (WS_FEEDBACK_WEBHOOK), so it waits in the list.' };
	try {
		const res = await fetch(env.feedbackWebhook, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ source: 'whetstone-feedback', ids: items.map((f) => f.id), ...(pick ? { model: { provider: pick.provider, id: pick.id } } : {}) }),
			signal: AbortSignal.timeout(15_000)
		});
		if (!res.ok) return { started: [], why: `The session hook answered ${res.status}, so it waits in the list.` };
	} catch {
		return { started: [], why: 'The session hook could not be reached, so it waits in the list.' };
	}
	for (const f of items) setStatus(f.id, 'started');
	return { started: items.map((f) => f.id) };
}

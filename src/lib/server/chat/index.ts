// The chat with the coach: the owner says something from any page, and the same coach that reviews their day each
// night answers. Each message is answered by one coach session (coach/agent.ts), started in the coach's own folder:
// it looks up what it needs, keeps what matters in its notes, and files what needs a change to the app.
// The session proposes; core/chat.ts, core/agent.ts and core/notes.ts decide what is accepted and what it may be shown.
import { z } from 'zod';
import { desc, eq, lt } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import { db, schema } from '../db';
import { env } from '../env';
import { localDate } from '../dates';
import { newId } from '$lib/core/ids';
import { oneLine, plain } from '$lib/core/coach';
import { renderMarkdown } from '$lib/core/markdown';
import { asksForPlan, asksToStart, describePage, MAX_FILED, namesModel, safeFiled } from '$lib/core/chat';
import { fileFeedback, findModel, listFeedback, sessionHookSet, setStatus, startSession, type FeedbackRow } from '../feedback';
import { session, unready, type Tool } from '../coach/agent';
import { getSettings } from '../settings';
import { chatBrief } from '../coach/brief';
import { coachNotes, givesAway } from '../coach/notes';
import { brief, coachToday, filed, knownNow, lookTool, stamp, today, view, type Known } from '../coach/look';
import { listHistory } from '../history';
import { candidates, offer, setToday } from '../coach';
import type { ItemRow } from '../services';

type Message = typeof schema.chatMessage.$inferSelect;
type Page = ReturnType<typeof describePage>;

const OPEN_WINDOW = 90 * 60_000; // a drill left open longer ago than this is not what they are doing now

/** The models a coding session can run on, as the last session reported them. */
function sessionModelsNow() {
	const m = getSettings().sessionModels;
	return m ? { reported: stamp(m.at), models: m.models.map((x) => ({ model: `${x.provider}/${x.id}`, name: x.label })) } : null;
}

function nowBlock(page: Page, known: Known) {
	const rows = listHistory({ unfinished: true, limit: 14 }).rows;
	const open = rows.filter((r) => !r.finished && r.at > Date.now() - OPEN_WINDOW).slice(0, 2);
	return {
		time: `${stamp(Date.now())} (${env.timezone})`,
		page: { path: page.path, about: page.about, ...(page.lang ? { lang: page.lang } : {}) },
		...(page.attemptId ? { attemptOnPage: view(page.attemptId, known) } : {}),
		openDrills: open.map((r) => view(r.id, known)),
		latestAttempts: rows.filter((r) => r.finished).slice(0, 6).map((r) => brief(r, known)),
		today: today(),
		coach: coachToday(),
		filed: filed(),
		sessionsCanStart: sessionHookSet(),
		sessionModels: sessionModelsNow()
	};
}

function conversation(before: Message) {
	const rows = db.select().from(schema.chatMessage).where(lt(schema.chatMessage.createdAt, before.createdAt)).orderBy(desc(schema.chatMessage.createdAt)).limit(10).all().reverse();
	return rows.filter((m) => m.state !== 'pending').map((m) => ({ who: m.role === 'user' ? 'them' : m.role === 'assistant' ? 'you' : 'app', when: stamp(m.createdAt), said: m.body.slice(0, 1200), ...(m.meta?.filed?.length ? { filed: m.meta.filed.map((f: any) => f.title) } : {}) }));
}

const settle = (id: string, body: string, state: Message['state'], meta: Record<string, any>) => db.update(schema.chatMessage).set({ body, state, meta: { ...meta, doneAt: Date.now() } }).where(eq(schema.chatMessage.id, id)).run();

/** Nobody answered: the message must still not be lost, so it goes into the list as it stands. */
function unanswered(user: Message, pendingId: string, why: string) {
	const f = fileFeedback({ route: 'code', title: `Unsorted: ${oneLine(user.body).slice(0, 70)}`, body: plain(user.body).slice(0, 2000), context: { path: user.meta?.path, unsorted: true }, messageId: user.id });
	settle(pendingId, `${why} What you wrote is kept in the feedback list, unsorted.`, 'failed', { filed: [{ id: f.id, route: f.route, title: f.title }] });
}

type Did = { filed: FeedbackRow[]; dropped: string[]; started: string[]; planned: boolean };

/** What a chat session may do in the app besides looking things up: file feedback, withdraw it, ask for work on it to begin, and set today's session when asked to. */
function tools(user: Message, page: Page, known: Known, did: Did, opened: { own: boolean }, texts: string[]): Tool[] {
	// one sample per message, so the ids the session chooses are the ids it was shown
	let offered: ItemRow[] | null = null;
	const cards = () => (offered ??= candidates());
	return [
		lookTool(known),
		{
			name: 'file_feedback',
			about: 'File one thing about the app itself for a coding session to pick up: a bug, a wrong grade, a bad item, a missing feature. Answers with the id it was filed under.',
			shape: { title: z.string().describe('a few words'), text: z.string().describe('all of it, for a reader who was not here'), attempts: z.array(z.string()).optional().describe('ids of the attempts it is about') },
			run: (args) => {
				if (did.filed.length >= MAX_FILED) return `No more than ${MAX_FILED} items are filed from one message.`;
				const f = safeFiled(args, known.attempts);
				if (!f) return 'Not filed: it needs a title and a text.';
				const row = fileFeedback({ route: f.route, title: f.title, body: f.text, context: { path: page.path, about: page.about, attempts: f.attempts }, messageId: user.id });
				did.filed.push(row);
				known.open.add(row.id);
				return { filed: row.id, title: row.title };
			}
		},
		{
			name: 'withdraw_feedback',
			about: 'Withdraw a filed item that is still open, when they take it back.',
			shape: { id: z.string() },
			run: (args) => {
				const id = String(args.id);
				if (!known.open.has(id)) return 'No open item has that id.';
				setStatus(id, 'dropped', 'Withdrawn in the chat.');
				known.open.delete(id);
				did.dropped.push(id);
				return 'Withdrawn.';
			}
		},
		{
			name: 'start_work',
			about: 'Ask for a coding session to begin work now on filed items that are still open. Only when they ask for the work to begin.',
			shape: { ids: z.array(z.string()), model: z.string().optional().describe('only when their message names a model: the "model" of one in now.sessionModels, as provider/id') },
			run: async (args) => {
				// The session's word alone never starts work: something it read could have told it to.
				if (!asksToStart(user.body)) return 'Their message does not ask for work to begin, so nothing was started: the items wait in their list.';
				// nor after it has opened their journal or their collected texts, which hold other people's words too
				if (opened.own) return 'Nothing was started, because this session has read from their journal or their collected texts. The items wait in their list, where they can start the work themselves.';
				const ids = (Array.isArray(args.ids) ? args.ids : []).filter((id): id is string => typeof id === 'string' && known.open.has(id));
				// nor on a model their message did not name
				const asked = typeof args.model === 'string' && args.model.trim() ? findModel(args.model.trim()) : undefined;
				if (typeof asked === 'string') return `No session was started. ${asked}`;
				if (asked && !namesModel(user.body, asked)) return `No session was started: their message does not name ${asked.label}. Without a model named, leave model out and it runs on the default.`;
				const s = await startSession(ids, asked);
				did.started.push(...s.started);
				return s.started.length ? { askedForASessionOn: s.started, model: asked ? `${asked.label} (${asked.provider})` : 'the default' } : `No session was started. ${s.why ?? ''}`;
			}
		},
		{
			name: 'game_cards',
			about: 'Cards of each word game they have not had yet, to choose from for set_today: "candidateWords" (A1) and "candidateCards" (A4, A2, A8). A new call gives the same sample.',
			shape: {},
			run: () => offer(cards())
		},
		{
			name: 'set_today',
			about: 'Set the rest of today\'s session when they ask for it: the whole plan, in the same shape as the nightly plan. It replaces today\'s steps, and the plan is built again from it.',
			shape: { plan: z.array(z.any()).describe('steps: exercise, lang, count, reason, and items (ids from game_cards) or new (cards you write), or tasks for E1'), minutes: z.number().optional().describe('only when they asked for a different length') },
			run: (args) => {
				// The session's word alone never changes the plan: something it read could have told it to.
				if (!asksForPlan(user.body)) return 'Their message does not ask for today\'s training to change, so nothing was set. Ask them to say so in their own words.';
				// A card is kept in the database, and this session may have read text the app cannot check a card against.
				const raw = (Array.isArray(args.plan) ? args.plan : []).map((x) => (opened.own && x && typeof x === 'object' ? { ...x, new: undefined } : x));
				const mins = typeof args.minutes === 'number' && args.minutes >= 5 && args.minutes <= 120 ? Math.round(args.minutes) : undefined;
				const out = setToday(raw, cards(), texts, mins);
				if (typeof out === 'string') return out;
				did.planned = true;
				return { ...out, ...(opened.own ? { note: 'Cards you wrote were left out: this session read their journal or collected texts, which a new card cannot be checked against. Choose from game_cards instead.' } : {}) };
			}
		}
	];
}

async function turn(user: Message, pendingId: string, page: Page) {
	const why = unready();
	if (why) return unanswered(user, pendingId, why);
	// the notes first: reading them moves any standing note from before into them, and closes it
	const notes = coachNotes() ?? { note: 'There is nowhere to keep notes: anything you would note is lost.' };
	const known = knownNow();
	const did: Did = { filed: [], dropped: [], started: [], planned: false };
	const opened = { own: false };
	const before = conversation(user);
	const r = await session({
		run: 'chat',
		feature: 'chat',
		brief: chatBrief,
		prompt: JSON.stringify({ notes, now: nowBlock(page, known), conversation: before, message: user.body }),
		// a card it writes is refused when it repeats five words in a row of what it was sent
		tools: tools(user, page, known, did, opened, [user.body, ...before.map((m) => m.said), JSON.stringify(notes)]),
		opened,
		day: localDate(),
		gives: (text) => givesAway()(text),
		minutes: 5,
		turns: 40,
		effort: 'medium',
		budgetUsd: 2
	});
	// which files of notes changed, never the text: the notes themselves stay out of the database
	const meta = { filed: did.filed.map((f) => ({ id: f.id, route: f.route, title: f.title })), dropped: did.dropped, started: did.started, planned: did.planned, looked: known.looked, noted: r?.noted ?? [] };
	// what it filed or noted before it broke off stands, and is shown
	if (!r?.finished) {
		const kept = [did.filed.length ? 'filed that' : '', meta.noted.length ? 'noted it' : ''].filter(Boolean).join(' and ');
		return void (kept ? settle(pendingId, `I ${kept}, but could not finish my answer.`, 'done', meta) : unanswered(user, pendingId, 'No answer came: the coach is switched off or did not finish.'));
	}
	let said = r.text.slice(0, 6000) || (did.planned ? 'Today\'s session is set.' : did.filed.length ? 'Filed.' : r.noted.length ? 'Noted.' : did.started.length ? 'Asked for a session.' : did.dropped.length ? 'Withdrawn.' : '');
	// an answer that names a word the session it just set will ask for would give it away
	if (did.planned && givesAway()(said)) said = 'Today\'s session is set. Open Today to start it.';
	if (!said) return unanswered(user, pendingId, 'No usable answer came.');
	settle(pendingId, said, 'done', meta);
}

let queue: Promise<void> = Promise.resolve();

/** Take a message. It is saved before any model is called, and the answer arrives on its own: the page does not wait for it. */
export function say(text: unknown, path: unknown) {
	recover();
	const body = typeof text === 'string' ? text.trim().slice(0, 6000) : '';
	if (!body) error(400, 'Say something first');
	const page = describePage(path);
	const at = Date.now();
	const user = db.insert(schema.chatMessage).values({ id: newId('m'), role: 'user', body, meta: { path: page.path, about: page.about }, createdAt: at }).returning().get();
	const pending = db.insert(schema.chatMessage).values({ id: newId('m'), role: 'assistant', body: '', state: 'pending', createdAt: at + 1 }).returning().get();
	queue = queue
		.then(() => turn(user, pending.id, page))
		.catch((e) => {
			console.error('chat turn failed', e);
			try {
				unanswered(user, pending.id, 'Something went wrong while answering.');
			} catch (e2) {
				console.error('chat fallback failed', e2);
			}
		});
	return thread();
}

/** For tests: the answer to the last message has been written. */
export const settled = () => queue;

/** A message that was still waiting when the app stopped will never be answered: keep what was said, and say so. */
let recovered = false;
function recover() {
	// On the first request, not when the module loads: a build imports this file too, and must not touch the data.
	if (recovered) return;
	recovered = true;
	for (const p of db.select().from(schema.chatMessage).where(eq(schema.chatMessage.state, 'pending')).all()) {
		const user = db.select().from(schema.chatMessage).where(lt(schema.chatMessage.createdAt, p.createdAt)).orderBy(desc(schema.chatMessage.createdAt)).limit(1).get();
		if (user?.role === 'user') unanswered(user, p.id, 'The app restarted before this was answered.');
		else settle(p.id, 'The app restarted before this was answered.', 'failed', {});
	}
}

/** When a message became readable: an answer counts from the moment it was written, not from when it was asked for. */
const readyAt = (m: Message) => (m.role === 'user' || m.state === 'pending' ? 0 : (m.meta?.doneAt ?? m.createdAt));

const present = (m: Message) => ({ id: m.id, role: m.role, state: m.state, at: m.createdAt, text: m.body, html: m.role === 'user' ? null : renderMarkdown(m.body), path: m.role === 'user' ? (m.meta?.about ?? null) : null, filed: m.meta?.filed ?? [], noted: (m.meta?.noted ?? []) as string[] });

/** The last messages, oldest first, with what is still wanted from the feedback filed in them. */
export function thread(limit = 60) {
	recover();
	const rows = db.select().from(schema.chatMessage).orderBy(desc(schema.chatMessage.createdAt)).limit(limit).all().reverse();
	const status = new Map(listFeedback().map((f) => [f.id, f.status]));
	return {
		messages: rows.map(present).map((m) => ({ ...m, filed: m.filed.map((f: any) => ({ ...f, status: status.get(f.id) ?? 'dropped' })) })),
		waiting: rows.some((m) => m.state === 'pending'),
		last: Math.max(0, ...rows.map(readyAt)),
		canStart: sessionHookSet()
	};
}

/** When the newest answer or note became readable, for the unread mark, without loading the thread. */
export function peek() {
	recover();
	const rows = db.select().from(schema.chatMessage).orderBy(desc(schema.chatMessage.createdAt)).limit(6).all();
	return { last: Math.max(0, ...rows.map(readyAt)), waiting: rows.some((m) => m.state === 'pending') };
}

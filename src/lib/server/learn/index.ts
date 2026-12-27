// Learn: the owner talks with a tutor about a topic. The tutor is a thread in T3 Code, which keeps its own notes in the
// topic's folder; the app keeps a copy of the conversation and reads the notes. It calls no model itself.
//
// A message is saved before anything is sent. It is then handed to the bridge, and the page does not wait for it. The
// answer is written by T3 Code whether or not anyone is looking, so the app fetches it when a page asks (sync).
//
// T3 Code has no way to send a message at most once. When the app cannot tell whether one arrived, the message becomes
// "uncertain" and stays so until it is found in a thread or the owner sends it again. The app never does that by itself.
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import { db, schema, sqlite } from '../db';
import { env } from '../env';
import { featureEnabled } from '../settings';
import { newId } from '$lib/core/ids';
import { renderMarkdown } from '$lib/core/markdown';
import { arrivedIn, carryOnMessage, folderFor, isFolder, MAX_MESSAGE, newTopicMessage, reached } from '$lib/core/learn';
import { BridgeError, bridgeProblem, failureSentence, readThread, sendMessage, startThread, threadsSince, type ThreadState } from './bridge';
import { folderProblem, readTopic, topicFolders } from './store';

const M = schema.learnMessage;
const T = schema.learnTopic;
type Message = typeof M.$inferSelect;
type Topic = typeof T.$inferSelect;

const LOOK = 40; // messages of a thread read each time
const LOOK_ATTACH = 100;
const LOOK_BACK = [200, 1000]; // how far a search for one message goes back, step by step
const SETTLE = 60_000; // how long T3 Code may take to show a message it has accepted

/** Learn is there once any of its settings is; what is still missing is then said on its page. */
export const learnOn = () => !!(env.learnUrl || env.learnDir);

/** Why nothing can be sent now, or null. */
export const cannotSend = () => (featureEnabled('learn') ? bridgeProblem() : 'Learn is switched off in Settings, so nothing is sent to the tutor.');

const getTopic = (folder: string) => db.select().from(T).where(eq(T.folder, folder)).get();
const getMessage = (id: number) => db.select().from(M).where(eq(M.id, id)).get();
const messages = (folder: string) => db.select().from(M).where(eq(M.folder, folder)).orderBy(M.id).all();
const change = (id: number, set: Partial<Message>) => db.update(M).set(set).where(eq(M.id, id)).run();

/** A topic the app knows, or one the tutor's folder holds, which is then remembered. */
function findTopic(folder: unknown): Topic {
	if (!learnOn()) error(404, 'Learn is not set up.');
	if (!isFolder(folder)) error(404, 'There is no such topic.');
	const known = getTopic(folder);
	if (known) return known;
	if (!topicFolders().includes(folder)) error(404, 'There is no such topic.');
	db.insert(T).values({ folder, title: folder }).onConflictDoNothing().run();
	return getTopic(folder)!;
}

// ---------- sending ----------

const handing = new Map<number, Promise<void>>(); // messages this process is handing over now

/** A message that was being handed over when the app stopped. */
function recover(folder?: string) {
	const rows = db.select().from(M).where(and(eq(M.state, 'sending'), folder === undefined ? undefined : eq(M.folder, folder))).all();
	for (const m of rows) if (!handing.has(m.id)) change(m.id, { state: m.doubt ? 'uncertain' : 'failed', problem: 'The app restarted while this was being sent.' });
}

const sentenceOf = (e: unknown, other: string) => (e instanceof BridgeError ? e.message : other);

/** Hand one message to T3 Code. Its row already says "sending", which only one caller can have set. */
async function hand(id: number) {
	const m = getMessage(id)!;
	const topic = getTopic(m.folder)!;
	const key = `${m.key}:${m.again}`;
	let out = false; // whether the call that hands it over was made
	try {
		let sent: { threadId: string; runId: string | null };
		if (m.starts) {
			change(id, { doubt: true, afterRun: '' });
			out = true;
			sent = await startThread({ key, title: topic.title, text: m.body });
		} else {
			const thread = topic.threadId!;
			// where the thread ends now, so that a later look does not take the same words said earlier for this message
			const before = await readThread(thread, LOOK);
			const afterRun = m.doubt && m.threadId === thread ? m.afterRun : (before.messages.findLast((x) => x.runId)?.runId ?? '');
			change(id, { doubt: true, threadId: thread, afterRun });
			out = true;
			sent = await sendMessage({ key, thread, text: m.body });
		}
		const { threadId, runId } = sent;
		sqlite.transaction(() => {
			change(id, { state: 'sent', threadId, runId, at: Date.now(), problem: null });
			if (m.starts) db.update(T).set({ threadId }).where(eq(T.folder, m.folder)).run();
		})();
	} catch (e) {
		if (!(e instanceof BridgeError)) console.error('learn: a message could not be sent', e);
		const problem = sentenceOf(e, 'The app failed while sending it.');
		if (out && !(e instanceof BridgeError && e.undelivered)) return void change(id, { state: 'uncertain', problem });
		// this time it did not arrive; an earlier time may still have
		change(id, { state: m.doubt ? 'uncertain' : 'failed', doubt: m.doubt, threadId: m.threadId, afterRun: m.afterRun, problem: m.doubt ? `It was not sent again. ${problem}` : problem });
	}
}

function handOver(id: number) {
	const p = hand(id).finally(() => handing.delete(id));
	handing.set(id, p);
}

/** For tests: everything being handed over has been. */
export const handed = async () => void (await Promise.all(handing.values()));

const waitingFor = (folder: string) => db.select().from(M).where(and(eq(M.folder, folder), inArray(M.state, ['sending', 'sent']))).get();

function ready() {
	const why = cannotSend();
	if (why) error(503, why);
}

/** The key the browser gave a message. Without one, the same message posted twice would be two, so it is refused. */
function keyOf(raw: unknown): string {
	if (typeof raw !== 'string' || !/^[\w-]{8,60}$/.test(raw)) error(400, 'The message came without its key, so it was not saved. Reload the page and send it again.');
	return raw;
}

function save(topic: Topic, body: string, starts: boolean, key: string) {
	const row = db.insert(M).values({ key, folder: topic.folder, role: 'user', body, state: 'sending', starts, threadId: starts ? null : topic.threadId }).returning().get();
	handOver(row.id);
}

/** Say something in a topic. The browser's key makes the same message, posted twice, one message. */
export function say(folder: unknown, raw: unknown, rawKey: unknown) {
	const topic = findTopic(folder);
	const text = typeof raw === 'string' ? raw.trim() : '';
	const key = keyOf(rawKey);
	const already = db.select().from(M).where(eq(M.key, key)).get();
	if (already) {
		if (already.folder !== topic.folder || ![text, carryOnMessage(topic.folder, text)].includes(already.body)) error(409, 'This key belongs to another message. Reload the page and send it again.');
		return view(topic.folder);
	}
	ready();
	recover(topic.folder);
	if (!text) error(400, 'Write something first.');
	if (text.length > MAX_MESSAGE) error(400, `That is longer than ${MAX_MESSAGE.toLocaleString('en-GB')} characters. Send it in parts.`);
	if (waitingFor(topic.folder)) error(409, 'The tutor is still answering. Send this when the answer is here.');
	if (!topic.threadId && firstUnsent(topic)) error(409, 'The message that opens this conversation comes first, and it is not certain to have been sent. See what it says there.');
	save(topic, topic.threadId ? text : carryOnMessage(topic.folder, text), !topic.threadId, key);
	return view(topic.folder);
}

const firstUnsent = (topic: Topic) => db.select().from(M).where(and(eq(M.folder, topic.folder), eq(M.starts, true), inArray(M.state, ['failed', 'uncertain']))).get();

/** Start a topic: its row, and the message that opens its thread. The tutor makes the folder. */
export function newTopic(rawTitle: unknown, rawWant: unknown, rawKey: unknown): { folder: string } {
	if (!learnOn()) error(404, 'Learn is not set up.');
	const title = typeof rawTitle === 'string' ? rawTitle.replace(/\s+/g, ' ').trim() : '';
	const want = typeof rawWant === 'string' ? rawWant.trim() : '';
	const key = keyOf(rawKey);
	const already = db.select().from(M).where(eq(M.key, key)).get();
	if (already) return { folder: already.folder };
	ready();
	const folder = folderFor(title);
	if (!folder || title.length > 100) error(400, title.length > 100 ? 'Keep the title under 100 characters.' : 'Give the topic a title.');
	if (want.length > 4000) error(400, 'Keep what you want from it under 4,000 characters.');
	const taken = [...db.select({ f: T.folder }).from(T).all().map((t) => t.f), ...topicFolders()].find((f) => f.toLowerCase() === folder.toLowerCase());
	if (taken) error(409, `There is already a topic called "${taken}".`);
	const topic = db.insert(T).values({ folder, title }).returning().get();
	save(topic, newTopicMessage(title, want, folder), true, key);
	return { folder };
}

/** One of a topic's messages that is in this state, or null when it has moved on since the page was drawn. */
function messageIn(topic: Topic, id: unknown, state: Message['state']): Message | null {
	const m = typeof id === 'number' ? getMessage(id) : undefined;
	if (!m || m.folder !== topic.folder) error(404, 'There is no such message.');
	return m.state === state ? m : null;
}

/** Send a message once more, in the state its button was for. Only the first of several calls does anything. */
function sendOnceMore(folder: unknown, id: unknown, from: 'failed' | 'uncertain') {
	const topic = findTopic(folder);
	ready();
	recover(topic.folder);
	const m = messageIn(topic, id, from);
	if (!m || waitingFor(topic.folder)) return view(topic.folder);
	if (!m.starts && !topic.threadId) error(409, 'This topic has no thread to send it to. Start a fresh one.');
	// the bridge remembers a message T3 Code took, and would answer with that one
	change(m.id, { state: 'sending', problem: null, ...(m.runId ? { runId: null, again: m.again + 1, ...(m.starts ? { threadId: null } : {}) } : {}) });
	handOver(m.id);
	return view(topic.folder);
}

/** Try again to send a message that did not reach the tutor. */
export const retry = (folder: unknown, id: unknown) => sendOnceMore(folder, id, 'failed');

/** Send a message again that may have reached the tutor already. It can then arrive twice, which the page says before it asks for this. */
export const resend = (folder: unknown, id: unknown) => sendOnceMore(folder, id, 'uncertain');

/** Look in T3 Code for a message that may have arrived. Sends nothing. */
export async function check(folder: unknown, id: unknown): Promise<ReturnType<typeof view> & { notice: string | null }> {
	const topic = findTopic(folder);
	const why = bridgeProblem();
	if (why) error(503, why);
	recover(topic.folder);
	const seen = (notice: string | null) => ({ ...view(topic.folder), notice });
	const m = messageIn(topic, id, 'uncertain');
	if (!m) return seen(null);
	const hit = await find(m).catch((e) => error(502, sentenceOf(e, 'T3 Code could not be asked.')));
	if (!hit.runId) return seen('It is not in T3 Code as far as Whetstone can see. That does not prove it never arrived: it can still turn up.');
	return sqlite.transaction(() => {
		// asked while the look was under way: another tab may have settled it, or another message may be on its way
		if (getMessage(m.id)?.state !== 'uncertain') return seen(null);
		if (waitingFor(topic.folder)) return seen('The tutor is answering another message. Check this one again when that answer is here.');
		const opened = m.starts && !m.threadId;
		if (opened && known(m, 'threadId').has(hit.state.threadId)) return seen('It opened a thread that another message or topic has taken since.');
		// a thread that is not followed any more: its answer will not come here
		if (!opened && getTopic(topic.folder)?.threadId !== hit.state.threadId) change(m.id, { state: 'stopped', runId: hit.runId, problem: 'It had reached the earlier thread, which this topic has left.' });
		else {
			if (opened) db.update(T).set({ threadId: hit.state.threadId }).where(eq(T.folder, topic.folder)).run();
			change(m.id, { state: 'sent', threadId: hit.state.threadId, runId: hit.runId, at: m.at ?? m.createdAt, problem: null });
			take(getTopic(topic.folder)!, hit.state);
		}
		return seen(null);
	})();
}

/** Move a topic to a new thread, which begins by reading the topic's files. The old conversation stays on the page. */
export function fresh(folder: unknown, rawKey: unknown) {
	const topic = findTopic(folder);
	const key = keyOf(rawKey);
	if (db.select().from(M).where(eq(M.key, key)).get()) return view(topic.folder);
	ready();
	recover(topic.folder);
	const open = waitingFor(topic.folder);
	// nothing is awaited between these checks and the new row, so no other call can come in between
	if (open?.state === 'sending') error(409, 'A message is being sent. Wait a moment.');
	if (firstUnsent(topic)) error(409, 'A thread that may not have been opened is still waiting. See what its message says.');
	if (open) db.update(M).set({ state: 'stopped', problem: 'You moved to a fresh thread before this was answered.' }).where(and(eq(M.folder, topic.folder), eq(M.state, 'sent'))).run();
	save(topic, carryOnMessage(topic.folder), true, key);
	return view(topic.folder);
}

/** Give a topic a thread that already exists in T3 Code, and copy its last messages. */
export async function attach(folder: unknown, thread: unknown) {
	const topic = findTopic(folder);
	const why = bridgeProblem();
	if (why) error(503, why);
	recover(topic.folder);
	const id = typeof thread === 'string' ? thread.trim() : '';
	if (!id) error(400, 'Which thread? Give its id.');
	const free = () => {
		if (waitingFor(topic.folder)) error(409, 'The tutor is still answering in the current thread.');
		const other = db.select().from(T).where(and(eq(T.threadId, id), ne(T.folder, topic.folder))).get();
		if (other) error(409, `That thread already belongs to the topic "${other.folder}".`);
	};
	free();
	const state = await readThread(id, LOOK_ATTACH).catch((e) => error(e instanceof BridgeError && e.code === 'no-thread' ? 404 : 502, sentenceOf(e, 'The thread could not be read.')));
	return sqlite.transaction(() => {
		free(); // once more: something may have been sent, from another tab, while the thread was read
		const had = messages(topic.folder).length;
		db.update(T).set({ threadId: id }).where(eq(T.folder, topic.folder)).run();
		take(getTopic(topic.folder)!, state);
		return { folder: topic.folder, thread: state.title, copied: messages(topic.folder).length - had };
	})();
}

// ---------- receiving ----------

/** Runs of its thread, or threads, that the app already knows: a message that is looked for is not in one of those. */
function known(m: Message, what: 'runId' | 'threadId'): Set<string | null> {
	const rows = db.select({ v: M[what] }).from(M).where(and(ne(M.id, m.id), what === 'runId' && m.threadId ? eq(M.threadId, m.threadId) : undefined)).all();
	const topics = what === 'threadId' ? db.select({ v: T.threadId }).from(T).all() : [];
	return new Set([...rows, ...topics].map((r) => r.v).filter((v) => v !== null));
}

/** The run a message arrived in and its thread from there on, or runId null when it is not to be found. Only reads. */
async function find(m: Message): Promise<{ runId: string; state: ThreadState } | { runId: null; state?: ThreadState }> {
	if (m.starts && !m.threadId) {
		// never by title: two threads can share one, so it must have been opened with these very words
		const mine = known(m, 'threadId');
		for (const t of (await threadsSince(m.createdAt)).filter((t) => !mine.has(t.threadId))) {
			const hit = await find({ ...m, threadId: t.threadId });
			if (hit.runId) return hit;
		}
		return { runId: null };
	}
	let state: ThreadState | undefined;
	for (const n of LOOK_BACK) {
		state = await readThread(m.threadId!, n);
		const runId = arrivedIn(state, m, known(m, 'runId'));
		if (runId) return { runId, state: { ...state, whole: false, messages: state.messages.slice(state.messages.findIndex((x) => x.runId === runId)) } };
		if (runId === null) break;
	}
	return { runId: null, state };
}

/** The run of a message T3 Code took. When it named none: the one with these words, else the one being worked on, else one that is new here. */
function runOf(m: Message, s: ThreadState): string | null {
	if (m.runId) return m.runId;
	const others = known(m, 'runId');
	return arrivedIn(s, m, others) ?? s.activeRunId ?? (others.has(s.latestRunId) ? null : s.latestRunId);
}

/** Copy what is new in a thread: the answer being waited for, and anything said there from T3 Code itself. */
function take(topic: Topic, s: ThreadState) {
	sqlite.transaction(() => {
		// asked while the read was under way: the thread may have changed, or a message may be on its way with no run yet
		if (getTopic(topic.folder)?.threadId !== s.threadId) return;
		if (messages(topic.folder).some((m) => m.state === 'sending')) return;
		// a message nobody was sure about, which had arrived after all
		for (const m of messages(topic.folder)) {
			if (m.state !== 'uncertain') continue;
			if (m.starts && !m.threadId ? (s.createdAt ?? 0) < m.createdAt : m.threadId !== s.threadId) continue;
			const runId = arrivedIn(s, m, known({ ...m, threadId: s.threadId }, 'runId'));
			if (runId) change(m.id, { state: 'sent', threadId: s.threadId, runId, at: m.at ?? m.createdAt, problem: null });
		}
		const rows = messages(topic.folder);
		const runs = new Map<string, { said?: string; reply?: string }>();
		for (const m of s.messages) {
			if (m.runId && m.runId === s.activeRunId) break; // what follows is not finished, or queued behind it
			if (!m.runId || m.role === 'system') continue;
			const r = runs.get(m.runId) ?? {};
			// the tutor's last message of a turn is its answer; the ones before it are remarks between tool calls
			if (m.role === 'assistant') r.reply = m.text;
			else r.said = r.said === undefined ? m.text : `${r.said}\n\n${m.text}`;
			runs.set(m.runId, r);
		}
		const answer = (runId: string, body: string, at: number | null) => db.insert(M).values({ key: newId('l'), folder: topic.folder, role: 'assistant', body, state: 'done', threadId: s.threadId, runId, at }).run();

		for (const m of rows) {
			if (m.role !== 'user' || m.threadId !== s.threadId || (m.state !== 'sent' && m.state !== 'stopped')) continue;
			const runId = runOf(m, s);
			if (!runId || runId === s.activeRunId) continue;
			const reply = runs.get(runId)?.reply;
			if (reply?.trim()) {
				change(m.id, { state: 'done', runId, problem: null });
				answer(runId, reply, Date.now());
			} else if (m.state === 'sent' && !s.activeRunId && (runId === s.latestRunId || runs.has(runId))) {
				// not while another run is active, which this one may be queued behind, nor before the thread shows it at all
				change(m.id, { state: 'stopped', runId, problem: failureSentence(runId === s.latestRunId ? s.failure : null) });
			}
		}

		const have = new Set(messages(topic.folder).filter((m) => m.threadId === s.threadId).map((m) => m.runId));
		for (const [runId, r] of runs) {
			if (have.has(runId)) continue;
			if (r.said?.trim()) db.insert(M).values({ key: newId('l'), folder: topic.folder, role: 'user', body: r.said.trim(), state: 'done', threadId: s.threadId, runId }).run();
			if (r.reply?.trim()) answer(runId, r.reply, null);
		}
	})();
}

/**
 * A message T3 Code took, whose run is neither at work nor among the last messages: look further back, and if it is
 * nowhere, say so instead of waiting for ever. Comes before those last messages are copied, which were said after it.
 */
async function lookFor(topic: Topic, s: ThreadState) {
	if (s.activeRunId) return; // it may be queued behind that one
	const lost = () =>
		messages(topic.folder).filter((m) => {
			if (m.state !== 'sent' || m.threadId !== s.threadId || (m.at ?? 0) > Date.now() - SETTLE) return false;
			const runId = runOf(m, s);
			return !runId || (runId !== s.latestRunId && !s.messages.some((x) => x.runId === runId));
		});
	for (const m of lost()) {
		const hit = await find(m);
		if (hit.state?.activeRunId && !hit.runId) return;
		sqlite.transaction(() => {
			if (!lost().some((x) => x.id === m.id)) return; // settled meanwhile
			if (hit.runId) {
				change(m.id, { runId: hit.runId });
				take(topic, hit.state);
			} else change(m.id, { state: 'uncertain', problem: 'T3 Code took it, and it can no longer be found in the thread.' });
		})();
	}
}

const reading = new Map<string, Promise<string | null>>();

/** Fetch what is new in a topic's thread. Answers with what is worth telling the owner, or null. */
export function sync(folder: string): Promise<string | null> {
	recover(folder);
	const topic = getTopic(folder);
	if (!topic?.threadId || bridgeProblem()) return Promise.resolve(null);
	// two open pages share one read
	let p = reading.get(folder);
	if (!p) {
		p = readThread(topic.threadId, LOOK)
			.then(async (s) => {
				await lookFor(topic, s);
				take(topic, s);
				return s.needsAnswer ? 'The tutor is waiting for an answer that has to be given in T3 Code. What it says next then appears here.' : null;
			})
			.catch((e) => {
				if (!(e instanceof BridgeError)) console.error('learn: a thread could not be read', e);
				// the answer being waited for cannot come any more
				if (e instanceof BridgeError && e.code === 'no-thread') db.update(M).set({ state: 'stopped', problem: e.message }).where(and(eq(M.folder, folder), eq(M.threadId, topic.threadId!), eq(M.state, 'sent'))).run();
				return sentenceOf(e, 'The conversation could not be updated.');
			})
			.finally(() => reading.delete(folder));
		reading.set(folder, p);
	}
	return p;
}

/** Fetch the answers being waited for, in every topic. */
export async function syncWaiting() {
	const rows = db.selectDistinct({ folder: M.folder }).from(M).where(eq(M.state, 'sent')).all();
	await Promise.all(rows.map((r) => sync(r.folder)));
}

// ---------- showing ----------

const rich = (md: string) => renderMarkdown(md, () => null, true);
const stateOf = (rows: Pick<Message, 'state'>[]) => (rows.some((m) => m.state === 'sent' || m.state === 'sending') ? 'waiting' : rows.some((m) => m.state === 'failed') ? 'unsent' : rows.some((m) => m.state === 'uncertain') ? 'unsure' : 'idle');

/** What was said in a topic, for the record "ww learn save" keeps. Only what is settled: a message still on its way, or not certain to have arrived, comes once it is. */
export function asText(folder: string) {
	const topic = findTopic(folder);
	return {
		folder: topic.folder,
		title: readTopic(topic.folder).progress?.topic || topic.title,
		you: env.displayName || 'Me',
		timeZone: env.timezone,
		messages: messages(topic.folder)
			.filter((m) => m.state === 'done' || m.state === 'stopped')
			.map((m) => ({ key: m.key, role: m.role, text: m.body, at: m.at ?? m.createdAt, exact: m.at !== null }))
	};
}

const page = (md: string | null) => md?.replace(/^(\s*---\r?\n[\s\S]*?\n---[ \t]*(\r?\n|$))?\s*(# .*(\n|$))?/, '').trim() || null;

/** One topic: the conversation, its skill map, where the owner stands and the notes. */
export function view(folder: string) {
	const topic = findTopic(folder);
	recover(topic.folder);
	const files = readTopic(topic.folder);
	const rows = messages(topic.folder);
	let thread: string | null = null;
	return {
		folder: topic.folder,
		title: files.progress?.topic || topic.title,
		attached: !!topic.threadId,
		waiting: stateOf(rows) === 'waiting',
		blocked: cannotSend(),
		problem: files.problem,
		progress: files.progress && { ...files.progress, reached: reached(files.progress) },
		// without the front matter and the title, which the page shows itself
		standingHtml: page(files.standing) && rich(page(files.standing)!),
		notes: files.notes.filter((n) => page(n.text)).map((n) => ({ name: n.name, title: n.name.replace(/^\d+[ .)-]+/, '') || n.name, html: rich(page(n.text)!) })),
		messages: rows.map((m) => {
			const opens = m.starts || (!!m.threadId && !!thread && m.threadId !== thread);
			thread = m.threadId ?? thread;
			return {
				id: m.id,
				role: m.role,
				state: m.state,
				text: m.role === 'user' ? m.body : '',
				html: m.role === 'user' ? '' : rich(m.body),
				problem: m.problem,
				at: m.at ?? (m.state === 'done' ? null : m.createdAt),
				opens // begins a new thread; the page draws a line there
			};
		})
	};
}
export type TopicView = ReturnType<typeof view>;

/** Every topic, the one last worked on first. */
export function listTopics() {
	recover();
	const saved = new Map(db.select().from(T).all().map((t) => [t.folder, t]));
	return [...new Set([...saved.keys(), ...topicFolders()])]
		.map((folder) => {
			const t = saved.get(folder);
			const files = readTopic(folder);
			const p = files.progress;
			const rows = db.select({ state: M.state, at: M.at, createdAt: M.createdAt }).from(M).where(eq(M.folder, folder)).orderBy(desc(M.id)).limit(30).all();
			return {
				folder,
				title: p?.topic || t?.title || folder,
				attached: !!t?.threadId,
				state: stateOf(rows),
				status: p?.status ?? 'active',
				target: p?.target ?? null,
				reached: p?.skills.length ? reached(p) : null,
				current: p?.current ?? null,
				question: p?.question ?? null,
				// a missing folder is said once, above the list
				problem: folderProblem() ? null : files.problem,
				last: Math.max(files.changed ?? 0, t?.createdAt ?? 0, ...rows.map((r) => r.at ?? 0))
			};
		})
		.sort((a, b) => b.last - a.last);
}
export type TopicCard = ReturnType<typeof listTopics>[number];

export const overview = () => ({ on: learnOn(), blocked: cannotSend(), problem: learnOn() ? folderProblem() : null, topics: learnOn() ? listTopics() : [] });

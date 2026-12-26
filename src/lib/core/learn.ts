// Learn, the deterministic part: what the app reads from a topic's Progress.md, the names a topic folder may have, and
// the messages that open a thread. Tested in tests/learn.test.ts.
import { parseDocument } from 'yaml';
import { newId } from './ids';

export const MAX_MESSAGE = 20_000;
const TOP = 5; // the highest level of a skill

export interface Skill {
	name: string;
	level: number;
}

export interface Progress {
	topic: string;
	status: 'active' | 'paused' | 'done';
	target: number;
	updated: string | null;
	skills: Skill[];
	current: string | null;
	question: string | null;
}

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const level = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(TOP, v)) : null);

/**
 * The front matter of a Progress.md, which the tutor writes by hand. What the page cannot do without (a list of named
 * skills with levels) must be there, or the answer is a sentence saying what is wrong; anything else has a default.
 */
export function parseProgress(md: string): Progress | string {
	const block = md.replace(/^\uFEFF/, '').match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)?.[1];
	if (block == null) return 'Progress.md does not start with front matter.';
	let d: any;
	try {
		const doc = parseDocument(block, { logLevel: 'silent' });
		if (doc.errors.length) throw doc.errors[0];
		d = doc.toJS({ maxAliasCount: 0 });
	} catch (e: any) {
		const line = e?.linePos?.[0]?.line;
		return `The front matter of Progress.md is not valid YAML${line ? ` (line ${line + 1})` : ''}.`;
	}
	if (!d || typeof d !== 'object' || Array.isArray(d)) return 'The front matter of Progress.md is not a list of keys.';
	if (d.skills != null && !Array.isArray(d.skills)) return 'In Progress.md, "skills" is not a list.';
	const skills: Skill[] = [];
	for (const s of d.skills ?? []) {
		const [name, at] = [text(s?.name), level(s?.level)];
		if (!name || at == null) return `In Progress.md, skill ${skills.length + 1} needs a name and a level from 0 to ${TOP}.`;
		skills.push({ name, level: at });
	}
	return {
		topic: text(d.topic),
		status: d.status === 'paused' || d.status === 'done' ? d.status : 'active',
		target: level(d.target) || TOP,
		updated: text(d.updated).match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null,
		skills,
		current: text(d.current) || null,
		question: text(d.question) || null
	};
}

/** How far the skills are towards the target, 0 to 100. A level above the target does not make up for one below it. */
export function reached(p: Pick<Progress, 'skills' | 'target'>): number {
	if (!p.skills.length) return 0;
	return Math.round((100 * p.skills.reduce((s, x) => s + Math.min(x.level, p.target), 0)) / (p.target * p.skills.length));
}

/** Whether a name can be a topic's folder: one plain folder, directly in the learning folder and not hidden. */
export const isFolder = (name: unknown): name is string => typeof name === 'string' && name.length > 0 && name.length <= 100 && !/^\.|[\\/\p{Cc}]/u.test(name) && name === name.trim();

/** The folder a new topic is kept in: its title without the characters file systems and note apps refuse. */
export function folderFor(title: string): string {
	return title.normalize('NFC').replace(/[\\/:*?"<>|#^[\]\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '').slice(0, 80).replace(/[. ]+$/, '');
}

/** The first message of a new topic. */
export const newTopicMessage = (title: string, want: string, folder: string) => [`New topic: ${title}`, want && `What I want from it: ${want}`, `Keep it in the folder "${folder}".`].filter(Boolean).join('\n\n');

/** The first message of a new thread on a topic that already has its files, with what the owner wants to say in it, if anything. */
export const carryOnMessage = (folder: string, say = '') => [`Topic folder: "${folder}", continued here from an earlier thread. Start by opening Progress.md and Notes.md in it${say ? '.' : ', and ask the open question again.'}`, say].filter(Boolean).join('\n\n');

/** Text selected in a reply, added to what is already in the composer as a quote with room to write below it. */
export function withQuote(draft: string, selected: string): string {
	const lines = selected.replace(/\r/g, '').split('\n').map((l) => l.trim()).join('\n').replace(/\n{2,}/g, '\n').trim();
	if (!lines) return draft;
	return `${draft.trim() ? `${draft.trimEnd()}\n\n` : ''}${lines.split('\n').map((l) => `> ${l}`).join('\n')}\n\n`;
}

/** A message of the owner's in pieces, so quoted lines can be shown as quotes. */
export function pieces(body: string): { quote: boolean; text: string }[] {
	const out: { quote: boolean; text: string }[] = [];
	for (const l of body.split('\n')) {
		const quote = /^>/.test(l);
		const t = quote ? l.replace(/^> ?/, '') : l;
		const last = out.at(-1);
		if (last?.quote === quote) last.text += `\n${t}`;
		else out.push({ quote, text: t });
	}
	return out.map((p) => ({ ...p, text: p.text.replace(/^\n+|\s+$/g, '') })).filter((p) => p.text);
}

/** What is in the composer. The key names the message when it is sent, so the same words sent twice are one message. */
export interface Draft {
	text: string;
	key: string;
	posted?: { text: string; key: string }; // what was last sent without the page learning whether it was saved
}

/** The draft after a change. Other words are another message and get another key; going back to what was posted gives back its key. */
export function draftOf(was: Draft, text: string): Draft {
	const [now, before] = [text.trim(), was.text.trim()];
	const key = !now ? '' : was.posted?.text === now ? was.posted.key : now === before && was.key ? was.key : newId('s');
	return { ...was, text, key };
}

/** A draft from the browser's storage, whatever is in there. One with text always has a key. */
export function readDraft(raw: string | null): Draft {
	let d: any;
	try {
		d = JSON.parse(raw ?? 'null');
	} catch {
		// not a draft
	}
	const str = (v: unknown) => (typeof v === 'string' ? v : '');
	const posted = str(d?.posted?.text) && str(d?.posted?.key) ? { text: str(d.posted.text), key: str(d.posted.key) } : undefined;
	return draftOf({ text: str(d?.text), key: str(d?.key), posted }, str(d?.text));
}

/**
 * The run in which a message arrived, for one that may or may not have. T3 Code gives messages no id the app could look
 * for, so this goes by the exact words, said after the run the thread ended with before they were sent ("" when it had
 * none), in a run the app does not know. Null: not there. Undefined: these messages do not go back far enough to tell.
 */
export function arrivedIn(s: { whole: boolean; messages: { role: string; runId: string | null; text: string }[] }, m: { body: string; runId: string | null; afterRun: string | null }, known: Set<string | null>): string | null | undefined {
	if (m.runId) return s.messages.some((x) => x.runId === m.runId) ? m.runId : s.whole ? null : undefined;
	const at = s.messages.findLastIndex((x) => x.runId === m.afterRun);
	if (at < 0 && s.whole && m.afterRun !== '') return null; // the run it came after is gone from the thread, so the order cannot be told
	const hit = s.messages.slice(at + 1).find((x) => x.role === 'user' && x.runId && !known.has(x.runId) && x.text.trim() === m.body);
	return hit?.runId ?? (at < 0 && !s.whole ? undefined : null);
}

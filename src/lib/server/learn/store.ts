// The learning folder, read only: one folder per topic, with the Progress.md, the Notes.md and the pages in Notes/ the
// tutor keeps in it. Nothing else in it is opened, and a symlink is never followed.
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { env } from '../env';
import { isFolder, parseProgress, type Progress } from '$lib/core/learn';

const MAX_BYTES = 1_000_000;
const MAX_PAGES = 60; // pages of notes shown for one topic

export interface TopicFiles {
	progress: Progress | null;
	standing: string | null; // the whole of Progress.md: under its front matter it says where the owner stands
	notes: { name: string; text: string }[]; // Notes.md, then the pages in Notes/ in order of name
	changed: number | null; // when any of them was last written
	problem: string | null; // why something could not be shown, for the owner
}

/** Why the folder cannot be read, or null when it can. */
export function folderProblem(): string | null {
	if (!env.learnDir) return 'The learning folder is not set (WS_LEARN_DIR), so the skill map and the notes cannot be shown.';
	try {
		readdirSync(env.learnDir);
		return null;
	} catch {
		return 'The learning folder cannot be read. Check that WS_LEARN_DIR names a folder that exists and is mounted into the container.';
	}
}

/** One of a topic's files, or null when it is not there. */
function read(folder: string, name: 'Progress.md' | 'Notes.md' | `Notes/${string}`): { text: string; changed: number } | null {
	let fd: number | undefined;
	try {
		const path = join(realpathSync(env.learnDir), folder, name);
		if (realpathSync(dirname(path)) !== dirname(path)) return null; // the topic's folder, or the one with its notes, is a link to somewhere else
		fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		const s = fstatSync(fd);
		if (!s.isFile()) return null;
		if (s.size > MAX_BYTES) throw new Error(`${name} is too large to show.`);
		return { text: readFileSync(fd, 'utf8'), changed: s.mtimeMs };
	} catch (e: any) {
		if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR' || e?.code === 'ELOOP') return null;
		throw new Error(e?.code ? `${name} cannot be read (${e.code}).` : e.message);
	} finally {
		if (fd !== undefined) closeSync(fd);
	}
}

/** The pages in a topic's Notes folder, by name. */
function notePages(folder: string): string[] {
	try {
		const dir = join(realpathSync(env.learnDir), folder, 'Notes');
		if (realpathSync(dir) !== dir) return []; // a link to somewhere else
		return readdirSync(dir, { withFileTypes: true })
			.filter((d) => d.isFile() && isFolder(d.name) && d.name.endsWith('.md'))
			.map((d) => d.name)
			.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
			.slice(0, MAX_PAGES);
	} catch (e: any) {
		if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return [];
		throw new Error(`Notes cannot be read (${e?.code ?? 'unknown'}).`);
	}
}

export function readTopic(folder: string): TopicFiles {
	const none = { progress: null, standing: null, notes: [], changed: null };
	const problem = folderProblem();
	if (problem) return { ...none, problem };
	if (!isFolder(folder)) return { ...none, problem: 'That is not a topic folder.' };
	try {
		const p = read(folder, 'Progress.md');
		const one = read(folder, 'Notes.md');
		const notes = one ? [{ name: 'Notes', ...one }] : [];
		for (const f of notePages(folder)) {
			const n = read(folder, `Notes/${f}`);
			if (n) notes.push({ name: f.slice(0, -3), ...n });
		}
		const parsed = p && parseProgress(p.text);
		return {
			progress: parsed && typeof parsed === 'object' ? parsed : null,
			standing: p?.text ?? null,
			notes: notes.map(({ name, text }) => ({ name, text })),
			changed: Math.max(p?.changed ?? 0, ...notes.map((n) => n.changed)) || null,
			problem: typeof parsed === 'string' ? parsed : null
		};
	} catch (e) {
		return { ...none, problem: (e as Error).message };
	}
}

/** The folders that hold a topic: those with a Progress.md. */
export function topicFolders(): string[] {
	if (folderProblem()) return [];
	return readdirSync(env.learnDir, { withFileTypes: true })
		.filter((d) => d.isDirectory() && isFolder(d.name))
		.map((d) => d.name)
		.filter((name) => {
			try {
				return !!read(name, 'Progress.md');
			} catch {
				return true; // it is there and cannot be read: listed, with the reason
			}
		});
}

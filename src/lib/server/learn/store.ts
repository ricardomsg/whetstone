// The learning folder, read only: one folder per topic, with the Progress.md and Notes.md the tutor keeps in it.
// Nothing outside those two files is opened, and a symlink is never followed.
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { env } from '../env';
import { isFolder, parseProgress, type Progress } from '$lib/core/learn';

const MAX_BYTES = 1_000_000;

export interface TopicFiles {
	progress: Progress | null;
	notes: string | null;
	changed: number | null; // when either file was last written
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

/** One of a topic's two files, or null when it is not there. */
function read(folder: string, name: 'Progress.md' | 'Notes.md'): { text: string; changed: number } | null {
	let fd: number | undefined;
	try {
		const path = join(realpathSync(env.learnDir), folder, name);
		if (realpathSync(dirname(path)) !== dirname(path)) return null; // the topic's folder is a link to somewhere else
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

export function readTopic(folder: string): TopicFiles {
	const none = { progress: null, notes: null, changed: null };
	const problem = folderProblem();
	if (problem) return { ...none, problem };
	if (!isFolder(folder)) return { ...none, problem: 'That is not a topic folder.' };
	try {
		const [p, n] = [read(folder, 'Progress.md'), read(folder, 'Notes.md')];
		const parsed = p && parseProgress(p.text);
		return {
			progress: parsed && typeof parsed === 'object' ? parsed : null,
			notes: n?.text ?? null,
			changed: Math.max(p?.changed ?? 0, n?.changed ?? 0) || null,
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

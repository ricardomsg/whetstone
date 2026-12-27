// The word-for-word record of Learn: "ww learn save FOLDER" writes each topic's conversation into the learning folder,
// FOLDER/<topic>/Conversations/<date> <topic>.md, one page per day. The app itself only reads that folder.
//
// It only ever adds. Every message carries its key in a comment that note apps hide (%%said:KEY%%), a message whose key
// is on any page of the topic is left alone, and a new one goes at the end of its day's page. A page that exists is
// only ever appended to, never written anew: so what the owner or file sync puts on it stays, also at that very moment,
// and an app that lost its messages cannot empty the record.
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SAID = /^%%said:([\w-]+)%%$/gm;

const plain = (name) => typeof name === 'string' && name.length > 0 && name.length <= 100 && !/^\.|[\\/\p{Cc}]/u.test(name) && name === name.trim();
const isFolder = (path) => !!lstatSync(path, { throwIfNoEntry: false })?.isDirectory(); // false for a link to one

/** The day and the time of a moment, in the app's time zone. */
export function moment(at, timeZone) {
	const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value]));
	return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** One message as it stands on a page. A copied message has no time of its own, so none is given. */
export function entry(m, you, timeZone) {
	return `## ${m.role === 'user' ? you : 'Tutor'}${m.exact ? ` · ${moment(m.at, timeZone).time}` : ''}\n%%said:${m.key}%%\n\n${m.text.trim()}\n`;
}

const opening = (t, day) => `---\ntopic: ${JSON.stringify(t.title)}\ndate: ${day}\nsaved_by: whetstone\n---\n\n# ${t.title}: conversation of ${day}\n\n> [!info] Saved word for word by Whetstone. The parts headed "Tutor" are AI-written.\n`;

const keysOn = (text) => [...text.matchAll(SAID)].map((x) => x[1]);

/** Put messages at the end of a page, which is made when it is not there. Answers whether anything was added. */
function add(dir, name, first, messages, entryOf) {
	// asked again here, since the folder may have been swapped for a link after the first look
	if (!isFolder(dir) || realpathSync(dir) !== join(realpathSync(join(dir, '..')), 'Conversations')) throw new Error(`${dir} is not a folder.`);
	const fd = openSync(join(dir, name), constants.O_RDWR | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o644);
	try {
		const there = readFileSync(fd, 'utf8');
		const have = new Set(keysOn(there));
		const fresh = messages.filter((m) => !have.has(m.key));
		if (!fresh.length) return false;
		const gap = !there ? first : there.endsWith('\n\n') ? '' : there.endsWith('\n') ? '\n' : '\n\n';
		writeFileSync(fd, gap + fresh.map(entryOf).join('\n'));
		return true;
	} finally {
		closeSync(fd);
	}
}

/**
 * Add what is new in a topic's conversation to its pages. Answers with the names of the pages written, or null when the
 * tutor has not made the topic's folder yet.
 */
export function saveTopic(root, t) {
	if (!plain(t.folder)) throw new Error('That is not a topic folder.');
	const topic = join(root, t.folder);
	if (!isFolder(topic)) return null;
	const dir = join(topic, 'Conversations');
	if (existsSync(dir) && !isFolder(dir)) throw new Error(`${dir} is not a folder.`);
	const saved = new Set();
	if (existsSync(dir)) for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isFile() && d.name.endsWith('.md') && !d.name.startsWith('.')) for (const key of keysOn(readFileSync(join(dir, d.name), 'utf8'))) saved.add(key);

	const days = new Map();
	for (const m of t.messages) {
		if (saved.has(m.key) || !m.text.trim()) continue;
		const { day } = moment(m.at, t.timeZone);
		days.set(day, [...(days.get(day) ?? []), m]);
	}
	if (days.size) mkdirSync(dir, { recursive: true });
	return [...days].map(([day, messages]) => [`${day} ${t.folder}.md`, day, messages]).filter(([name, day, messages]) => add(dir, name, `${opening(t, day)}\n`, messages, (m) => entry(m, t.you, t.timeZone))).map(([name]) => name);
}

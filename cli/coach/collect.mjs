#!/usr/bin/env node
// Collects one day of the owner's own words for the nightly coach, on the owner's machine.
//
//   node cli/coach/collect.mjs [--day YYYY-MM-DD | --today] [--counts]
//
// A day runs from 05:00 to 05:00, like the journal; without --day it is the last day that ended,
// and --today is the one still running.
// Reads ~/.config/whetstone/coach.json (or WS_COACH_CONFIG), which stays outside the repository:
//   { "out": "<folder>", "host": "<name>", "timezone": "<the app's TZ>", "keepDays": 14,
//     "sources": [ { "type": "journal" | "voice" | "posts", "dir": "<folder>" },
//                  { "type": "t3", "db": "<T3 Code state database>" },
//                  { "type": "prompts", "dir": "<folder of prompt files>", "lateDays": 7 } ] }
// Prompt files can arrive days late, so inputs of the last lateDays that no earlier file of this machine holds are taken too.
// Writes <out>/<day>.<host>.json, readable by its owner only. That file is everything the coach can send:
// the app never sees the sources. --counts prints how much was kept and dropped and writes nothing; no text is ever printed.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir, hostname } from 'node:os';
import { basename, join } from 'node:path';
import { posts, promptFile, typedMessage, voiceEntry, writtenEntry } from './extract.mjs';

const args = process.argv.slice(2);
const cfgPath = process.env.WS_COACH_CONFIG ?? join(homedir(), '.config/whetstone/coach.json');
if (!existsSync(cfgPath)) {
	console.error(`No coach configuration at ${cfgPath}`);
	process.exit(1);
}
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
if (cfg.timezone) process.env.TZ = cfg.timezone; // the app's TZ, so both agree on what a day is
const host = (cfg.host ?? hostname()).replace(/[^\w-]/g, '');

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const i = args.indexOf('--day');
let day = i >= 0 ? args[i + 1] : null;
if (!day) {
	const n = new Date();
	day = iso(new Date(n.getFullYear(), n.getMonth(), n.getDate() - (n.getHours() < 5 ? 2 : 1) + (args.includes('--today') ? 1 : 0), 12));
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('--day needs YYYY-MM-DD');
// Built from calendar fields in local time, so a daylight-saving change does not move the boundary.
const [y, m, dd] = day.split('-').map(Number);
const from = new Date(y, m - 1, dd, 5).getTime();
const to = new Date(y, m - 1, dd + 1, 5).getTime();

/** Real files only: a link could point anywhere. */
function files(dir, out = []) {
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		if (e.name.startsWith('.')) continue;
		const p = join(dir, e.name);
		if (e.isDirectory()) files(p, out);
		else if (e.isFile() && e.name.endsWith('.md')) out.push(p);
	}
	return out;
}

const items = [];
const dropped = {};
const drop = (why) => (dropped[why] = (dropped[why] ?? 0) + 1);
const seen = new Set();
function keep(source, text, { id, c } = {}) {
	// inside a conversation, saying a thing again is the clearest sign it was not understood: never a duplicate there
	const key = text.toLowerCase().replace(/\s+/g, ' ');
	if (!text || (!c && seen.has(key))) return;
	if (!c) seen.add(key);
	items.push({ source, text, ...(id ? { id } : {}), ...(c ? { c, ...(gaps.delete(c) ? { gap: true } : {}) } : {}) });
}
/** Which conversation a message belongs to, as a label that says nothing about it: the order inside one shows what had to be said again. */
const gaps = new Set(); // conversations whose last message was left out, so the next one is not taken for an answer to the one before
const conversation = (k) => createHash('sha256').update(`${host}|${k}`).digest('hex').slice(0, 12);

const failed = [];
for (const s of cfg.sources) try {
	if (s.type === 'journal' || s.type === 'voice' || s.type === 'posts') {
		const read = { journal: writtenEntry, voice: voiceEntry, posts }[s.type];
		// Entries sit at <dir>/<yyyy>/<yy.mm>/<day>.md. Only that exact name: "2026-01-02 - Conversation with ….md" is not an entry.
		// Voice journals may also lie flat in their folder.
		const dated = [join(s.dir, day.slice(0, 4), `${day.slice(2, 4)}.${day.slice(5, 7)}`, `${day}.md`), ...(s.type === 'voice' ? [join(s.dir, `${day}.md`)] : [])];
		readdirSync(s.dir); // a missing folder is a failed source, not an empty one
		const found = s.type === 'posts' ? files(s.dir).filter((f) => basename(f) === `${day}.md`) : dated.filter((f) => existsSync(f) && lstatSync(f).isFile());
		for (const f of found) keep(s.type, read(readFileSync(f, 'utf8')));
	} else if (s.type === 't3') {
		const { DatabaseSync } = await import('node:sqlite');
		const db = new DatabaseSync(s.db, { readOnly: true });
		// T3 records who created each message and through what. Only a person at the web or mobile client counts:
		// "server" holds imported history, and agents, schedules and delegated work are marked as such.
		const rows = db
			.prepare(
				`SELECT thread_id, payload_json FROM orchestration_v2_projection_messages
				 WHERE role = 'user' AND created_at >= ? AND created_at < ?
				   AND json_extract(payload_json, '$.createdBy') = 'user'
				   AND json_extract(payload_json, '$.creationSource') IN ('web', 'mobile')
				   AND json_extract(payload_json, '$.senderThreadId') IS NULL
				   AND json_extract(payload_json, '$.scheduledTaskId') IS NULL
				   AND json_extract(payload_json, '$.notification') IS NULL
				 ORDER BY created_at`
			)
			.all(new Date(from).toISOString(), new Date(to).toISOString());
		db.close();
		for (const r of rows) {
			const msg = typedMessage(JSON.parse(r.payload_json).text ?? '');
			const c = conversation(r.thread_id);
			if (msg.correction) keep('message', msg.correction, { c });
			else if (msg.drop) (drop(msg.drop), gaps.add(c));
			else keep('message', msg.text, { c });
		}
	} else if (s.type === 'prompts') {
		const earlier = new Set();
		for (const f of existsSync(cfg.out) ? readdirSync(cfg.out) : []) {
			if (!/^\d{4}-\d{2}-\d{2}\.[\w-]+\.json$/.test(f) || !f.endsWith(`.${host}.json`) || f.slice(0, 10) >= day) continue;
			for (const it of JSON.parse(readFileSync(join(cfg.out, f), 'utf8')).items ?? []) if (it.id) earlier.add(it.id);
		}
		// never further back than the files that remember what was taken are kept
		const since = from - Math.min(s.lateDays ?? 0, (cfg.keepDays ?? 14) - 1) * 86_400_000;
		for (const f of files(s.dir))
			for (const p of promptFile(readFileSync(f, 'utf8')).sort((a, b) => a.at - b.at)) {
				if (p.at < since || p.at >= to || earlier.has(p.id)) continue;
				const msg = typedMessage(p.raw);
				const c = conversation(f); // one file is one session
				const source = p.at >= from ? 'message' : 'late';
				if (msg.correction) keep(source, msg.correction, { id: p.id, c });
				else if (msg.drop) (drop(msg.drop), gaps.add(c));
				else keep(source, msg.text, { id: p.id, c });
			}
	} else throw new Error('unknown source type');
} catch (e) {
	// one source that cannot be read never costs the others; the run still ends as failed, so the timer reports it
	failed.push(s.type);
	console.error(`${s.type}: ${e.code ?? e.message}`);
}

const count = {};
for (const it of items) count[it.source] = { n: (count[it.source]?.n ?? 0) + 1, chars: (count[it.source]?.chars ?? 0) + it.text.length };
console.log(JSON.stringify({ day, kept: count, dropped, failed }));
if (!args.includes('--counts')) {
	mkdirSync(cfg.out, { recursive: true, mode: 0o700 });
	const p = join(cfg.out, `${day}.${host}.json`);
	writeFileSync(p + '.tmp', JSON.stringify({ day, host, items, dropped, failed }), { mode: 0o600 });
	chmodSync(p + '.tmp', 0o600);
	renameSync(p + '.tmp', p);
	const old = Date.now() - (cfg.keepDays ?? 14) * 86_400_000;
	for (const f of readdirSync(cfg.out)) if (/^\d{4}-\d{2}-\d{2}\./.test(f) && statSync(join(cfg.out, f)).mtimeMs < old) rmSync(join(cfg.out, f));
}
process.exitCode = failed.length ? 1 : 0;

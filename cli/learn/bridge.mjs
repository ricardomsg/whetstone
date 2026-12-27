#!/usr/bin/env node
// The learn bridge: a small HTTP server on the host that lets the app in its container hold a conversation with the
// tutor in T3 Code, whose command-line tool lives on the host. It does four things, for one T3 Code project only:
//
//   POST /threads   { key, title, text }    start a thread               -> { threadId, runId }
//   POST /messages  { key, thread, text }   send a message to one        -> { threadId, runId }
//   GET  /thread?id=…&messages=N            its state and last messages
//   GET  /threads?since=MS                  the threads made since then
//
// Every call carries the bearer token. The command, the project and the model come from the configuration, never from
// a request, and nothing goes through a shell. A thread of any other project is refused.
//
// T3 Code's command takes no key that would make a repeated message one message. So the bridge does not promise that a
// message is sent once: it promises to say when it knows that one was not. An error carries "undelivered" only then; any
// other error means the message may have arrived. The bridge never sends anything again by itself. While it runs it does
// remember the messages it handed over, and answers a call that repeats a key with the first one's result.
//
// An error is a code from this file, never what the command printed: that can hold paths, addresses and message text.
//
//   node cli/learn/bridge.mjs [file.env]        settings: see cli/learn/bridge.env.example

import { execFile } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { chmodSync, lstatSync, readdirSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BODY = 128 * 1024;
const MAX_TEXT = 24_000;
const CLI_TIMEOUT = 60_000;
const MAX_LOOK = 1000; // messages of a thread that one call reads at most
const ENDED = new Set(['idle', 'completed', 'failed', 'cancelled', 'interrupted', 'rolled_back']);

/** An answer that is an error: its status and a code, which the app has a sentence for. Undelivered: no message left the bridge, or T3 Code did not take it. */
class Refusal extends Error {
	constructor(status, code, undelivered = true) {
		super(code);
		Object.assign(this, { status, code, undelivered });
	}
}

// What the command prints when it fails, for the failures that are known. With the ones marked false, and with any text
// that is not here, the message may have arrived. Each must be how the output begins: an error may repeat the message
// itself, and what the owner wrote must never decide whether it arrived.
const SAID = [
	[/^\s*Could not reach the T3 Code server/i, 503, 't3-unreachable', false], // also said when the connection breaks half way
	[/^\s*No running T3 Code server (found|uses)/i, 503, 't3-down', true],
	[/^\s*(Thread \S+ is no longer available\.|'[^'\n]*' is not a thread id\.)/i, 404, 'no-thread', true],
	[/^\s*(This thread|Thread \S+) is waiting on (a|\d+) questions?/i, 409, 't3-question', true],
	[/^\s*No T3 Code project matches '/i, 502, 'no-project', true],
	[/^\s*This T3 Code server has no \S+ tool/i, 502, 't3-old', true]
];

// Why a run failed, in the same way.
const FAILED = [
	[/overloaded|at capacity|\b529\b/i, 'overloaded'],
	[/(usage|rate|session|weekly) limit|too many requests|quota|credit|\b429\b/i, 'limit'],
	[/log ?in|sign ?in|authenticat|credential|\b401\b/i, 'sign-in']
];

/** Check the settings, all at once, so a mistake stops the bridge at the start and not at the first message. */
export function readConfig(e) {
	const wrong = [];
	const need = (k, re, why) => {
		const v = (e[k] ?? '').trim();
		if (!re.test(v)) wrong.push(`${k} ${why}`);
		return v;
	};
	const listen = need('WS_LEARN_LISTEN', /^(unix:\/.+|(127\.0\.0\.1|localhost|\[::1\]):\d{1,5})$/, 'must be unix:/absolute/path.sock, or 127.0.0.1:port for an app on this machine outside a container');
	if (Buffer.byteLength(listen) > 5 + 107) wrong.push('WS_LEARN_LISTEN has a socket path longer than the 107 bytes the system allows');
	const token = need('WS_LEARN_TOKEN', /^\S{32,}$/, 'must be at least 32 characters');
	const project = need('WS_LEARN_PROJECT', /^[A-Za-z0-9][\w-]{7,99}$/, 'must be the id of a T3 Code project');
	const cli = need('WS_LEARN_T3', /^\/[^\0]+$/, 'must be the absolute path of the t3 command; one folder in it may be *, for the newest version');
	const provider = need('WS_LEARN_PROVIDER', /^[A-Za-z0-9][\w.-]*$/, 'must be a provider of T3 Code');
	const model = need('WS_LEARN_MODEL', /^[A-Za-z0-9][\w./:-]*$/, 'must be a model id');
	const effort = need('WS_LEARN_EFFORT', /^[a-z]*$/, 'must be a word such as medium, or empty');
	if (wrong.length) throw new Error(`The learn bridge cannot start:\n- ${wrong.join('\n- ')}`);
	return { listen, token, project, cli, provider, model, effort };
}

/** The command to run now. T3 Code keeps each version in its own folder and removes old ones, so "*" is looked up on every call. */
export function resolveCli(path) {
	const parts = path.split('/');
	const at = parts.indexOf('*');
	if (at < 0) return path;
	const [head, tail] = [parts.slice(0, at).join('/'), parts.slice(at + 1).join('/')];
	let newest = null;
	try {
		for (const d of readdirSync(head)) {
			const p = join(head, d, tail);
			const s = statSync(p, { throwIfNoEntry: false });
			if (s?.isFile() && (!newest || s.mtimeMs > newest.at)) newest = { p, at: s.mtimeMs };
		}
	} catch {
		// the folder is missing: the same answer as no version in it
	}
	if (!newest) throw new Refusal(503, 'no-cli');
	return newest.p;
}

const THREAD = /^[A-Za-z0-9][\w:%.-]{2,300}$/; // so an id can never be read as a flag

export function createBridge(cfg) {
	const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('WS_LEARN_')));
	const secret = createHash('sha256').update(cfg.token).digest();
	const authorised = (header) => timingSafeEqual(createHash('sha256').update((header ?? '').replace(/^Bearer /i, '')).digest(), secret);

	/** Run one t3 command and read its JSON. The text goes in on stdin, never on the command line. */
	function t3(args, stdin) {
		const cli = resolveCli(cfg.cli);
		return new Promise((done, fail) => {
			const child = execFile(cli, ['thread', ...args], { env, cwd: homedir(), timeout: CLI_TIMEOUT, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
				if (!err) {
					try {
						return done(JSON.parse(stdout));
					} catch {
						return fail(new Refusal(502, 't3-answer', false));
					}
				}
				// the log says which command failed and how, never what was said
				console.error(`t3 thread ${args[0]} failed: ${err.killed ? 'timed out' : (err.code ?? err.signal)}`);
				if (err.code === 'ENOENT' || err.code === 'EACCES') return fail(new Refusal(503, 'no-cli'));
				if (err.killed) return fail(new Refusal(504, 't3-slow', false));
				const [, status, code, undelivered] = SAID.find(([re]) => re.test(stderr)) ?? [null, 502, 't3-failed', false];
				fail(new Refusal(status, code, undelivered));
			});
			child.stdin.on('error', () => {}); // a command that ends before reading its input has already failed above
			child.stdin.end(stdin ?? '');
		});
	}

	/** A thread's state and last messages. Every use of a thread id passes here first, so another project's is always refused. */
	async function show(id, messages) {
		if (typeof id !== 'string' || !THREAD.test(id)) throw new Refusal(400, 'bad-thread');
		const r = await t3(['show', '--messages', String(messages), '--json', id]);
		const t = r?.thread;
		if (!t || !Array.isArray(r.messages)) throw new Refusal(502, 't3-answer');
		if (t.projectId !== cfg.project) throw new Refusal(403, 'other-project');
		return {
			threadId: t.threadId,
			title: String(t.title ?? ''),
			createdAt: Date.parse(t.createdAt) || null,
			latestRunId: t.latestRunId ?? null,
			// the run still being worked on, if any
			activeRunId: t.activeRunId ?? (ENDED.has(t.status) ? null : (t.latestRunId ?? null)),
			needsAnswer: t.pendingRequestCount > 0,
			failure: typeof r.error === 'string' && r.error ? (FAILED.find(([re]) => re.test(r.error))?.[1] ?? 'other') : null,
			whole: r.messages.length < messages, // nothing was said before these
			messages: r.messages.filter((m) => typeof m?.text === 'string').map((m) => ({ role: m.role, runId: m.runId ?? null, text: m.text }))
		};
	}

	/** The project's threads made since a moment. */
	async function threads(since) {
		const r = await t3(['list', '--project', cfg.project, '--json']);
		if (!Array.isArray(r)) throw new Refusal(502, 't3-answer');
		return { threads: r.filter((t) => t?.projectId === cfg.project && Date.parse(t.createdAt) >= since).map((t) => ({ threadId: t.threadId, createdAt: Date.parse(t.createdAt) })) };
	}

	/** What the command said once T3 Code had the message. It names no run when the message answered a question the tutor had asked with buttons. */
	async function delivered(threadId, runId) {
		// the message is there, so not learning its run is no failure
		const s = runId ? null : await show(threadId, 1).catch(() => null);
		return { threadId, runId: runId ?? s?.activeRunId ?? s?.latestRunId ?? null };
	}

	async function start({ title, text }) {
		// "--title=" keeps a title that begins with a dash from being read as a flag
		const r = await t3(['start', `--title=${title}`, '--provider', cfg.provider, '--model', cfg.model, ...(cfg.effort ? ['--option', `effort=${cfg.effort}`] : []), '--json', cfg.project, '-'], text);
		if (typeof r?.threadId !== 'string') throw new Refusal(502, 't3-answer', false);
		return delivered(r.threadId, r.runId);
	}

	async function send({ thread, text }) {
		// a failure here comes before the message is handed over, whatever it was
		await show(thread, 1).catch((e) => {
			throw e instanceof Refusal ? new Refusal(e.status, e.code) : e;
		});
		const r = await t3(['send', '--json', thread, '-'], text);
		return delivered(thread, r?.runId);
	}

	/** The same key is one message: a call that repeats it while the bridge runs shares the first one's result. A failure is forgotten, so the owner can send it again. */
	const sent = new Map();
	function once(key, work) {
		if (!sent.has(key)) {
			if (sent.size >= 1000) sent.delete(sent.keys().next().value);
			const p = work();
			sent.set(key, p);
			p.catch(() => sent.delete(key));
		}
		return sent.get(key);
	}

	function message(b, what) {
		const text = typeof b?.text === 'string' ? b.text.trim() : '';
		if (typeof b?.key !== 'string' || !/^[\w:-]{4,120}$/.test(b.key)) throw new Refusal(400, 'bad-request');
		if (!text || text.length > MAX_TEXT) throw new Refusal(400, 'bad-request');
		return { key: `${what}:${b.key}`, text };
	}

	async function body(req) {
		const parts = [];
		let size = 0;
		for await (const c of req) {
			size += c.length;
			if (size > MAX_BODY) throw new Refusal(413, 'too-large');
			parts.push(c);
		}
		try {
			return JSON.parse(Buffer.concat(parts).toString('utf8'));
		} catch {
			throw new Refusal(400, 'bad-request');
		}
	}

	async function answer(req) {
		if (!authorised(req.headers.authorization)) throw new Refusal(401, 'token');
		const url = new URL(req.url, 'http://bridge');
		switch (`${req.method} ${url.pathname}`) {
			case 'POST /threads': {
				const b = await body(req);
				const m = message(b, 'start');
				const title = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
				if (!title) throw new Refusal(400, 'bad-request');
				return once(m.key, () => start({ ...m, title }));
			}
			case 'POST /messages': {
				const b = await body(req);
				const m = message(b, 'send');
				return once(m.key, () => send({ ...m, thread: b.thread }));
			}
			case 'GET /thread':
				return show(url.searchParams.get('id'), Math.min(MAX_LOOK, Math.max(1, Math.trunc(Number(url.searchParams.get('messages'))) || 20)));
			case 'GET /threads':
				return threads(Number(url.searchParams.get('since')) || 0);
			default:
				throw new Refusal(404, 'bad-request');
		}
	}

	const server = createServer((req, res) => {
		const reply = (status, data) => {
			res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...(req.complete ? {} : { connection: 'close' }) });
			res.end(JSON.stringify(data));
		};
		answer(req).then(
			(data) => reply(200, data),
			(e) => {
				if (!(e instanceof Refusal)) console.error('learn bridge:', e?.message);
				reply(e instanceof Refusal ? e.status : 500, e instanceof Refusal ? { code: e.code, undelivered: e.undelivered } : { code: 'bridge', undelivered: false });
			}
		);
	});
	server.headersTimeout = 10_000;
	server.requestTimeout = 20_000;
	return server;
}

/** Listen on a socket only this user can open, or on the loopback address. A socket left by a bridge that died is replaced; one in use is not. */
export async function listen(server, where) {
	const ready = (...args) => new Promise((ok, no) => server.once('error', no).listen(...args, () => ok(server)));
	if (!where.startsWith('unix:')) {
		const at = where.lastIndexOf(':');
		return ready(Number(where.slice(at + 1)), where.slice(0, at).replace(/^\[|\]$/g, ''));
	}
	const path = where.slice(5);
	if (!isAbsolute(path)) throw new Error('The socket needs an absolute path.');
	const there = lstatSync(path, { throwIfNoEntry: false });
	if (there) {
		if (!there.isSocket()) throw new Error(`${path} exists and is not a socket.`);
		const live = await new Promise((r) => {
			const c = connect(path, () => (c.destroy(), r(true))).on('error', () => r(false));
		});
		if (live) throw new Error(`Another bridge is listening on ${path}.`);
		unlinkSync(path);
	}
	const mask = process.umask(0o177); // from the first moment, not only after chmod
	try {
		await ready(path);
	} finally {
		process.umask(mask);
	}
	chmodSync(path, 0o600);
	return server;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		if (process.argv[2]) process.loadEnvFile(process.argv[2]);
		const cfg = readConfig(process.env);
		const server = await listen(createBridge(cfg), cfg.listen);
		console.log(`The learn bridge listens on ${cfg.listen}.`);
		for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => (server.close(() => process.exit(0)), server.closeIdleConnections()));
	} catch (e) {
		console.error(e.message);
		process.exit(1);
	}
}

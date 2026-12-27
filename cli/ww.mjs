#!/usr/bin/env node
// ww — Whetstone from the terminal. Zero dependencies (Node 22+).
// Config: WS_URL and WS_API_TOKEN from the environment, or ~/.config/whetstone/cli.env.
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';

const cfgPath = join(homedir(), '.config/whetstone/cli.env');
if (existsSync(cfgPath)) process.loadEnvFile(cfgPath);
const URL_ = (process.env.WS_URL ?? '').replace(/\/$/, '');
const TOKEN = process.env.WS_API_TOKEN ?? '';

const HELP = `ww — Whetstone CLI

  ww note ["stopped at"] ["next action"] [--risks "…"] [--waiting "…"] [--session ID] [--title T]
        Ready-to-resume note for the Claude Code session in this directory (asks for missing fields).
  ww resume [on|off|status]   Show the resume-drill link for this directory, or switch drills on/off.
  ww tot "meaning" [--word W] [--pt] [--came "interlopers"]   Log a tip-of-the-tongue state.
  ww word WORD ["sentence"] [--pt]   Add a word to the inbox.
  ww pt "english word" ["what you were saying"]   Only the English came: find it in Portuguese.
  ww sessions                 Recent sessions and their latest notes.
  ww feedback [--all] [--json]   Feedback filed from the chat that waits for work on the app.
  ww feedback show ID         One item in full, with the page and attempts it is about.
  ww feedback done ID "what was done"   Close it; the chat shows the outcome.
  ww feedback drop ID ["why"]           Close it without doing it.
  ww models                   The models a coding session can run on, as last reported.
  ww models set FILE          Report them: a file holding T3 Code's orchestrator_capabilities answer.
  ww learn                    The topics in Learn.
  ww learn attach "TOPIC" THREAD   Give a topic, named by its folder, a thread that already exists in T3 Code.
  ww learn save FOLDER        Add what was said since the last time to the pages in FOLDER/<topic>/Conversations.

Config: WS_URL, WS_API_TOKEN (env or ${cfgPath}).`;

function parse(argv) {
	const pos = [], flags = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a.startsWith('--')) {
			const k = a.slice(2);
			if (['pt', 'en', 'help', 'all', 'coach', 'json'].includes(k)) flags[k] = true;
			else flags[k] = argv[++i];
		} else pos.push(a);
	}
	return { pos, flags };
}

async function api(method, path, body) {
	if (!URL_ || !TOKEN) {
		console.error(`Set WS_URL and WS_API_TOKEN (env or ${cfgPath}).`);
		process.exit(2);
	}
	const res = await fetch(URL_ + path, {
		method,
		headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
		body: body ? JSON.stringify(body) : undefined
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		console.error(`Error ${res.status}: ${data.message ?? data.error ?? ''}`);
		process.exit(1);
	}
	return data;
}

async function ask(q) {
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const a = await rl.question(q);
	rl.close();
	return a.trim();
}

const { pos, flags } = parse(process.argv.slice(2));
const cmd = pos.shift();
const lang = flags.pt ? 'pt-PT' : flags.en ? 'en' : undefined;

switch (cmd) {
	case 'note': {
		let [stoppedAt, nextAction] = pos;
		if (!stoppedAt) stoppedAt = await ask('Where did you stop? ');
		if (!nextAction) nextAction = await ask('Next concrete action? ');
		let openRisks = flags.risks, waitingOn = flags.waiting;
		if (openRisks === undefined && process.stdin.isTTY && pos.length < 2) openRisks = await ask('Open risks (enter to skip)? ');
		if (waitingOn === undefined && process.stdin.isTTY && pos.length < 2) waitingOn = await ask('Waiting on (enter to skip)? ');
		const r = await api('POST', '/api/notes', { session: flags.session, cwd: process.cwd(), title: flags.title, stoppedAt, nextAction, openRisks, waitingOn, via: 'cli' });
		console.log(`Saved note for session ${r.sessionId.slice(0, 8)}.`);
		if (r.quality) console.log(`Note quality ${r.quality.score}/100. Tip: ${r.quality.tips?.[0] ?? ''}`);
		break;
	}
	case 'resume': {
		const sub = pos[0];
		if (sub === 'on' || sub === 'off') {
			const r = await api('POST', '/api/resume-switch', { on: sub === 'on' });
			console.log(`Resume drills ${r.on ? 'on' : 'off'}.`);
		} else if (sub === 'status') {
			const r = await api('GET', '/api/resume-switch');
			console.log(`Resume drills ${r.on ? 'on' : 'off'}.`);
		} else {
			const sw = await api('GET', '/api/resume-switch');
			const r = await api('GET', `/api/sessions?cwd=${encodeURIComponent(process.cwd())}`);
			if (!r.session) console.log(`No session found for ${process.cwd()}. Open ${URL_}/sessions`);
			else console.log(`${r.session.title ?? r.session.id}\n${URL_}/sessions/${r.session.id}?${sw.on ? 'resume=1' : ''}${sw.on ? '' : '  (drills are off: this shows the note)'}`);
		}
		break;
	}
	case 'tot': {
		const meaning = pos.join(' ') || (await ask('Meaning you were reaching for? '));
		const r = await api('POST', '/api/tot', { meaning, word: flags.word, interlopers: flags.came, lang });
		console.log(flags.word ? 'Logged and added to practice.' : `Logged. Find it: ${URL_}${r.url}`);
		break;
	}
	case 'word': {
		const [word, ...rest] = pos;
		if (!word) (console.error('Usage: ww word WORD ["sentence"]'), process.exit(2));
		const r = await api('POST', '/api/words', { word, sentence: rest.join(' ') || undefined, lang });
		console.log(`Added. Confirm it: ${URL_}${r.url}`);
		break;
	}
	case 'pt': {
		const [cue, ...rest] = pos;
		if (!cue) (console.error('Usage: ww pt "english word" ["what you were saying"]'), process.exit(2));
		const r = await api('POST', '/api/a8', { action: 'capture', cue, context: rest.join(' ') || undefined, lang: 'pt-PT' });
		console.log(r.paused ? `Saved. ${r.paused} The word waits until it is back.` : `Saved. Find it in Portuguese: ${URL_}/x/a8?lang=pt-PT&item=${r.itemId}&n=1`);
		break;
	}
	case 'sessions': {
		const r = await api('GET', '/api/sessions?limit=15');
		for (const s of r.sessions) {
			const mins = s.lastActivity ? Math.round((Date.now() - s.lastActivity) / 60000) : null;
			const age = mins == null ? '' : mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
			console.log(`${age.padStart(4)}  ${(s.title ?? s.id).slice(0, 60).padEnd(60)}  ${s.note ? 'note ✓' : ''}`);
		}
		break;
	}
	case 'feedback': {
		const [sub, id, ...rest] = pos;
		const day = (ms) => new Date(ms).toISOString().slice(0, 10);
		if (sub === 'show') {
			if (!id) (console.error('Usage: ww feedback show ID'), process.exit(2));
			const { item: f } = await api('GET', `/api/feedback?id=${encodeURIComponent(id)}`);
			if (flags.json) console.log(JSON.stringify(f, null, 1));
			else {
				console.log(`${f.id}  ${f.route}  ${f.status}  ${day(f.createdAt)}\n${f.title}\n\n${f.body}`);
				if (f.context?.about) console.log(`\nSaid on: ${f.context.about} (${f.context.path})`);
				if (f.context?.attempts?.length) console.log(`Attempts: ${f.context.attempts.map((a) => `${URL_}/history/${a}`).join('  ')}`);
				if (f.resolution) console.log(`\nOutcome: ${f.resolution}`);
			}
		} else if (sub === 'done' || sub === 'drop') {
			const resolution = rest.join(' ');
			if (!id || (sub === 'done' && !resolution)) (console.error(`Usage: ww feedback ${sub} ID ${sub === 'done' ? '"what was done"' : '["why"]'}`), process.exit(2));
			const { item: f } = await api('POST', '/api/feedback', { id, action: sub, resolution });
			console.log(`${f.status}: ${f.title}`);
		} else {
			const q = `/api/feedback?route=code${flags.all ? '&status=all' : ''}`;
			const { items } = await api('GET', q);
			if (flags.json) console.log(JSON.stringify(items, null, 1));
			else if (!items.length) console.log('Nothing waiting.');
			else for (const f of items) console.log(`${f.id}  ${f.status.padEnd(7)}  ${day(f.createdAt)}  ${f.title}`);
		}
		break;
	}
	case 'models': {
		const [sub, file] = pos;
		if (sub === 'set') {
			if (!file) (console.error('Usage: ww models set FILE'), process.exit(2));
			const { models } = await api('POST', '/api/session-models', JSON.parse(readFileSync(file, 'utf8')));
			console.log(`${models.length} models reported.`);
		} else {
			const r = await api('GET', '/api/session-models');
			if (!r.models.length) console.log('None reported yet.');
			else for (const m of r.models) console.log(`${m.provider.padEnd(14)}  ${m.id.padEnd(24)}  ${m.label}`);
			if (r.at) console.log(`\nReported ${new Date(r.at).toISOString().slice(0, 16).replace('T', ' ')} UTC.`);
		}
		break;
	}
	case 'learn': {
		const [sub, topic, thread] = pos;
		if (sub === 'attach') {
			if (!topic || !thread) (console.error('Usage: ww learn attach "TOPIC" THREAD'), process.exit(2));
			const r = await api('POST', '/api/learn', { action: 'attach', topic, thread });
			console.log(`${r.folder} now goes on in "${r.thread}". Messages copied: ${r.copied}.\n${URL_}/learn/${encodeURIComponent(r.folder)}`);
		} else if (sub === 'save') {
			if (!topic) (console.error('Usage: ww learn save FOLDER   (the learning folder on this machine)'), process.exit(2));
			const { saveTopic } = await import('./learn/transcripts.mjs');
			let failed = false;
			// the list also fetches the answers that are being waited for
			for (const t of (await api('GET', '/api/learn')).topics) {
				try {
					const pages = saveTopic(topic, await api('GET', `/api/learn?as=text&topic=${encodeURIComponent(t.folder)}`));
					for (const p of pages ?? []) console.log(`Saved: ${p}`);
				} catch (e) {
					failed = true;
					console.error(`${t.folder}: ${e.message}`);
				}
			}
			if (failed) process.exit(1);
		} else {
			const r = await api('GET', '/api/learn');
			for (const p of [r.on ? '' : 'Learn is not set up.', r.problem, r.blocked]) if (p) console.error(p);
			for (const t of r.topics) console.log(`${t.folder.padEnd(40)}  ${t.reached == null ? '  – ' : `${String(t.reached).padStart(3)}%`}  ${t.attached ? '' : 'no thread'}`.trimEnd());
		}
		break;
	}
	default:
		console.log(HELP);
}

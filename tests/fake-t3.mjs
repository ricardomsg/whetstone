#!/usr/bin/env node
// A stand-in for the t3 command, for the tests and for looking at Learn in a browser. It keeps its threads in the JSON
// file named by FAKE_T3 and answers "thread list|start|send|show" in the shapes the real command gives. Everything it
// says is invented. The file's "mode" makes it misbehave:
//   down          no T3 Code server is running
//   lost          the message arrives, and the command fails before saying so
//   late          the same, and neither the message nor its thread shows until "hidden" is taken off
//   fail          the run ends without an answer
//   question      the run waits for an answer given in T3 Code
// "delay" is how long a run takes, in milliseconds, and "reply" what the tutor says.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';

const file = process.env.FAKE_T3;
const s = JSON.parse(readFileSync(file, 'utf8'));
const save = () => writeFileSync(file, JSON.stringify(s));
const die = (text) => (console.error(text), process.exit(1));
const [, cmd, ...rest] = process.argv.slice(2);
appendFileSync(`${file}.calls`, JSON.stringify(process.argv.slice(2)) + '\n');

const flags = {};
const pos = [];
for (let i = 0; i < rest.length; i++) {
	const [k, v] = rest[i].split(/=(.*)/s);
	if (!rest[i].startsWith('--')) pos.push(rest[i]);
	else flags[k.slice(2)] = k === '--json' ? true : (v ?? rest[++i]);
}
if (s.mode === 'down') die('No running T3 Code server uses /home/user/.t3. Start T3 Code, then retry.');

const text = () => readFileSync(0, 'utf8');
const over = (r) => !r.waiting && Date.now() >= r.at + (r.delay ?? 0);
const status = (r) => (r.waiting ? 'waiting' : !over(r) ? 'running' : r.failed ? 'failed' : 'completed');
const run = (t, said) => {
	const r = { id: `run:${t.threadId}:${t.runs.length + 1}`, at: Date.now(), delay: s.delay, said, reply: s.reply ?? 'What do you think happens next?', failed: s.mode === 'fail', waiting: s.mode === 'question', hidden: s.mode === 'late' };
	t.runs.push(r);
	save();
	if (s.mode === 'lost' || s.mode === 'late') die(`Something new went wrong in /home/user/secret while sending: ${said}`);
	return r;
};
const seen = (t) => t.runs.filter((r) => !r.hidden);
const summary = (t) => {
	const r = seen(t).at(-1);
	return { threadId: t.threadId, projectId: t.projectId, title: t.title, status: r ? status(r) : 'idle', latestRunId: r?.id ?? null, createdAt: t.createdAt };
};

if (cmd === 'list') console.log(JSON.stringify(s.threads.filter((t) => t.projectId === flags.project && (seen(t).length || !t.runs.length)).map(summary)));
else if (cmd === 'start') {
	const said = text();
	const t = { threadId: `thread:fake%3A${s.threads.length + 1}`, projectId: pos[0], title: flags.title, createdAt: new Date().toISOString(), runs: [] };
	s.threads.push(t);
	console.log(JSON.stringify({ threadId: t.threadId, runId: run(t, said).id }));
} else {
	const t = s.threads.find((x) => x.threadId === pos[0]);
	if (!t) die(`Thread ${pos[0]} is no longer available. Thread ids belong to one environment.`);
	if (cmd === 'send') {
		const said = text();
		const open = t.runs.at(-1);
		if (open?.waiting) {
			Object.assign(open, { waiting: false, at: Date.now() });
			save();
			console.log(JSON.stringify({ threadId: t.threadId, requestId: 'request:1', delivery: 'answered' }));
		} else console.log(JSON.stringify({ threadId: t.threadId, runId: run(t, said).id, status: 'queued', delivery: 'started' }));
	} else if (cmd === 'show') {
		const r = seen(t).at(-1);
		const messages = seen(t).flatMap((r) => [
			...(r.said == null ? [] : [{ role: 'user', runId: r.id, text: r.said }]),
			...(r.reply && over(r) && !r.failed ? [{ role: 'assistant', runId: r.id, text: 'Let me look at the notes.' }, { role: 'assistant', runId: r.id, text: r.reply }] : [])
		]);
		console.log(JSON.stringify({ thread: { ...summary(t), activeRunId: r && !over(r) ? r.id : null, pendingRequestCount: r?.waiting ? 1 : 0 }, messages: messages.slice(-Number(flags.messages ?? 10)), error: r?.failed && over(r) ? s.error ?? 'API Error 529: Overloaded (request req_123)' : null }));
	} else die('Unknown command');
}

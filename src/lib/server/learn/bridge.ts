// The app's end of the learn bridge (cli/learn/bridge.mjs), which runs on the host and talks to T3 Code.
// The address is a socket (unix:/path) or a port of this machine; Node's own http client speaks to both.
import { request } from 'node:http';
import { env } from '../env';

/** What the owner reads for each code. Text that comes from the bridge or from T3 Code itself is never shown or kept. */
const SENTENCES: Record<string, string> = {
	'bridge-down': 'The learn bridge on the host cannot be reached. Check that it is running.',
	'bridge-lost': 'The connection to the learn bridge ended before it answered.',
	'bridge-answer': 'What answers at WS_LEARN_URL is not the learn bridge.',
	token: 'The learn bridge refuses the token: WS_LEARN_TOKEN must be the same in both places.',
	'too-large': 'The message is too long.',
	'bad-thread': 'That is not a thread id.',
	'other-project': 'That thread is not in the learning project.',
	'no-thread': 'T3 Code no longer has this thread.',
	'no-project': 'T3 Code has no project with the id in WS_LEARN_PROJECT.',
	'no-cli': 'The T3 Code command was not found on the host.',
	't3-down': 'T3 Code is not running on the host.',
	't3-unreachable': 'The connection to T3 Code failed.',
	't3-slow': 'T3 Code did not answer in time.',
	't3-question': 'The tutor is waiting for an answer that has to be given in T3 Code.',
	't3-old': 'This version of T3 Code cannot do that. Update it.',
	't3-answer': 'T3 Code gave an answer the bridge cannot read. Its command may have changed.',
	't3-failed': "T3 Code's command failed for a reason the bridge does not know."
};

const FAILURES: Record<string, string> = {
	overloaded: 'The model was overloaded.',
	limit: "The model's usage limit was reached.",
	'sign-in': 'T3 Code could not sign in to the model.'
};
/** Why a run ended without an answer. */
export const failureSentence = (failure: string | null) => (failure ? (FAILURES[failure] ?? 'The run failed. T3 Code shows why.') : 'The turn ended without an answer.');

/** Something went wrong between here and T3 Code. Undelivered: it is certain that the message did not reach the tutor. Without it, nobody knows. */
export class BridgeError extends Error {
	constructor(
		public code: string,
		public undelivered = false,
		message = SENTENCES[code] ?? 'The learn bridge failed.'
	) {
		super(message);
	}
}

export interface ThreadMessage {
	role: 'user' | 'assistant' | 'system';
	runId: string | null;
	text: string;
}

export interface ThreadState {
	threadId: string;
	title: string;
	createdAt: number | null;
	latestRunId: string | null;
	activeRunId: string | null; // the run still being worked on, if any
	needsAnswer: boolean; // it waits for an answer that has to be given in T3 Code
	failure: string | null; // why the latest run failed, as a code
	whole: boolean; // nothing was said before these messages
	messages: ThreadMessage[]; // the last ones
}

const TIMEOUT = 200_000; // longer than the bridge gives the T3 Code commands of one call, so its answer is the one that counts

/** Where the bridge is: a socket or a loopback address, since the token and the conversation go there unencrypted. Anything else is null. */
function address(): { socketPath: string } | { host: string; port: string } | null {
	if (/^unix:\/./.test(env.learnUrl)) return { socketPath: env.learnUrl.slice(5) };
	const u = URL.canParse(env.learnUrl) ? new URL(env.learnUrl) : null;
	if (u?.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(u.hostname) || u.username || u.password) return null;
	return { host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || '80' };
}

/** What is missing from the settings, or null when the bridge can be called. */
export function bridgeProblem(): string | null {
	if (!env.learnUrl) return 'The tutor is not connected: WS_LEARN_URL is not set.';
	if (!env.learnToken) return 'The tutor is not connected: WS_LEARN_TOKEN is not set.';
	if (!address()) return 'The tutor is not connected: WS_LEARN_URL must be unix:/path/to/bridge.sock, or http://127.0.0.1:port on this machine.';
	return null;
}

function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
	const problem = bridgeProblem();
	if (problem) return Promise.reject(new BridgeError('settings', true, problem));
	const data = body === undefined ? undefined : JSON.stringify(body);
	const headers = { authorization: `Bearer ${env.learnToken}`, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) };
	return new Promise((done, fail) => {
		const req = request({ ...address()!, path, method, headers }, (res) => {
			const parts: Buffer[] = [];
			res.on('data', (c) => parts.push(c));
			res.on('error', () => fail(new BridgeError('bridge-lost')));
			res.on('end', () => {
				let d: any;
				try {
					d = JSON.parse(Buffer.concat(parts).toString('utf8'));
				} catch {
					return fail(new BridgeError('bridge-answer'));
				}
				if (res.statusCode === 200) return done(d as T);
				fail(new BridgeError(typeof d?.code === 'string' ? d.code : 'bridge', d?.undelivered === true));
			});
		});
		req.setTimeout(TIMEOUT, () => req.destroy());
		// no connection was made, or one broke: only the first is certain to have delivered nothing
		req.on('error', (e: NodeJS.ErrnoException) => fail(['ECONNREFUSED', 'ENOENT', 'EACCES'].includes(e.code ?? '') ? new BridgeError('bridge-down', true) : new BridgeError('bridge-lost')));
		req.end(data);
	});
}

type Sent = { threadId: string; runId: string | null };
export const startThread = (m: { key: string; title: string; text: string }) => call<Sent>('POST', '/threads', m);
export const sendMessage = (m: { key: string; thread: string; text: string }) => call<Sent>('POST', '/messages', m);
export const readThread = (id: string, messages: number) => call<ThreadState>('GET', `/thread?id=${encodeURIComponent(id)}&messages=${messages}`);
export const threadsSince = async (since: number) => (await call<{ threads: { threadId: string; createdAt: number }[] }>('GET', `/threads?since=${since}`)).threads;

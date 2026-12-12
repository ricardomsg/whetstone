// Every text here is invented. Most cases are ways text that is not the owner's, or a secret, once got through.
import { describe, expect, it } from 'vitest';
import { looksPasted, posts, promptFile, typedMessage, voiceEntry, writtenEntry } from '../cli/coach/extract.mjs';

describe('written entries', () => {
	it('keeps what the author wrote, with link text but no address', () => {
		expect(writtenEntry('# Monday\nThe ferry was late.\n## Evening\nI read [the poem](https://example.com/a) and [[Notes/Boat|the boat note]].')).toBe('The ferry was late.\n\nI read the poem and the boat note.');
	});
	it('drops everything after a heading or label that names a model or its output, the reply having headings of its own', () => {
		for (const h of ['## AI', '## AI\r', '### ChatGPT', ' ## AI', '## `AI`', '## [[AI]]', '## \u{1F916} AI', '## Reply from Claude', '## Weekly summary', '## 1. Summary', '## Analysis', '## Resumo', '**AI:**', 'AI:', 'AI\n---']) {
			const t = writtenEntry(`Mine first.\n\n${h}\nMODEL one.\n## Key point\nMODEL two.\n## Evening\nMODEL three.`);
			expect(t, JSON.stringify(h)).toBe('Mine first.');
		}
	});
	it('resumes only at a heading that is the author', () => {
		expect(writtenEntry('## AI\nMODEL.\n## Plans\nMODEL.\n## ME\nBack to my own words.')).toBe('Back to my own words.');
	});
	it('drops code, quotes to the end of their paragraph, and mail', () => {
		expect(writtenEntry('Fine.\n```\ncode()\n```\n\n> quoted\nlazy quoted line\n\nFrom: Ana\nSent: Monday\nPlease bring rope.\n\nMine again.')).toBe('Fine.\n\nMine again.');
		expect(writtenEntry('Before.\n```\nlog one')).toBe('Before.');
	});
});

describe('secrets', () => {
	const v = ['blue', 'fish', '99'].join('');
	it('are dropped from written entries, typed messages and transcripts, however they are labelled', () => {
		for (const s of [`DB_PASSWORD=${v}`, `client_secret: ${v}`, `passwords: ${v}`, `the password for the wifi is ${v}`, `a senha é ${v}`, 'my pin code is 4821', `Authorization: Bearer ${v.repeat(4)}`, `postgres://rui:${v}@localhost/boat`, `sk_${'live'}_${v}`, `glpat-${v}`, `API_TOKEN=${v}`, `token: ${v}`, `the token is ${v}`, `${v}${v}${v}`]) {
			expect(writtenEntry(`Fine day.\n${s}`), s).toBe('Fine day.');
			expect(typedMessage(`please look at this one for me\n${s}`).drop, s).toBeTruthy();
			expect(voiceEntry(`## Raw Transcript\n${'so we went along the river and '.repeat(30)}${s}`), s).not.toContain(v);
		}
	});
	it('drops the value on the line after its label', () => {
		expect(writtenEntry(`Fine day.\nthe password is:\n${v}`)).toBe('Fine day.');
		expect(writtenEntry(`Fine day.\ntoken:\n${v}`)).toBe('Fine day.');
	});
	it('does not lose a long transcript over an innocent word', () => {
		const t = voiceEntry(`## Raw Transcript\n${'We walked along the river for a while. '.repeat(100)}The secret is to start early.`);
		expect(t).toContain('The secret is to start early.');
		expect(t.length).toBeGreaterThan(3500);
	});
});

it('a voice journal gives only its raw transcripts, up to any other heading or label, whatever the line endings, and nothing without one', () => {
	const md = '# 2026-01-02\n## Summary\nMODEL.\n## Raw Transcript\n[00:00:01.000 --> 00:00:04.000] I walked by the river\n### Summary\nMODEL.\n### Raw Transcript\nand then I went home\n**Insights**\nMODEL.';
	for (const t of [voiceEntry(md), voiceEntry(md.replace(/\n/g, '\r\n'))]) {
		expect(t).toContain('I walked by the river');
		expect(t).toContain('and then I went home');
		expect(t).not.toMatch(/MODEL|-->/);
	}
	expect(voiceEntry('## My Observations\nHe slept badly.\n## Setup\nA new lamp.')).toBe('');
});

it('posts give the synced text without headings, reposts and quoted people, and nothing when the markers are missing', () => {
	const md = 'above\n<!-- x-sync:start -->\n### 10:00 · reply\n> replying to somebody: your boat is ugly\nand slow\n\nMy boat is lovely.\n\nRT @ana: other text\n### 11:00 · repost\nOther person.\n### 12:00 · post\nMine too.\n<!-- x-sync:end -->\nbelow';
	expect(posts(md)).toBe('My boat is lovely.\n\nMine too.');
	expect(posts('free text')).toBe('');
});

describe('typed messages', () => {
	it('are kept when they only look a little like code, a button press or a link', () => {
		for (const t of ['please make the garden page load faster, it is slow', 'let me know when it is done please', 'import the data from the old garden list', 'return to the first page when it is saved', 'class starts at nine so be quick about it', 'q1-1 and for the second one I would rather wait', 'see https://example.com/a/b/c and tell me what you think']) expect(typedMessage(t).text, t).toBeTruthy();
	});
	it('are dropped whole at any sign of a paste, a brief or somebody else\'s words', () => {
		for (const [n, t] of [
			['a brief', 'You are a careful reviewer. Read the file and report.'],
			['a brief further down', 'Use this prompt:\n\nYou are an expert sailor. Review the plan.'],
			['a contracted brief', "You're a senior reviewer of boats. Review."],
			['a continued session', 'This session is being continued: invented.'],
			['a document', 'here it is for you\n# Plan\ntext here'],
			['a log', 'see this one please\n2026-01-02 10:00:01 ERROR boom'],
			['syslog', 'look at this please now\nJan  2 10:00:01 box app[1]: started'],
			['an exception', 'this happened again today\nTypeError: x is not a function'],
			['a commit', 'look at this one please\nAuthor: Ana Reis'],
			['tagged content', 'look at this please now <pasted_content id="1">text</pasted_content> and fix it'],
			['nested tags', '<block>one <block>two</block> third party text leaked</block>'],
			['an open tag', 'look at this one please <pasted_content id="1">text'],
			['code', 'please run this one for me\n```\nls\n```'],
			['a mail', 'From: Ana\nSent: Monday\nPlease bring the rope tomorrow.'],
			['a letter', 'Hi Rui,\n\nThanks for the visit, it was lovely.\n\nKind regards,\nAna'],
			['a reply header', 'On Mon, Jan 5, 2026 at 10:02 Ana Reis wrote:\nplease bring rope'],
			['a chat export', '02/01/2026, 10:32 - Ana: can you bring the rope'],
			['a chat paste', 'Ana, 10:32\nCan you bring the rope tomorrow?'],
			['a long paste', 'the quick brown fox jumps over it. '.repeat(200)],
			['a button press', 'q1-1']
		])
			expect(typedMessage(t).drop, n).toBeTruthy();
	});
	it('knows data from prose', () => {
		for (const l of ['$ ls -la', '/usr/local/share/thing', '{"a": 1}', 'at foo (bar.js:1:2)', 'x'.repeat(70), 'import x from "y"', 'const a = 1;']) expect(looksPasted(l)).toBe(true);
		for (const l of ["I don't think that's right, is it?", 'Não sei se isto está bem.', 'Q1: the first one, please', 'at home (finally) I had some tea']) expect(looksPasted(l)).toBe(false);
	});
});

describe('prompt files', () => {
	const one = (o: object, body = 'please make the garden page load faster') => `## Input at some time\n<!-- journal-input: ${JSON.stringify({ record_id: 'r1', timestamp_ms: 5, kind: 'prompt', submitter: 'user', authorship: 'user', label_basis: { submitter: 'source_evidence' }, ...o })} -->\n\n- a line\n\n\`\`\`text\n${body}\n\`\`\`\n\n`;
	it('give only the inputs whose sender the tool recorded', () => {
		expect(promptFile('# t\n' + one({}))).toEqual([{ id: 'r1', at: 5, raw: 'please make the garden page load faster' }]);
		for (const o of [{ label_basis: { submitter: 'owner_default' } }, { label_basis: {} }, { kind: 'cli_pasted_text' }, { kind: 'cli_history_display' }, { submitter: 'agent' }, { timestamp_ms: null }, { record_id: 1 }]) expect(promptFile(one(o)), JSON.stringify(o)).toEqual([]);
	});
	it('reads each input by itself and survives broken ones', () => {
		const t = one({ record_id: 'a' }) + '## Input x\n<!-- journal-input: {broken} -->\n```text\nno\n```\n' + one({ record_id: 'b', kind: 'cli_pasted_text' }) + one({ record_id: 'c' });
		expect(promptFile(t).map((p) => p.id)).toEqual(['a', 'c']);
	});
});

it('stays fast on hostile input', () => {
	const t0 = Date.now();
	for (const unit of ['/', 'a@', 'a@b', '[', '[[', ' ', 'x', '<a-', 'a ', '(', '!', '> ', '1:', 'Ana, ', '**', '\n', '`', '---\n', '<!--', 'From ', 'key '])
		for (const f of [writtenEntry, voiceEntry, posts, typedMessage]) {
			const s = unit.repeat(Math.floor(19_000 / unit.length));
			f(f === voiceEntry ? '## Raw Transcript\n' + s : f === posts ? `<!-- x-sync:start -->${s}<!-- x-sync:end -->` : (s as any));
		}
	expect(Date.now() - t0).toBeLessThan(4000);
});

describe('a few words that correct the agent', () => {
	it('are kept as evidence', () => {
		for (const t of ['no, not that', 'I meant the other', 'Wrong one', 'não, outro', 'no, that’s wrong', 'W no, not that', 'stop']) expect(typedMessage(t), t).toMatchObject({ drop: 'too short', correction: expect.any(String) });
	});
	it('are a closed list: a password, a name, a code or a pasted error never passes as one', () => {
		for (const t of ['yes please', 'correct horse', 'no Xk9$2pQ', 'no a1b2c3', 'q1-1', 'no, swordfish', 'no, four two', 'wait, a b c d e f', 'stop Maria Silva', 'No results found.', 'not authorized', 'No such file', 'No worries, thanks', 'not bad, thanks']) expect(typedMessage(t).correction, t).toBeUndefined();
	});
});

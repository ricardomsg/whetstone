// What counts as the owner's own words. Pure functions, no file access, so every rule is tested (tests/coach-extract.test.ts).
// Anything doubtful is left out: the coach loses a line, and nothing somebody else wrote is sent. A message with any sign
// of a paste goes whole, because where the paste starts and ends cannot be known. Patterns run on bounded pieces only.

const MAX_INPUT = 500_000;

/** One kind of line ending, no invisible characters, no line or word long enough to slow a pattern down. @param {string} t */
function clean(t) {
	return t
		.slice(0, MAX_INPUT)
		.replace(/\r\n?|[\u2028\u2029\u0085]/g, '\n')
		.replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff\u00ad]/g, '')
		.split('\n')
		.map((l) => l.split(/[^\S\n]+/).map((w) => (w.length > 200 ? '' : w)).join(' ').trimEnd())
		.join('\n')
		.replace(/\n{3,}/g, '\n\n');
}

/** Markup around a heading or a label, and leading numbers and emoji, do not change what it says. @param {string} s */
const label = (s) => s.replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/^[\s\d]+/, '').trim().toLowerCase();

const TOOL = /\b(ai|ia|chatgpt|gpt|openai|claude|anthropic|gemini|copilot|codex|deepseek|grok|llm|assistant|assistente)\b/;
const MADE = /\b(summary|resumo|insights?|improvements?|feedback|review|analysis|análise|observations?|observações|key (themes|points|takeaways)|takeaways|patterns?|action items|mermaid|suggestions?|sugestões|generated|his|her)\b/;
/** A heading that gives the pen back to the author. Nothing else ends a model's section: its reply has headings of its own. */
const MINE = /^(me|eu|mine|myself|my (own )?(words|notes|thoughts|entry))$/;

/** The text of a heading (any style) or of a line that is only a label, else null. @param {string} line @param {string} next */
function headingOf(line, next) {
	const s = line.trim();
	if (!s) return null;
	if (/^#{1,6}(\s|$)/.test(s)) return label(s);
	if (/^(=+|-+)$/.test(next.trim()) && next.trim().length >= 2 && s.length < 80) return label(s);
	if (s.length < 80 && /^[*_]{2}.*[*_]{2}:?$/.test(s)) return label(s);
	if (s.length < 40 && s.endsWith(':') && TOOL.test(label(s))) return label(s);
	return null;
}

/** Lines that are data, code, logs or links rather than prose. @param {string} line */
export function looksPasted(line) {
	const s = line.trim().slice(0, 2000);
	if (!s) return false;
	if (/^(\$ |>>>|#!|\||[{}[\]]|\+\+\+|---\s|@@|diff --git|Traceback|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4},? \d{1,2}:\d{2})/.test(s)) return true;
	if (/^at\s\S{1,80}\s?\(\S{1,200}:\d/.test(s) || /^(Caused by|[A-Z]\w{0,40}(Error|Exception)):/.test(s)) return true;
	if (/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s{1,2}\d{1,2}\s\d{2}:\d{2}:\d{2}/.test(s) || /^commit [0-9a-f]{7,40}$/.test(s) || /^(Author|Date):\s/.test(s)) return true;
	if (/^(import|export|const|let|var|function|class|def|return|SELECT|INSERT|UPDATE)\s.{0,300}([;{}]$|[({=]|\bfrom ['"])/.test(s) || /^(apiVersion|kind):/.test(s)) return true;
	if (/^[\w.-]{1,60}\s?[:=]\s?["'{[\d]/.test(s) && s.split(' ').length < 4) return true;
	const words = s.split(/\s+/);
	if (words.length === 1 && s.split(/[/\\]/).length > 2) return true;
	if (words.some((w) => w.length >= 60)) return true;
	let symbols = 0;
	for (const c of s) if (!/[\p{L}\p{N}\s.,;:!?'"’“”()\-–—…]/u.test(c)) symbols++;
	return s.length > 20 && symbols / s.length > 0.15;
}

/** Words of somebody else: mail headers and sign-offs, chat exports, quotations, retweets. @param {string} t */
function fromOthers(t) {
	return (
		/^\s*(from|sent|to|cc|subject|de|enviado|para|assunto):\s/im.test(t) ||
		/\b(wrote|escreveu):\s*$/im.test(t) ||
		/^\s*(kind |best |warm )?(regards|wishes)\b|^\s*(cumprimentos|atenciosamente|sincerely|cheers)\s*,\s*$/im.test(t) ||
		/^\s*(hi|hello|dear|olá|caro|cara)\s\p{Lu}\p{L}{1,30}\s*,\s*$/imu.test(t) ||
		/^.{0,60}\b\d{1,2}:\d{2}(:\d{2})?\]?\s*(am|pm)?\s*(-|–|:)?\s*\p{L}[^\n]{0,40}:\s/imu.test(t) ||
		/^\s*\p{L}[\p{L} ]{0,40},\s\d{1,2}:\d{2}\s*$/imu.test(t) ||
		/\bRT @/.test(t)
	);
}

/** Words that name a secret are left out with their sentence whatever follows; the looser ones only when a value does. */
const SECRET_NAME = /pass(word|wd|phrase|code)|palavra[- ]?passe|\bsenha|credential|credenciais|api[ _-]?key|client[ _-]?secret|\bpin code|\bbearer\b|authorization:|private key|-----(BEGIN|END)/i;
const SECRET_VALUE = /(token|secret|\bpin|\bkey)\S{0,20}\s{0,3}([:=]|\b(is|was|é|era)\b\s{0,3}\S*\d)/i;
const SECRET_TOKEN = /(^|[^\p{L}])(sk[-_]|gh[pousr]_|github_pat_|glpat-|AKIA|ASIA|AIza|hf_|npm_|xox[abprs]-|eyJ)\S{6}|:\/\/\S{0,200}@/iu;
/** @param {string} s */
export function hasSecret(s) {
	if (SECRET_NAME.test(s) || SECRET_VALUE.test(s) || SECRET_TOKEN.test(s)) return true;
	return s.split(/[\s"'`(),;]+/).some((w) => w.length >= 16 && /\d/.test(w) && /\p{L}/u.test(w) && !/^\p{L}+[-–]\p{L}+/u.test(w));
}

/** Drops the sentence that holds a secret, with the one after it; unpunctuated speech is judged in pieces of 40 words. @param {string} line @returns {{ text: string, found: boolean }} */
function withoutSecrets(line) {
	const pieces = line.split(/(?<=[.!?…]) /).flatMap((s) => {
		const w = s.split(' ');
		const out = [];
		for (let i = 0; i < w.length; i += 40) out.push(w.slice(i, i + 40).join(' '));
		return out;
	});
	// A value can sit on either side of a cut, so each piece is also judged with the end of the one before it.
	const bad = pieces.map((p, i) => hasSecret(p) || (i > 0 && hasSecret(pieces[i - 1].split(' ').slice(-6).join(' ') + ' ' + p.split(' ').slice(0, 6).join(' '))));
	return { text: pieces.filter((_, i) => !bad[i] && !bad[i - 1]).join(' '), found: bad.some(Boolean) };
}

/** @param {string} t */
const bare = (t) =>
	t
		.replace(/!?\[\[[^\]|\n]{0,200}\|([^\]\n]{0,200})\]\]/g, '$1')
		.replace(/!?\[\[([^\]\n]{0,200})\]\]/g, '$1')
		.replace(/!?\[([^\]\n]{0,200})\]\([^)\n]{0,400}\)/g, '$1')
		.split('\n')
		.map((l) => l.split(' ').filter((w) => !/^<?(https?:\/\/|www\.)/i.test(w) && !(w.includes('@') && w.indexOf('.', w.indexOf('@')) > 0)).join(' '))
		.join('\n');

/** @param {string} t */
function stripFences(t) {
	const out = [];
	let fence = '';
	for (const l of t.split('\n')) {
		const f = l.match(/^\s{0,8}(`{3,}|~{3,})([^`]*)$/);
		if (!fence && f) fence = f[1];
		else if (fence) {
			if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = '';
		} else out.push(l);
	}
	return out.join('\n');
}

/** @param {string} t */
const open = (t) => stripFences(clean(t).replace(/^---\n[\s\S]{0,20000}?\n---\n/, '').replace(/<!--[\s\S]{0,20000}?(-->|$)/g, ''));

/** Prose only: paragraph by paragraph, then line by line, then sentence by sentence. @param {string} text */
function prose(text) {
	const out = [];
	for (const para of bare(text).split(/\n\s*\n/)) {
		// a quote goes on until the paragraph ends, marked or not
		if (/^\s*>/m.test(para) || fromOthers(para) || /-----(BEGIN|END)/.test(para)) continue;
		const kept = [];
		let afterSecret = false;
		for (const line of para.split('\n')) {
			const s = withoutSecrets(line.trim());
			if (!afterSecret && !looksPasted(line) && s.text.trim()) kept.push(s.text.trim());
			afterSecret = s.found || /\b(token|secret|pin|key)\s*:?\s*$/i.test(line);
		}
		if (kept.length) out.push(kept.join('\n'));
	}
	return out.join('\n\n').trim();
}

/** A written journal entry: the whole note, without quotes, code and the parts a model wrote. @param {string} md */
export function writtenEntry(md) {
	const lines = open(md).split('\n');
	const out = [];
	let skip = false;
	for (let i = 0; i < lines.length; i++) {
		const h = headingOf(lines[i], lines[i + 1] ?? '');
		if (h == null) {
			if (!skip) out.push(lines[i]);
			continue;
		}
		if (MINE.test(h)) skip = false;
		else if (TOOL.test(h) || MADE.test(h)) skip = true;
		out.push(''); // a heading ends a paragraph
	}
	return prose(out.join('\n'));
}

/** A voice journal: only what sits under a "Raw Transcript" heading, up to any other heading or label. @param {string} md */
export function voiceEntry(md) {
	const lines = open(md).split('\n');
	const out = [];
	let take = false;
	for (let i = 0; i < lines.length; i++) {
		const h = headingOf(lines[i], lines[i + 1] ?? '');
		if (h != null) take = /^raw transcript\b/.test(h);
		else if (take) out.push(lines[i].replace(/\[\d{2}:\d{2}:\d{2}[^\]]{0,30}\]/g, ' ').replace(/^\s*\[[^\]]{0,60}\]\s*$/, '').trim());
	}
	return prose(out.join('\n'));
}

/** Synced posts: the text between the sync markers, without headings, reposts and the people quoted. @param {string} md */
export function posts(md) {
	const t = clean(md);
	const a = t.indexOf('<!-- x-sync:start -->');
	const b = t.indexOf('<!-- x-sync:end -->', a);
	if (a < 0 || b < 0) return '';
	const out = [];
	let skip = false;
	for (const l of stripFences(t.slice(a + 21, b)).split('\n')) {
		if (/^#+\s/.test(l)) {
			skip = /\b(repost|retweet|rt)\b/i.test(l);
			out.push('');
		} else if (!skip) out.push(l);
	}
	return prose(out.join('\n'));
}

/**
 * Prompt files kept by a logger: each input is a heading, a metadata comment and a text block. Only inputs whose sender the
 * original tool recorded count: a label set by default, or on pasted text, is no evidence.
 * @param {string} md @returns {{ id: string, at: number, raw: string }[]}
 */
export function promptFile(md) {
	const out = [];
	for (const part of md.replace(/\r\n?/g, '\n').split(/^## Input\b/m).slice(1)) {
		const meta = part.match(/^<!-- [\w-]{1,40}: (\{[^\n]*\}) -->$/m);
		const open = part.match(/^(`{3,})text\n/m);
		if (!meta || !open || open.index === undefined) continue;
		let m;
		try {
			m = JSON.parse(meta[1]);
		} catch {
			continue;
		}
		if (m.kind !== 'prompt' || m.submitter !== 'user' || m.label_basis?.submitter !== 'source_evidence') continue;
		if (typeof m.record_id !== 'string' || !Number.isFinite(m.timestamp_ms)) continue;
		const body = part.slice(open.index + open[0].length);
		const end = body.indexOf('\n' + open[1] + '\n');
		if (end >= 0) out.push({ id: m.record_id, at: m.timestamp_ms, raw: body.slice(0, end) });
	}
	return out;
}

// A few words that answer what the agent just did. Too short to judge, but they show whether the message before was understood.
// A closed list of words, so a password, a name, a code or a pasted error can never pass as one.
const OPENS = /^(?:no|nope|not|wrong|that's not|that isn't|thats not|i meant|i said|i mean|i asked|undo|revert|stop|wait|não|errado)\b/;
const ALLOWED = new Set("no nope not wrong that that's thats this these those it its it's is isn't isnt was wasn't the a one ones other older newer old new first last second i me my meant mean said asked wanted want for to undo revert stop wait again instead still don't dont do did didn't what way like before after not yet please dude bro não isso este esse essa isto outro outra era errado quero queria o".split(' '));
/** @param {string} raw */
function correction(raw) {
	const t = raw.replace(/[‘’]/g, "'").replace(/^[WP] (?=\S)/, '').toLowerCase();
	const words = t.match(/[\p{L}']+/gu) ?? [];
	return OPENS.test(t) && /^[\p{L}' ,.!?]+$/u.test(t) && words.length <= 8 && words.every((w) => ALLOWED.has(w));
}

/** A message typed or dictated to an agent. Any sign of a paste drops all of it. @param {string} raw @returns {{ text?: string, drop?: string, correction?: string }} */
export function typedMessage(raw) {
	if (raw.length > 20_000) return { drop: 'too long to be typed' };
	const t = clean(raw);
	const lines = t.split('\n');
	if (/^\s*This session is being continued/.test(t)) return { drop: 'summary' };
	if (/<\/?[a-z][\w-]{0,40}(\s[^<>\n]{0,300})?\/?>|<[a-z][\w-]{2,40}\s+\w+=/i.test(t)) return { drop: 'tagged content' };
	if (/```|~~~|^\s*>/m.test(t) || lines.some((l) => looksPasted(bare(l)))) return { drop: 'code, log or quote' };
	if (lines.some((l) => /^\s*(#{1,6}\s|\|.*\||[-*]\s+\*\*)/.test(l)) || lines.filter((l) => l.trim()).length > 25) return { drop: 'formatted document' };
	if (/^\s*(you are|you're|act as|your (task|role|job) is)\b/im.test(t) || /\b(use|run|here is|here's) (this|the) prompt\b/i.test(t)) return { drop: 'agent brief' };
	if (fromOthers(t)) return { drop: 'mail or chat' };
	if (/(^|\n)\s*[*_]{2}/.test(t) && lines.length > 4) return { drop: 'formatted document' };
	const text = prose(t.split('\n').map((l) => l.trim()).join('\n'));
	if (hasSecret(bare(t))) return { drop: 'possible secret' };
	if (text.length > 4000) return { drop: 'too long to be typed' };
	if ((text.match(/\p{L}{2,}/gu) ?? []).length < 4) return { drop: 'too short', ...(correction(text) ? { correction: text } : {}) };
	return { text };
}

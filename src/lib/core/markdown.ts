// A small Markdown renderer for reports written into the journal folder: headings, paragraphs, lists, quotes,
// tables, bold, italics and [[wiki links]]. Everything is escaped first, so file content cannot inject HTML.
// Learn asks for the "rich" kind, which adds fenced code, web links, superscripts, subscripts and rules. Only http and
// https addresses become links, and they open in a new tab.

function esc(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The rich kind of a line: code and links are set aside first, so nothing inside them is read as formatting. */
function richInline(s: string, link: (target: string) => string | null): string {
	const kept: string[] = [];
	const keep = (html: string) => `\0${kept.push(html) - 1}\0`;
	const anchor = (href: string, label: string) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
	// the ^ and _ are there for a selection and a screen reader, which would otherwise turn 4 to the power of 3 into 43
	// (and 2 to the power of 7/8 into 2^7/8, so what is more than one number or name keeps its brackets)
	const raised = (tag: 'sup' | 'sub', t: string) => {
		const whole = /^-?[\p{L}\p{N}.]+$/u.test(t);
		const unseen = (x: string) => `<span class="sr-only">${x}</span>`;
		return `${unseen(`${tag === 'sup' ? '^' : '_'}${whole ? '' : '('}`)}<${tag}>${t}</${tag}>${whole ? '' : unseen(')')}`;
	};
	const out = inline(
		s
			.replace(/\0/g, '')
			.replace(/(`+)(.+?)\1(?!`)/g, (_, _t, code: string) => keep(`<code>${esc(code.trim())}</code>`))
			.replace(/\\([\\`*_{}[\]()#+.!|^~>-])/g, (_, c: string) => keep(esc(c)))
			.replace(/\[((?:[^\[\]]|\[[^\[\]]*\])+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)(?:\s+"[^"]*")?\)/g, (_, label: string, href: string) => keep(anchor(href, inline(label, () => null))))
			.replace(/https?:\/\/[^\s<>"'`\0]*[^\s<>"'`\0.,;:!?)\]*]/g, (href) => keep(anchor(href, esc(href))))
			.replace(/(?<=[\p{L}\p{N})])\*(?=[\p{L}\p{N}(])/gu, () => keep('*')), // 4*3*2 is a product, not italics
		link
	)
		.replace(/&lt;(sup|sub)&gt;(.*?)&lt;\/\1&gt;/g, (_, tag: 'sup' | 'sub', t: string) => raised(tag, t))
		.replace(/(?<=[\p{L}\p{N})\]])\^(?:\{([^{}]+)\}|\(([^()]+)\)|(-?[\p{L}\p{N}]+(?:\.\p{N}+)?))/gu, (_, a?: string, b?: string, c?: string) => raised('sup', (a ?? b ?? c)!));
	// a link's label may itself hold code that was set aside
	let done = out;
	for (let i = 0; i < 3 && done.includes('\0'); i++) done = done.replace(/\0(\d+)\0/g, (_, n) => kept[Number(n)] ?? '');
	return done;
}

function inline(s: string, link: (target: string) => string | null): string {
	return esc(s)
		.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t: string, label?: string) => {
			const href = link(t.trim());
			const text = label ?? t;
			return href ? `<a href="${esc(href)}">${text}</a>` : text;
		})
		.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
		.replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>')
		.replace(/`([^`]+)`/g, '<code>$1</code>');
}

export function renderMarkdown(md: string, link: (target: string) => string | null = () => null, rich = false): string {
	const line = rich ? richInline : inline;
	const lines = (rich ? md.replace(/\r\n?/g, '\n') : md).replace(/^---\n[\s\S]*?\n---\n/, '').split('\n');
	const out: string[] = [];
	let i = 0;
	while (i < lines.length) {
		const l = lines[i];
		if (!l.trim()) {
			i++;
			continue;
		}
		const fence = rich && l.match(/^\s*(`{3,}|~{3,})/)?.[1];
		if (fence) {
			const code: string[] = [];
			for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) code.push(lines[i]);
			i++;
			out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
			continue;
		}
		if (rich && /^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
			out.push('<hr>');
			i++;
			continue;
		}
		const h = l.match(/^(#{1,4})\s+(.*)$/);
		if (h) {
			const n = Math.min(4, h[1].length + 1);
			out.push(`<h${n}>${line(h[2], link)}</h${n}>`);
			i++;
			continue;
		}
		if (/^>\s?/.test(l)) {
			const q: string[] = [];
			while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
			if (rich) q[0] = q[0].replace(/^\[!\w+\][+-]?\s*/, ''); // the marker of a callout in a note app
			out.push(`<blockquote>${q.map((x) => line(x, link)).join('<br>')}</blockquote>`);
			continue;
		}
		if (/^\s*[-*]\s+/.test(l)) {
			const items: string[] = [];
			while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ''));
			out.push(`<ul>${items.map((x) => `<li>${line(x, link)}</li>`).join('')}</ul>`);
			continue;
		}
		if (/^\s*\d+[.)]\s+/.test(l)) {
			const items: string[] = [];
			const start = Number(l.match(/^\s*(\d+)/)![1]);
			while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ''));
			out.push(`<ol${start > 1 ? ` start="${start}"` : ''}>${items.map((x) => `<li>${line(x, link)}</li>`).join('')}</ol>`);
			continue;
		}
		if (/^\|.*\|\s*$/.test(l)) {
			const rows: string[][] = [];
			while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) {
				const cells = lines[i++].trim().slice(1, -1).split(/(?<=(?<!\\)(?:\\\\)*)\|/).map((c) => c.trim().replace(/\\\|/g, '|')); // \| is a bar inside a cell
				if (!cells.every((c) => /^:?-{3,}:?$/.test(c))) rows.push(cells);
			}
			const [head, ...body] = rows;
			out.push(
				`<table><thead><tr>${(head ?? []).map((c) => `<th>${line(c, link)}</th>`).join('')}</tr></thead><tbody>${body
					.map((r) => `<tr>${r.map((c) => `<td>${line(c, link)}</td>`).join('')}</tr>`)
					.join('')}</tbody></table>`
			);
			continue;
		}
		const p: string[] = [lines[i++]];
		while (i < lines.length && lines[i].trim() && !(rich && /^\s*(`{3}|~{3})/.test(lines[i])) && !/^(#{1,4}\s|>|\s*[-*]\s|\s*\d+[.)]\s|\|.*\|\s*$)/.test(lines[i])) p.push(lines[i++]);
		out.push(`<p>${p.map((x) => line(x, link)).join('<br>')}</p>`);
	}
	return out.join('\n');
}

import { renderMarkdown } from '$lib/core/markdown';
import { notesForOwner } from '$lib/server/coach/notes';

export const load = () => {
	const n = notesForOwner();
	if (!n) return { where: null, instructions: '', files: [], log: [] };
	// the heading is the file's name, which the page shows itself
	const html = (text: string) => renderMarkdown(text.replace(/^# .*\n+/, ''));
	return { where: n.where, instructions: renderMarkdown(n.instructions.replace(/^# .*\n+/, '')), files: n.files.map((f) => ({ file: f.file, html: html(f.text), empty: !/^- /m.test(f.text) })), log: n.log.map((l) => ({ day: l.day, html: html(l.text) })) };
};

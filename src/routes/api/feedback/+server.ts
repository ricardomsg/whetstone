import { json, error } from '@sveltejs/kit';
import { findFeedback, listFeedback, resolve, setStatus, startSession, type Route, type Status } from '$lib/server/feedback';

const ROUTES = ['coach', 'code'];
const STATUSES = ['open', 'started', 'done', 'dropped'];

/** Filed feedback, newest first: ?route=code|coach and ?status=open,started (the default) or ?status=all. One item with ?id=. */
export const GET = ({ url }) => {
	const id = url.searchParams.get('id');
	if (id) return json({ item: findFeedback(id) });
	const route = url.searchParams.get('route');
	if (route && !ROUTES.includes(route)) error(400, 'route must be coach or code');
	const raw = url.searchParams.get('status') ?? 'open,started';
	const status = raw === 'all' ? undefined : (raw.split(',').filter((s) => STATUSES.includes(s)) as Status[]);
	return json({ items: listFeedback({ route: (route as Route) ?? undefined, status }) });
};

/** Change an item: { id, action: done | drop | reopen | start, resolution? }. Closing one says so in the chat. */
export const POST = async ({ request }) => {
	const b = (await request.json().catch(() => null)) ?? {};
	if (typeof b.id !== 'string') error(400, 'id is required');
	const f = findFeedback(b.id);
	const said = typeof b.resolution === 'string' ? b.resolution : '';
	switch (b.action) {
		case 'done':
			if (!said.trim()) error(400, 'say what was done');
			if (f.status === 'done') error(409, 'it is already closed');
			return json({ item: resolve(f.id, 'done', said) });
		case 'drop':
			if (f.status === 'dropped') error(409, 'it is already closed');
			return json({ item: resolve(f.id, 'dropped', said) });
		case 'reopen':
			// a standing note from before the coach kept notes lives in the notes now: open again, it would be copied there twice
			if (f.route === 'coach') error(409, "it is in the coach's notes now");
			return json({ item: setStatus(f.id, 'open') });
		case 'start': {
			const r = await startSession([f.id]);
			if (!r.started.length) error(409, r.why ?? 'It could not be started');
			return json({ item: findFeedback(f.id) });
		}
		default:
			error(400, 'action must be done, drop, reopen or start');
	}
};

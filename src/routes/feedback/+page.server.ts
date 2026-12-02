import { fail } from '@sveltejs/kit';
import { listFeedback, sessionHookSet, setStatus, startSession } from '$lib/server/feedback';

export const load = () => {
	const all = listFeedback();
	const live = (s: string) => s === 'open' || s === 'started';
	return {
		coach: all.filter((f) => f.route === 'coach' && live(f.status)),
		code: all.filter((f) => f.route === 'code' && live(f.status)),
		closed: all.filter((f) => !live(f.status)).slice(0, 60),
		canStart: sessionHookSet()
	};
};

export const actions = {
	drop: async ({ request }) => {
		setStatus(String((await request.formData()).get('id')), 'dropped');
	},
	reopen: async ({ request }) => {
		setStatus(String((await request.formData()).get('id')), 'open');
	},
	start: async ({ request }) => {
		const ids = (await request.formData()).getAll('id').map(String);
		const r = await startSession(ids);
		if (!r.started.length) return fail(409, { problem: r.why ?? 'It could not be started.' });
	}
};

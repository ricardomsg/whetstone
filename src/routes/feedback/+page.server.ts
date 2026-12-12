import { fail } from '@sveltejs/kit';
import { listFeedback, sessionHookSet, setStatus, startSession } from '$lib/server/feedback';
import { adoptStanding } from '$lib/server/coach/notes';

export const load = () => {
	adoptStanding();
	const all = listFeedback();
	const live = (s: string) => s === 'open' || s === 'started';
	return {
		code: all.filter((f) => f.route === 'code' && live(f.status)),
		// standing notes from before the coach kept notes, still waiting to be moved there (its Preferences file had no room)
		waiting: all.filter((f) => f.route === 'coach' && live(f.status)).length,
		closed: all.filter((f) => !live(f.status)).slice(0, 60),
		canStart: sessionHookSet()
	};
};

export const actions = {
	drop: async ({ request }) => {
		setStatus(String((await request.formData()).get('id')), 'dropped');
	},
	reopen: async ({ request }) => {
		const id = String((await request.formData()).get('id'));
		if (listFeedback().find((f) => f.id === id)?.route === 'coach') return fail(409, { problem: "That one is in the coach's notes now. Tell the coach in the chat to change it." });
		setStatus(id, 'open');
	},
	start: async ({ request }) => {
		const ids = (await request.formData()).getAll('id').map(String);
		const r = await startSession(ids);
		if (!r.started.length) return fail(409, { problem: r.why ?? 'It could not be started.' });
	}
};

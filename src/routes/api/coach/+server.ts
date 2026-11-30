import { json, error } from '@sveltejs/kit';
import { runCoach } from '$lib/server/coach';
import { lastDay } from '$lib/core/coach';
import { env } from '$lib/server/env';

/** Run the coach for a day; without one, for the last day that ended at 05:00. */
export const POST = async ({ request }) => {
	const b = await request.json().catch(() => ({}));
	const day = b.day ?? lastDay(Date.now(), env.timezone);
	if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) error(400, 'day must be YYYY-MM-DD');
	const r = await runCoach(day, !!b.force);
	return json(r, { status: r.status === 'failed' ? 502 : 200 });
};

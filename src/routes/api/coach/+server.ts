import { json, error } from '@sveltejs/kit';
import { runCoach } from '$lib/server/coach';
import { addDays, lastDay } from '$lib/core/coach';
import { localDate } from '$lib/server/dates';
import { env } from '$lib/server/env';

/** Run the coach for a day; without one, for the last day that ended at 05:00, or with `now` for the day so far and today's session. */
export const POST = async ({ request }) => {
	const b = await request.json().catch(() => ({}));
	const last = lastDay(Date.now(), env.timezone);
	const day = b.day ?? (b.now ? addDays(last, 1) : last);
	if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) error(400, 'day must be YYYY-MM-DD');
	const r = await runCoach(day, !!b.force, b.now && !b.day ? localDate() : undefined);
	return json(r, { status: r.status === 'failed' ? 502 : 200 });
};

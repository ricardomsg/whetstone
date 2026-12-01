import { json, error } from '@sveltejs/kit';
import * as E1 from '$lib/server/exercises/e1';

export const POST = async ({ request }) => {
	const b = await request.json();
	if (b.action === 'next') return json(E1.next(b.lang === 'pt-PT' ? 'pt-PT' : 'en', { dailySessionId: b.ds ?? null }));
	if (b.action === 'submit') return json(await E1.submit(String(b.attemptId), String(b.answer ?? '')));
	error(400, 'unknown action');
};

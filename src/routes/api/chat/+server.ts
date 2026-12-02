import { json } from '@sveltejs/kit';
import { peek, say, thread } from '$lib/server/chat';

/** The chat so far; with ?peek, only when its newest answer arrived. */
export const GET = ({ url }) => json(url.searchParams.has('peek') ? peek() : thread());

/** Say something: { text, path }. The message is saved at once and the answer is written when it is ready. */
export const POST = async ({ request }) => {
	const b = (await request.json().catch(() => null)) ?? {};
	return json(say(b.text, b.path));
};

import { json, error } from '@sveltejs/kit';
import { asText, attach, check, fresh, newTopic, overview, resend, retry, say, sync, syncWaiting, view } from '$lib/server/learn';

/** With ?topic=, one topic after fetching what is new in its thread, or with &as=text the words said in it so far; without, the list of topics. */
export const GET = async ({ url }) => {
	const topic = url.searchParams.get('topic');
	if (topic === null) {
		await syncWaiting();
		return json(overview());
	}
	if (url.searchParams.get('as') === 'text') return json(asText(topic));
	view(topic); // refuses a topic that does not exist before anything is fetched
	const notice = await sync(topic);
	return json({ ...view(topic), notice });
};

/** { action: new | say | retry | check | resend | fresh | attach, … }. A message is saved at once and sent afterwards; its answer comes with a later GET. */
export const POST = async ({ request }) => {
	const b = (await request.json().catch(() => null)) ?? {};
	switch (b.action) {
		case 'new':
			return json(newTopic(b.title, b.want, b.key));
		case 'say':
			return json(say(b.topic, b.text, b.key));
		case 'retry':
			return json(retry(b.topic, b.id));
		case 'check':
			return json(await check(b.topic, b.id));
		case 'resend':
			return json(resend(b.topic, b.id));
		case 'fresh':
			return json(fresh(b.topic, b.key));
		case 'attach':
			return json(await attach(b.topic, b.thread));
		default:
			error(400, 'action must be new, say, retry, check, resend, fresh or attach');
	}
};

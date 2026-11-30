import { renderMarkdown } from '$lib/core/markdown';
import { coachFor } from '$lib/server/coach';
import { redirect } from '@sveltejs/kit';
import { planToday, todayPlan } from '$lib/server/planner';

export const load = () => {
	const t = todayPlan();
	const review = coachFor(t.plan.date);
	return { ...t, coachHtml: review ? renderMarkdown(review.md.replace(/^# .*\n/, '')) : null };
};

export const actions = {
	default: async ({ request }) => {
		const f = await request.formData();
		planToday(Number(f.get('minutes')) || 15, String(f.get('lang') || 'en'));
		redirect(303, '/today');
	}
};

import { renderMarkdown } from '$lib/core/markdown';
import { EXERCISES, langLabel } from '$lib/content/exercises';
import { coachFor } from '$lib/server/coach';
import { redirect } from '@sveltejs/kit';
import { dayPlan, pickDay, planFor, type PlanStep } from '$lib/server/planner';
import { heldCount, releaseHeld } from '$lib/server/services';

export const load = ({ url }) => {
	const t = dayPlan(pickDay(url.searchParams.get('day')));
	const review = coachFor(t.plan.date);
	return { ...t, held: heldCount(), coachHtml: review ? renderMarkdown(review.md.replace(/^# .*\n/, '')) : null };
};

export const actions = {
	release: async ({ url }) => {
		releaseHeld();
		const day = url.searchParams.get('day');
		redirect(303, day ? `/today?day=${encodeURIComponent(day)}` : '/today');
	},
	rebuild: async ({ request, url }) => {
		const f = await request.formData();
		const minutes = Number(f.get('minutes')) || 15;
		const row = planFor(pickDay(url.searchParams.get('day')), minutes, String(f.get('lang') || 'en'));
		const placed = row.plan as PlanStep[];
		const name = (s: { exercise: string; lang: string }) => `${EXERCISES[s.exercise]?.title ?? s.exercise} (${langLabel(s.lang)})`;
		// what the coach chose that the time did not hold, so a shorter plan does not look like a lost step
		const left = (coachFor(row.date)?.steps ?? []).filter((c) => !placed.some((p) => p.coach && p.exercise === c.exercise && (p.lang === c.lang || c.exercise === 'B2'))).map(name);
		return { rebuilt: { at: row.createdAt, minutes, steps: placed.length, coached: placed.some((p) => p.coach), left } };
	}
};

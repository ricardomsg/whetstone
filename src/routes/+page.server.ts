import { calendar, dayPlan, pickDay, todayCheckin } from '$lib/server/planner';
import { snapshot, streak, skillTrends } from '$lib/server/analytics';
import { dueCount, countWhere } from '$lib/server/services';
import { runs } from '$lib/server/benchmark';
import { listHistory } from '$lib/server/history';
import { dueThreads } from '$lib/server/exercises/threads';
import { env } from '$lib/server/env';

export const load = ({ url }) => {
	const day = pickDay(url.searchParams.get('day'));
	const session = dayPlan(day); // before the calendar, which reads the plans that exist
	const lastBench = runs().find((r) => r.finishedAt);
	const trends = skillTrends(14);
	return {
		displayName: env.displayName,
		checkin: todayCheckin(),
		...session,
		calendar: calendar(day, url.searchParams.get('month')),
		snapshot: snapshot().map((s) => ({ ...s, spark: (trends[s.dim] ?? []).map((p) => p.r7) })),
		streak: streak(),
		due: dueCount(),
		threadsDue: dueThreads(),
		inbox: countWhere('vocab_entry', "stage = 'inbox'"),
		openTots: countWhere('tot_log', "resolution = 'open'"),
		benchDue: !lastBench || Date.now() - lastBench.finishedAt! > 28 * 86400_000,
		lastBench: lastBench?.finishedAt ?? null,
		recent: listHistory({ limit: 4 }).rows
	};
};

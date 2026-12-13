<script lang="ts">
	import { localDate } from '$lib/core/ids';
	import LineChart from '$lib/components/LineChart.svelte';
	import RecallChart from '$lib/components/RecallChart.svelte';
	import { EXERCISES } from '$lib/content/exercises';
	let { data } = $props();
	const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
	const d = (s: string) => day.format(new Date(s));
	const dimsWithData = $derived(Object.keys(data.trends).filter((k) => data.trends[k].some((p: any) => p.n > 0)));
	const pct = (v: number | null) => (v == null ? null : Math.round(v * 100));
	const fl = $derived(data.fluency.slice(-30));
	const res = $derived(data.resume.slice(-30));
</script>

<div class="heading">
	<div><div class="eyebrow">Review</div><h1>Progress</h1></div>
	<div class="range" role="group" aria-label="Range">
		{#each [7, 28, 90] as n}<a aria-current={data.days === n ? 'page' : undefined} href="?days={n}">{n} days</a>{/each}
	</div>
</div>

<div class="summary row small">
	<b>{data.streak}-day streak</b>
	<span>{data.state.days} check-in days recorded</span>
	<span>{data.overrides} score override{data.overrides === 1 ? '' : 's'} logged</span>
	<a href="/attempts">All attempts →</a>
</div>
<h2>Skills <span class="small muted">7-day rolling mean</span></h2>
<div class="grid2 charts">
	{#each dimsWithData as k}
		{@const recent = data.trends[k].findLast(p => p.r7 != null)}
		<section class="panel" style:--series-1={`var(--c-${k}, var(--accent))`}>
			<div class="row"><b class="spacer">{data.dims[k]}</b>
				{#if recent}<span class="tiny muted">Latest · {d(recent.date)}</span><strong class="num">{Math.round(recent.r7!)}</strong>{/if}
			</div>
			<LineChart title={data.dims[k]} labels={data.trends[k].map(p => d(p.date))} series={[{ name: '7-day mean', values: data.trends[k].map(p => p.r7) }]} />
		</section>
	{:else}<p class="muted">No scored attempts in this range. <a href="/drills">Train</a></p>{/each}
</div>
<div class="grid2 insights">
	<section><h2>Where you struggle</h2>
		{#if data.weak.length}
			<ol class="weak">{#each data.weak as w}<li><div class="bar"><i style:width={100 * w.failRate + '%'}></i></div><b>{w.label}</b> <span class="muted small">— {Math.round(w.failRate * 100)}% of {w.attempts} attempts needed help or scored under 60</span></li>{/each}</ol>
		{:else}<p class="muted">Needs at least five attempts in an area.</p>{/if}
	</section>
	<section><h2>Benchmark</h2>
		{#if data.bench.length}
			{#if data.bench.length >= 2}
				<LineChart title="Benchmark scores" labels={data.bench.map((b) => d(localDate(b.startedAt, data.timezone)))} series={[{ name: 'Word retrieval', values: data.bench.map((b) => (b.results as any)?.WR ?? null) }, { name: 'Fluency', values: data.bench.map((b) => (b.results as any)?.FL ?? null) }]} />
			{/if}
			<table class="small results">
				<thead><tr><th>Date</th><th>Lang</th><th>Set</th><th>Retrieval</th><th>Unaided</th><th>TOT rate</th><th>Fluency words</th><th>Precision</th></tr></thead>
				<tbody>{#each data.bench as b}{@const r = b.results as any}<tr><td data-label="Date">{new Date(b.startedAt).toLocaleDateString('en-GB')}</td><td data-label="Lang">{b.lang}</td><td data-label="Set">{b.parallelSet}</td><td data-label="Retrieval">{r?.WR != null ? Math.round(r.WR) : '—'}</td><td data-label="Unaided">{pct(r?.unaidedRate) ?? '—'}%</td><td data-label="TOT rate">{pct(r?.totRate) ?? '—'}%</td><td data-label="Fluency words">{r?.fluencyValid != null ? Math.round(r.fluencyValid) : '—'}</td><td data-label="Precision">{r?.PR != null ? Math.round(r.PR) : '—'}</td></tr>{/each}</tbody>
			</table>
		{:else}
			<p class="muted">No benchmark yet. <a href="/benchmark">Take the first one</a>: it is the measure of real progress.</p>
		{/if}
	</section>
</div>

<h2>Vocabulary</h2>
<div class="tiles">
	<div class="tile"><div class="v">{data.funnel.inbox}</div><div class="l">in the inbox</div></div>
	<div class="tile"><div class="v">{data.funnel.learning}</div><div class="l">learning</div></div>
	<div class="tile"><div class="v">{data.funnel.active}</div><div class="l">active</div></div>
	<div class="tile"><div class="v">{data.funnel.totCards}</div><div class="l">tip-of-the-tongue cards</div></div>
	<div class="tile"><div class="v">{data.funnel.sticky}</div><div class="l">sticky words</div></div>
</div>
<div class="grid2 charts">
	<section class="panel"><h2>Tip-of-the-tongue rate in drills, by week</h2>
		{#if data.tot.some(w => w.en != null || w.pt != null)}
			<LineChart title="TOT rate" unit="%" labels={data.tot.map((w: any) => (w.weeksAgo ? `-${w.weeksAgo}w` : 'now'))} series={[{ name: 'English', values: data.tot.map((w: any) => pct(w.en)) }, { name: 'Português', values: data.tot.map((w: any) => pct(w.pt)) }]} />
		{:else}<p class="muted">No retrieval attempts in the last 12 weeks.</p>{/if}
		<p class="muted small">Real-life captures, last 12 weeks: {data.tot.reduce((a: number, w: any) => a + w.logEn, 0)} English, {data.tot.reduce((a: number, w: any) => a + w.logPt, 0)} Portuguese.</p>
	</section>
	<section class="panel"><h2>Word Rush</h2>
		{#if fl.length}
			<LineChart title="Fluency valid words" yMax={Math.max(30, ...fl.map(f => Math.max(f.valid, f.base ?? 0)))} labels={fl.map((f: any) => d(localDate(f.t, data.timezone)))} series={[{ name: 'Valid words', values: fl.map((f: any) => f.valid) }, { name: 'Your baseline', values: fl.map((f: any) => f.base) }]} />
		{:else}<p class="muted">No sprints yet.</p>{/if}
	</section>
	<section class="panel"><h2>Conversation recall</h2>
		{#if data.threadRecall.length}
			<RecallChart points={data.threadRecall} />
			<p class="small muted">Recall score (coverage and correctness) against time since the recap was captured, for attempts in the last {data.days} days. Different conversations vary in difficulty.</p>
		{:else}<p class="muted">Capture a <a href="/capture/recap">conversation recap</a>, confirm its key points and return when recall is due. Graded attempts appear here.</p>{/if}
	</section>
	<section class="panel"><h2>Resuming work</h2>
		{#if res.length}
			<LineChart title="Resume scores" labels={res.map((r: any) => d(localDate(r.t, data.timezone)))} series={[{ name: 'Recall', values: res.map((r: any) => (r.exercise === 'D2' ? r.score : null)) }, { name: 'Note quality', values: res.map((r: any) => (r.exercise === 'D1' ? r.score : null)) }]} />
		{:else}<p class="muted">No notes or resume drills yet.</p>{/if}
	</section>
</div>
<h2>Your state</h2>
<p class="muted">Check-in days recorded: {data.state.days}. Correlations with sleep, energy, stress and exercise are planned.</p>
<h2>Score disputes</h2>
<p class="muted small">Attempts from the last {data.days} days with a successful rubric grade. Each attempt counts once, even if you edited its score several times. Whole-score disputes count for the drill, but not for an individual criterion.</p>
{#each data.disputes as drill}
	<div class="panel">
		<b>{EXERCISES[drill.exercise]?.title ?? drill.exercise}</b>
		<p>{drill.disputed} of {drill.judged} judged attempts disputed ({Math.round(drill.rate * 100)}%).</p>
		<table class="small">
			<thead><tr><th>Criterion</th><th>Disputed / judged</th><th>Share</th></tr></thead>
			<tbody>{#each drill.criteria as c}<tr><td>{c.criterion.replaceAll('_', ' ')}</td><td>{c.disputed} / {c.judged}</td><td>{Math.round(c.rate * 100)}%</td></tr>{/each}</tbody>
		</table>
	</div>
{:else}<p class="muted">No rubric-graded attempts in this range.</p>{/each}


<style>
	.range { display: flex; padding: 3px; border: 1px solid var(--line); background: var(--rail-bg); border-radius: 9px; }
	.range a { flex: 1; text-align: center; padding: 10px 14px; white-space: nowrap; color: var(--muted); font-weight: 550; font-size: var(--small); }
	.range a:hover { color: var(--accent); }
	.range a[aria-current] { background: var(--panel); color: var(--accent); box-shadow: 0 1px 5px #0002; border-radius: 6px; }
	.summary { gap: 10px 24px; padding-block: 14px; color: var(--muted); border-block: 1px solid var(--line); }
	.summary b { color: var(--text); }
	.summary a { margin-left: auto; }
	h2 span { font: 450 var(--small) var(--font); letter-spacing: 0; margin-left: 10px; }
	.charts { align-items: start; }
	.charts .panel:only-child { grid-column: 1 / -1; }
	@container (min-width: 1000px) {
		.charts:has(> :nth-child(3):last-child) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
		.charts:has(> :nth-child(3):last-child) .panel { padding-inline: 18px; }
		.charts:has(> :nth-child(3):last-child) .panel .row { display: grid; grid-template-columns: 1fr auto; gap: 4px; }
		.charts:has(> :nth-child(3):last-child) .panel strong { grid-column: 2; grid-row: 1/3; }
	}
	.charts .panel { margin: 0; padding-block: 20px 10px; }
	.charts strong { font: 510 2.4rem/1 var(--serif); color: var(--series-1); }
	.charts h2 { font-size: 1.4rem; }
	.tiles { margin-bottom: 32px; }
	.tile { background: none; border: none; padding: 10px 0; border-top: 2px solid var(--line); border-radius: 0; }
	.tile .v { font: 500 2rem var(--serif); }
	.insights { gap: 5cqi; }
	.insights section { container-type: inline-size; }
	.weak { list-style: none; margin: 0; padding: 0; }
	.weak li { margin-bottom: 18px; font-size: var(--small); }
	.weak .bar { margin-bottom: 6px; height: 4px; }
	.weak i { background: var(--warm); }
	@container (max-width: 760px) {
		.grid2 { grid-template-columns: 1fr; }
		.insights { gap: 0; }
		.results thead { display: none; }
		.results tr { display: grid; grid-template-columns: 1fr 1fr; margin-top: 16px; }
		.results td { padding-inline: 0; }
		.results td::before { content: attr(data-label); display: block; color: var(--muted); font-size: var(--tiny); }
	}
	@container (max-width: 380px) {
		.charts .panel .row { display: grid; grid-template-columns: 1fr auto; gap: 4px; }
		.charts .panel strong { grid-column: 2; grid-row: 1/3; }
	}
	@container (max-width: 520px) {
		.range { width: 100%; }
		.range a { padding-inline: 4px; }
		.summary { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: var(--tiny); }
		.summary a { margin: 0; }
	}
</style>

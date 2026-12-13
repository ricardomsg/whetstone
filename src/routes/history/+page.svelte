<script lang="ts">
	import { page } from '$app/state';
	import { EXERCISES, langLabel } from '$lib/content/exercises';
	import Ico from '$lib/components/Ico.svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	let { data } = $props();

	const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
	const time = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
	const groups = $derived.by(() => {
		const out: { day: string; rows: typeof data.rows }[] = [];
		for (const r of data.rows) {
			const d = day(r.at);
			if (out.at(-1)?.day !== d) out.push({ day: d, rows: [] });
			out.at(-1)!.rows.push(r);
		}
		return out;
	});
	function href(p: Record<string, string | undefined>) {
		const q = new URLSearchParams(page.url.searchParams);
		q.delete('before');
		for (const [k, v] of Object.entries(p)) v ? q.set(k, v) : q.delete(k);
		const s = q.toString();
		return s ? `?${s}` : '?';
	}
	const exs = ['A1', 'A2', 'A4', 'A8', 'B2', 'B3', 'E1', 'D1', 'D2'];
	const tot = $derived(Object.fromEntries(data.totals.map((t) => [t.exercise, t])));
	const tone = (s: number | null) => (s == null ? '' : s >= 80 ? 'good' : s >= 50 ? 'warn' : 'bad');
	const cov = $derived(data.coverage.filter((c) => ['A1', 'A2', 'A4', 'A8'].includes(c.exercise)));
	import { goto } from '$app/navigation';
	let width = $state(0);
	const wide = $derived(width > 910);
</script>


<div class="heading">
	<div><div class="eyebrow">Review</div><h1>History</h1></div>
	<a href="/dashboard" class="btn">Progress <ChevronRight size={16}/></a>
</div>
<p class="muted">Everything you have practised, with what you answered and how it scored.</p>
<div class="layout" bind:clientWidth={width}>
	<details class="panel roster" open={wide}>
		<summary>Roster covered</summary>
		<p class="small muted">Items you have seen do not come back until you have been through the rest.</p>
		{#each cov as c}
			<div class="coverage">
				<div class="row small"><span>{EXERCISES[c.exercise].title}</span><b class="tiny">{langLabel(c.lang)}</b><span class="spacer"></span><span class="num tiny muted">{c.seen}/{c.total}</span></div>
				<div class="bar"><i style:width={(100 * c.seen) / c.total + '%'}></i></div>
			</div>
		{/each}
	</details>
	<section>
		<div class="filters">
			<select aria-label="Drill" onchange={e => goto(href({ ex: e.currentTarget.value }))}>
				<option value="" selected={!data.filters.exercise}>All drills</option>
				{#each exs as e}
					<option value={e} selected={data.filters.exercise === e}>{EXERCISES[e].title}{tot[e] ? ` (${tot[e].n})` : ''}</option>
				{/each}
			</select>
			<select aria-label="Language" onchange={e => goto(href({ lang: e.currentTarget.value }))}>
				<option value="" selected={!data.filters.lang}>Both languages</option>
				<option value="en" selected={data.filters.lang === 'en'}>English</option>
				<option value="pt-PT" selected={data.filters.lang === 'pt-PT'}>Português</option>
			</select>
			<label><input type="checkbox" checked={data.filters.unfinished} onchange={() => goto(href({ all: data.filters.unfinished ? undefined : '1' }))}/> Include unfinished</label>
		</div>
		{#each groups as g}
			<h2>{g.day}</h2>
			<div class="list">
				{#each g.rows as r}
					{@const m = EXERCISES[r.exercise]}
					<a class="list-item" href="/history/{r.id}">
						<span class="time tiny muted num">{time(r.at)}</span>
						<Ico icon={m.icon} skill={m.skill} size={36}/>
						<div class="spacer">
							<div class="row"><b>{r.title}</b><span class="tag">{langLabel(r.lang)}</span>{#if r.bench}<span class="tag">benchmark</span>{/if}{#if r.overridden}<span class="tag warn">disputed</span>{/if}</div>
							<div class="tiny muted"><span class="mobile">{time(r.at)} · </span>{m.title}{r.subtitle ? ` · ${r.subtitle}` : ''}</div>
						</div>
						{#if r.score != null}<span class="tag {tone(r.score)} num">{r.score}</span>{:else if !r.finished}<span class="tag">open</span>{/if}
						<ChevronRight size={16} color="var(--faint)" />
					</a>
				{/each}
			</div>
		{:else}
			<div class="panel flat"><p class="muted">Nothing here yet. Everything you practise will be listed.</p></div>
		{/each}
		{#if data.more}
			<a class="btn block" href={href({ before: String(data.rows.at(-1)?.at) })}>Older</a>
		{/if}
	</section>
</div>

<style>
	.layout { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 4cqi; align-items: start; margin-top: 24px; }
	.roster { grid-column: 2; grid-row: 1; padding: 18px; margin: 0; }
	summary { font: 520 1.42rem var(--serif); }
	.coverage { margin-block: 20px 8px; }
	.coverage .bar { margin-top: 6px; height: 4px; }
	.filters { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
	select { flex: 1 1 170px; padding: 8px; font-size: .92rem; }
	label { display: flex; align-items: center; margin: 0; gap: 8px; cursor: pointer; min-height: 44px; }
	h2 { font-size: 1.48rem; margin-bottom: 8px; }
	.list { border-top: 1px solid var(--line); margin-bottom: 20px; }
	.list-item { padding-block: 16px; }
	.spacer .row { gap: 6px; margin-bottom: 3px; }
	.tag.num { font-size: 1rem; }
	.mobile { display: none; }
	@container (max-width: 910px) {
		.layout { display: flex; flex-direction: column; gap: 14px; }
		.layout > * { width: 100%; }
		.roster { padding: 4px 14px; }
	}
	@container (max-width: 520px) {
		.time, .list-item :global(.ico-bubble) { display: none; }
		.mobile { display: inline; }
		.filters { gap: 4px; }
		select { font-size: 1rem; }
		h2 { margin-top: 18px; }
	}
</style>

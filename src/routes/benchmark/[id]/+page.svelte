<script lang="ts">
	import Edge from '$lib/components/Edge.svelte';
	let { data } = $props();
	const href: Record<string, string> = { A1: '/x/a1', A2: '/x/a2', A4: '/x/a4' };
	const res = $derived(data.run.results as any);
</script>

<div class="eyebrow">{data.run.lang === 'pt-PT' ? 'Português' : 'English'} · set {data.run.parallelSet}</div>
<h1>Benchmark</h1>
<div class="panel">
	{#each data.steps as s}
		<div class="step">
			<div class="row">
				<b>{s.label}</b>
				<span class="small num muted">{s.done}/{s.count}</span>
				<span class="spacer"></span>
				<span>{s.avg != null ? Math.round(s.avg) : s.scored != null && s.done >= s.count ? 'not scored' : ''}</span>
				{#if s.scored != null && s.done > 0}<span class="tiny faint">{s.scored} of {s.done} checked</span>{/if}
				{#if s.done >= s.count}<span class="tag good">done</span>{/if}
			</div>
			<Edge total={s.count} done={s.done}/>
			{#if data.current?.key === s.key}<a class="btn primary" href="{href[s.key]}?bench={data.run.id}">Next item →</a>{/if}
		</div>
	{/each}
</div>
{#if data.steps.some((s) => s.scored != null && s.done >= s.count && s.avg == null)}
	<p class="muted small">Word Rush needs one checked round of each kind for a fluency result, so this run has none.</p>
{/if}
{#if res}
	<div class="tiles" style="margin-top:12px">
		<div class="tile"><div class="v">{res.WR != null ? Math.round(res.WR) : '—'}</div><div class="l">word retrieval</div></div>
		<div class="tile"><div class="v">{res.totRate != null ? Math.round(res.totRate * 100) + '%' : '—'}</div><div class="l">tip-of-the-tongue rate</div></div>
		<div class="tile"><div class="v">{res.fluencyValid != null ? Math.round(res.fluencyValid) : '—'}</div><div class="l">fluency words per sprint</div></div>
		<div class="tile"><div class="v">{res.PR != null ? Math.round(res.PR) : '—'}</div><div class="l">precision</div></div>
	</div>
	<p class="muted small">Plotted on the Progress page. The next run uses a different, matched set.</p>
{:else}
	<p class="muted small">Each "Next item" opens one item and brings you back here. Items come from a reserved set you never practise.</p>
{/if}
<style>
	.step + .step { padding-top: 26px; }
	.row { margin-bottom: 10px; }
	.btn { margin-top: 16px; }
</style>

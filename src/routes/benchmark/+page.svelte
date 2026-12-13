<script lang="ts">
	import Guidance from '$lib/components/Guidance.svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Clock from '@lucide/svelte/icons/clock-3';
	let { data } = $props();
</script>

<div class="eyebrow">Assessment</div>
<h1>Benchmark</h1>
<Guidance code="BENCH" />
<form method="POST" class="panel">
	<div class="row small muted"><Clock size={17}/> About 15 minutes · every four weeks</div>
	<h2>Choose one language</h2>
	<div class="row">
		<button class="primary" name="lang" value="en" disabled={!data.sets.en}>Start in English <ArrowRight size={17}/></button>
		<button name="lang" value="pt-PT" lang="pt-PT" disabled={!data.sets.pt}>Começar em português <ArrowRight size={17}/></button>
	</div>
</form>

<h2>Past runs</h2>
<div class="list">
	{#each data.runs as r}
		<a class="list-item" href="/benchmark/{r.id}">
			<div class="spacer"><b>{new Date(r.startedAt).toLocaleDateString('en-GB')}</b><div class="small muted">{r.lang} · set {r.parallelSet}</div></div>
			<span class="tag" class:good={r.finishedAt != null}>{r.finishedAt ? 'finished' : 'unfinished'}</span>
			<ArrowRight size={16}/>
		</a>
	{:else}<p class="muted">None yet.</p>{/each}
</div>

<style>
	.list { border-top: 1px solid var(--line); padding-top: 8px; }
	button { flex: 1 1 240px; justify-content: space-between; min-height: 52px; }
</style>

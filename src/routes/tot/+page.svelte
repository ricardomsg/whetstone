<script lang="ts">
	let { data } = $props();
	const fmt = (t: number) => new Date(t).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
</script>

<div class="heading">
	<div><div class="eyebrow">Words</div><h1>Tip-of-the-tongue log</h1></div>
	<a class="btn primary" href="/capture/tot">Capture</a>
</div>
{#each data.rows as r}
	<article class="panel">
		<div class="row tiny muted"><span class="tag">{r.lang === 'pt-PT' ? 'PT' : 'EN'}</span>{fmt(r.capturedAt)}</div>
		<p class="definition">{r.meaning}</p>
		{#if r.interlopers}<p class="muted small">Came to mind: {r.interlopers}</p>{/if}
		{#if r.word}
			<div class="row"><b>{r.word}</b><span class="small muted">{r.resolution?.replace('_', ' ')}</span></div>
		{:else}<a class="btn" href="/tot/{r.id}">Find it →</a>{/if}
	</article>
{:else}
	<p class="panel muted">Nothing captured yet.</p>
{/each}

<script lang="ts">
	let { total, done, current = 0 }: { total: number; done: number; current?: number } = $props();
</script>

<div aria-hidden="true" class="edge">
	{#if total > 36}
		<i style:--filled={(100 * done / total) + '%'}></i>
	{:else}
		{#each Array.from({ length: total }) as _, i}
			<i class:complete={i < done} class:active={i + 1 === current && i >= done}></i>
		{/each}
	{/if}
</div>

<style>
	.edge { display: flex; align-items: stretch; gap: 3px; height: 8px; margin-inline: 2px; transform: skewX(-22deg); }
	i { flex: 1; background: linear-gradient(to right, var(--accent) var(--filled, 0%), var(--track, var(--panel-3)) 0%); }
	.complete { background: var(--accent); animation: hone .24s ease-out; }
	.active { background: var(--accent-line); box-shadow: inset 0 0 0 1px var(--accent); }
	@keyframes hone { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0); } }
</style>

<script lang="ts">
	let { points }: { points: { id: string; delayMs: number; score: number; lang: string }[] } = $props();
	const maxDays = $derived(Math.max(1, ...points.map((p) => p.delayMs / 86400_000)));
	let width = $state(430);
	const x = (ms: number) => 38 + (ms / 86400_000 / maxDays) * (width - 66);
	const y = (score: number) => 165 - score * 1.4;
</script>

<div class="viz">
	<!-- Measure a fixed-height sibling so changing the SVG size cannot resize the observed element. -->
	<div bind:clientWidth={width}></div>
	<p class="tiny muted"><span>● English</span> <b>■ Português</b> · Each point opens its attempt.</p>
	<svg viewBox="0 0 {width} 220" role="group" aria-label="Conversation recall scores versus days since capture">
		{#each [0, 50, 100] as score}
			<line x1="38" y1={y(score)} x2={width - 28} y2={y(score)} stroke="var(--line)" stroke-dasharray="3 4" />
			<text x="30" y={y(score) + 4} text-anchor="end">{score}</text>
		{/each}
		{#each [0, maxDays / 2, maxDays] as day}<text x={x(day * 86400_000)} y="188" text-anchor="middle">{day.toFixed(1)}</text>{/each}
		<text x={width / 2} y="215" text-anchor="middle">Days since recap capture</text>
		{#each points as point}
			{@const label = `${point.score}% after ${(point.delayMs / 86400_000).toFixed(1)} days · ${point.lang}`}
			<g transform="translate({x(point.delayMs)} {y(point.score)})"><a href="/history/{point.id}" aria-label={label}>
				<title>{label}</title>
				<circle r="12" fill="transparent"/>
				{#if point.lang === 'pt-PT'}<rect x="-5" y="-5" width="10" height="10" fill="var(--series-2)"/>
				{:else}<circle r="5" fill="var(--series-1)"/>{/if}
			</a></g>
		{/each}
	</svg>
</div>

<style>
	span { color: var(--series-1); margin-right: 10px; }
	b { color: var(--series-2); font-weight: 450; }
	text { font: 12px var(--mono); fill: var(--axis); }
</style>

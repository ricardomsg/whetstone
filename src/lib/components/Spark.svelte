<script lang="ts">
	// The parent prints the latest value. Leave breaks in the line wherever days are missing.
	let { values, width = 110, height = 30 }: { values: (number | null)[]; width?: number; height?: number } = $props();
	const points = $derived(values.flatMap((v, i) => v == null ? [] : [{
		x: i / (values.length - 1 || 1) * (width - 6) + 3,
		y: height - 3 - v / 100 * (height - 6),
		start: values[i - 1] == null,
		end: values[i + 1] == null
	}]));
	const path = $derived(points.map(p => `${p.start ? 'M' : 'L'}${p.x},${p.y}`).join(''));
</script>

<svg {width} {height} viewBox="0 0 {width} {height}" aria-hidden="true">
	{#if path}<path d={path} fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />{/if}
	{#each points as p, i}
		{#if i === points.length - 1 || (p.start && p.end)}
			<circle cx={p.x} cy={p.y} r={i === points.length - 1 ? 3 : 2} fill="var(--series-1)" />
		{/if}
	{/each}
</svg>

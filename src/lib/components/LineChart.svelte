<script lang="ts">
	interface Series { name: string; values: (number | null)[] }
	let { labels, series, yMax = 100, yMin = 0, unit = '', title = '' }: { labels: string[]; series: Series[]; yMax?: number; yMin?: number; unit?: string; title?: string } = $props();
	const uid = $props.id();
	const colors = ['var(--series-1)', 'var(--series-2)'];
	const H = 180, L = 42, R = 27, T = 12, B = 27;
	let width = $state(400);
	const W = $derived(Math.max(200, width));
	const x = (i: number) => L + (labels.length <= 1 ? .5 : i / (labels.length - 1)) * (W - L - R);
	const y = (v: number) => T + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - T - B);
	const ticks = $derived([yMin, (yMin + yMax) / 2, yMax]);
	const intervals = $derived(Math.min(labels.length - 1, Math.max(1, Math.floor((W - L - R) / 68))));
	const fmt = (v: number | null) => v == null ? '—' : `${Math.round(v * 10) / 10}${unit}`;
	let hover = $state<number | null>(null);
	function move(e: PointerEvent) {
		if (!labels.length) return;
		const r = (e.currentTarget as SVGElement).getBoundingClientRect();
		const frac = ((e.clientX - r.left) / r.width * W - L) / (W - L - R);
		hover = Math.round(Math.min(1, Math.max(0, frac)) * (labels.length - 1));
	}
	// Close each area at its own baseline. Never draw across missing days.
	function segments(values: (number | null)[]) {
		const runs: { x: number; y: number; i: number }[][] = [];
		values.forEach((v, i) => {
			if (v == null) return;
			if (values[i - 1] == null) runs.push([]);
			runs.at(-1)!.push({ x: x(i), y: y(v), i });
		});
		return runs;
	}
</script>

<div class="viz">
	<!-- Measure a fixed-height sibling so changing the SVG size cannot resize the observed element. -->
	<div bind:clientWidth={width}></div>
	{#if series.length > 1}
		<div class="legend">{#each series as s, k}<span><i style:color={colors[k]} class:dashed={k === 1}></i>{s.name}</span>{/each}</div>
	{/if}
	<svg viewBox="0 0 {W} {H}" role="img" aria-label={title} onpointermove={move} onpointerdown={move} onpointerleave={() => hover = null}>
		<defs>
			<linearGradient id={uid} x2="0" y2="1">
				<stop stop-color={colors[0]} stop-opacity=".19" />
				<stop offset="1" stop-color={colors[0]} stop-opacity=".01" />
			</linearGradient>
		</defs>
		{#each ticks as t}
			<line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--grid)" stroke-dasharray={t === yMin ? undefined : '3 4'} />
			<text x={L - 7} y={y(t) + 4} text-anchor="end">{fmt(t)}</text>
		{/each}
		{#each Array.from({ length: intervals + 1 }) as _, n}
			{@const i = intervals ? Math.round(n * (labels.length - 1) / intervals) : 0}
			<text x={x(i)} y={H - 5} text-anchor="middle">{labels[i]}</text>
		{/each}
		{#each series as s, k}
			{#each segments(s.values) as points}
				{@const d = 'M' + points.map(p => p.x + ',' + p.y).join('L')}
				{#if series.length === 1}
					<path d="{d} V{H-B} H{points[0].x}Z" fill="url(#{uid})" />
				{/if}
				<path {d} fill="none" stroke={colors[k]} stroke-width="2.4" stroke-dasharray={k ? '6 4' : undefined} stroke-linejoin="round" />
				{#each points as p, j}
					{#if labels.length <= 14 || !j || j === points.length - 1 || hover === p.i}
						{#if k}
							<rect x={p.x - 3.5} y={p.y - 3.5} width="7" height="7" fill={colors[k]} stroke="var(--panel)"/>
						{:else}
							<circle cx={p.x} cy={p.y} r={j === points.length - 1 ? 4.5 : 3.5} fill={colors[k]} stroke="var(--panel)" stroke-width="1.5" />
						{/if}
					{/if}
				{/each}
			{/each}
		{/each}
		{#if hover != null}<line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--axis)" />{/if}
	</svg>
	{#if hover != null && labels[hover]}
		<div class="tip" style:left={`clamp(0px, ${x(hover) - 90}px, 100% - 180px)`}>
			<div class="muted">{labels[hover]}</div>
			{#each series as s, k}<div><i style:color={colors[k]} class:dashed={k === 1}></i><b>{fmt(s.values[hover])}</b> {s.name}</div>{/each}
		</div>
	{/if}
	<details><summary class="muted small">Table</summary>
		<table class="small"><thead><tr><th></th>{#each series as s}<th>{s.name}</th>{/each}</tr></thead>
			<tbody>{#each labels as l, i}{#if series.some((s) => s.values[i] != null)}<tr><td>{l}</td>{#each series as s}<td>{fmt(s.values[i])}</td>{/each}</tr>{/if}{/each}</tbody>
		</table>
	</details>
</div>

<style>
	.viz { margin-top: 18px; }
	text { font: 12px var(--mono); fill: var(--axis); }
	svg { touch-action: pan-y; cursor: crosshair; }
	i { display: inline-block; vertical-align: middle; margin-right: 6px; border-top: 2px solid; width: 18px; }
	i.dashed { border-top-style: dashed; }
	.legend { flex-wrap: wrap; margin-bottom: 12px; }
	.tip { top: 0; width: 180px; box-shadow: var(--shadow); }
	details { margin-top: 8px; }
</style>

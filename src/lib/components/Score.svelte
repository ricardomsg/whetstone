<script lang="ts">
	let { score, label = '' }: { score: number | null; label?: string } = $props();
	const color = $derived(score == null ? 'var(--faint)' : score >= 80 ? 'var(--good)' : score >= 50 ? 'var(--warm)' : 'var(--bad)');
</script>

<div class="grade" style:--band={color}>
	<span class="eyebrow">{label} score</span>
	<div><b class="num">{score ?? '—'}</b><span class="tiny muted"> / 100</span></div>
	<div class="bar" aria-hidden="true"><i style:width={`${score ?? 0}%`}></i></div>
</div>

<style>
	.grade { flex: none; min-width: 106px; }
	.eyebrow { display: block; margin-bottom: 8px; }
	b { font: 520 3.2rem/1 var(--serif); letter-spacing: -.05em; color: var(--band); }
	.bar { transform: skewX(-22deg); }
	i { background: var(--band); animation: fill .32s ease-out; transform-origin: left; }
	@keyframes fill { from { transform: scaleX(0); } }
	@container (max-width: 490px) {
		.grade { display: flex; align-items: center; gap: 12px; width: 100%; }
		.eyebrow { margin: 0; }
		b { font-size: 2rem; }
		.bar { flex: 1; }
	}
</style>

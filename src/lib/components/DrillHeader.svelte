<script lang="ts">
	import { EXERCISES, langLabel } from '$lib/content/exercises';
	import { GUIDANCE } from '$lib/content/guidance';
	import Info from '@lucide/svelte/icons/info';
	import Guidance from './Guidance.svelte';
	import Edge from './Edge.svelte';
	let { code, n = 0, total = 0, lang = '', done = 0, guide = true }: { code: string; n?: number; total?: number; lang?: string; done?: number; guide?: boolean } = $props();
	const m = $derived(EXERCISES[code]);
	let open = $state(false);
</script>

<header>
	<div class="row nowrap">
		{#if m.kind === 'game'}<img src={m.illustration} alt="" width="76" height="62" />{/if}
		<div class="spacer">
			{#if m.skillName || lang}
				<div class="eyebrow" style:color={m.kind === 'game' ? m.colour : `var(--c-${m.skill})`}>{[m.skillName, langLabel(lang)].filter(Boolean).join(' · ')}</div>
			{/if}
			<h1>{m.title}</h1>
		</div>
		{#if guide && GUIDANCE[code]}
			<button class="ghost info" aria-label="Why this works" aria-expanded={open} onclick={() => (open = !open)}><Info size={20} /></button>
		{/if}
	</div>
	{#if m.kind === 'game'}<p class="muted small">{m.short}</p>{/if}
	{#if total > 1}
		<div class="row nowrap progress">
			<div class="spacer"><Edge {total} {done} current={n}/></div>
			<span class="muted tiny num">{Math.min(n, total)} of {total}</span>
		</div>
	{/if}
</header>
{#if guide}<Guidance {code} bind:open trigger={false} />{/if}

<style>
	header { margin-bottom: 22px; }
	h1 { margin: 4px 0 0; }
	img { margin-left: -6px; }
	.row { gap: 16px; }
	.info { width: 44px; margin-right: -10px; padding: 0; }
	.info[aria-expanded=true] { color: var(--accent); }
	.progress { margin-top: 14px; }
	@container (max-width: 530px) {
		header { margin-bottom: 12px; }
		p { font-size: .82rem; margin-bottom: 0; }
		img { display: none; }
		h1 { font-size: 1.84rem; }
		.progress { margin-top: 8px; }
		.row { gap: 8px; }
	}
</style>

<script lang="ts">
	import { EXERCISES, langLabel } from '$lib/content/exercises';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { PageData } from '../../routes/$types';
	let { plan, progress, compact = false }: Pick<PageData, 'plan' | 'progress'> & { compact?: boolean } = $props();
</script>

<div class="steps">
	{#each plan.plan as step, i}
		{@const m = EXERCISES[step.exercise]}
		{@const count = Math.min(step.count, progress[`${step.exercise}:${step.lang}`] ?? 0)}
		{@const complete = count >= step.count}
		<a class="step" class:complete href={complete && !compact ? undefined : `${step.href}&ds=${plan.id}&n=${Math.max(1, step.count - count)}`}>
			<span class="index">{#if complete}<Check size={18}/>{:else}{String(i+1).padStart(2, '0')}{/if}</span>
			<div class="copy">
				<div class="row"><b>{m.title}</b><span class="tag">{langLabel(step.lang)}</span></div>
				<p class="small muted">{step.reason}</p>
			</div>
			<span class="num small">{count}/{step.count}</span>
			{#if !complete || compact}
				{#if !compact}<span class="action">{count ? 'Continue' : 'Start'}</span>{/if}
				<ChevronRight size={17} />
			{/if}
		</a>
	{/each}
</div>

<style>
	.steps { container-type: inline-size; border-top: 1px solid var(--line); }
	.step { display: flex; padding: 21px 0; gap: 14px; align-items: center; border-bottom: 1px solid var(--line-soft); color: var(--text); }
	.step[href]:hover b, .action { color: var(--accent); }
	.index { font: .88rem var(--mono); color: var(--accent); align-self: flex-start; margin-top: 5px; }
	.copy { flex: 1; min-width: 0; }
	.copy b { font-size: 1.04rem; letter-spacing: -.02em; }
	p { margin: 4px 0 0; }
	.num { font: .875rem var(--mono); color: var(--muted); }
	.complete .index { color: var(--good); }
	.complete b { color: var(--muted); }
	.action { font-weight: 580; font-size: .9rem; }
	.step :global(svg) { color: var(--faint); }
	@container (max-width: 490px) {
		.step { gap: 8px; align-items: baseline; padding-block: 16px; }
		.step :global(svg) { align-self: center; }
		.action { display: none; }
		.copy b { font-size: 1rem; }
		.row { gap: 6px; }
	}
</style>

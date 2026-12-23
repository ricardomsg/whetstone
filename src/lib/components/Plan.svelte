<script lang="ts">
	import { EXERCISES, langLabel } from '$lib/content/exercises';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { PageData } from '../../routes/$types';
	let { plan, progress, done, past, compact = false }: Pick<PageData, 'plan' | 'progress' | 'done' | 'past'> & { compact?: boolean } = $props();
	const steps = $derived(plan.plan.filter((s) => s.count));
	const of = (s: { exercise: string; lang: string }, r: (typeof done)[number]) => r.exercise === s.exercise && (s.lang === 'mixed' || r.lang === s.lang);
	const others = $derived(done.filter((r) => !steps.some((s) => of(s, r))));
	const tone = (s: number | null) => (s == null ? '' : s >= 80 ? 'good' : s >= 50 ? 'warn' : 'bad');
</script>

{#snippet results(rows: typeof done, named = false)}
	<div class="results">
		{#each rows as r (r.id)}
			<a href="/history/{r.id}" aria-label="Look back at {r.title}{r.score == null ? '' : `, ${r.score}`}"><span class="title">{named ? `${EXERCISES[r.exercise].title}: ` : ''}{r.title}</span>{#if r.score != null}<b class="num {tone(r.score)}">{r.score}</b>{/if}</a>
		{/each}
	</div>
{/snippet}

<div class="steps">
	{#each steps as step, i}
		{@const m = EXERCISES[step.exercise]}
		{@const count = Math.min(step.count, progress[`${step.exercise}:${step.lang}`] ?? 0)}
		{@const complete = count >= step.count}
		{@const open = !complete || (compact && !past)}
		{@const rows = done.filter((r) => of(step, r))}
		<div class="item">
			<a class="step" class:complete href={open ? `${step.href}&ds=${plan.id}&n=${Math.max(1, step.count - count)}${past ? `&day=${plan.date}` : ''}` : undefined}>
				<span class="index">{#if complete}<Check size={18}/>{:else}{String(i+1).padStart(2, '0')}{/if}</span>
				<div class="copy">
					<div class="row"><b>{m.title}</b><span class="tag">{langLabel(step.lang)}</span></div>
					<p class="small muted">{step.reason}</p>
				</div>
				<span class="num small">{count}/{step.count}</span>
				{#if open}
					{#if !compact}<span class="action">{count ? 'Continue' : 'Start'}</span>{/if}
					<ChevronRight size={17} />
				{/if}
			</a>
			{#if rows.length}{@render results(rows)}{/if}
		</div>
	{:else}
		<p class="small muted item empty">Nothing in this plan can still be done.</p>
	{/each}
	{#if others.length}
		<div class="item"><p class="small muted also">Also practised</p>{@render results(others, true)}</div>
	{/if}
</div>

<style>
	.steps { container-type: inline-size; border-top: 1px solid var(--line); }
	.item { border-bottom: 1px solid var(--line-soft); }
	.empty { padding: 18px 0; }
	.also { padding-top: 16px; margin-bottom: 8px; }
	.step { display: flex; padding: 21px 0; gap: 14px; align-items: center; color: var(--text); }
	.step[href]:hover b, .action { color: var(--accent); }
	.index { font: .88rem var(--mono); color: var(--accent); align-self: flex-start; margin-top: 5px; }
	.copy { flex: 1; min-width: 0; }
	.copy b { font-size: 1.04rem; letter-spacing: -.02em; }
	p { margin: 4px 0 0; }
	.step .num { font: .875rem var(--mono); color: var(--muted); }
	.complete .index { color: var(--good); }
	.complete b { color: var(--muted); }
	.action { font-weight: 580; font-size: .9rem; }
	.step :global(svg) { color: var(--faint); }
	.results { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 0 18px 32px; margin-top: -8px; }
	.also + .results { padding-left: 0; margin-top: 0; }
	.results a { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; max-width: 100%; padding: 4px 10px; border: 1px solid var(--line-soft); border-radius: var(--radius-sm); background: var(--panel); color: var(--text); font-size: var(--small); }
	.results a:hover { border-color: var(--control); }
	.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.results b { flex: none; white-space: nowrap; font-size: var(--tiny); color: var(--muted); }
	.results b.good { color: var(--good); }
	.results b.warn { color: var(--warm); }
	.results b.bad { color: var(--bad); }
	@container (max-width: 490px) {
		.step { gap: 8px; align-items: baseline; padding-block: 16px; }
		.step :global(svg) { align-self: center; }
		.action { display: none; }
		.copy b { font-size: 1rem; }
		.row { gap: 6px; }
		.results { padding-left: 0; }
		.results a { min-height: 44px; }
	}
</style>

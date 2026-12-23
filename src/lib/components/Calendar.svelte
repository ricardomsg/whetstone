<script lang="ts">
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { calendar } from '$lib/server/planner';
	let { cal, day }: { cal: ReturnType<typeof calendar>; day: string } = $props();

	const utc = (d: string) => new Date(`${d}T00:00:00Z`);
	const blanks = $derived((utc(cal.days[0].date).getUTCDay() + 6) % 7); // weeks start on Monday
	const name = $derived(utc(cal.days[0].date).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }));
	const full = (d: string) => utc(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
	const STATE = { done: 'done', some: 'partly done', none: 'not done', closed: '' };
	const dayHref = (d: string) => (d === cal.today ? '/' : `/?day=${d}`);
	const monthHref = (m: string) => `/?day=${day}&month=${m}`;
</script>

<!-- a day's plan is made when it is opened, so passing over a day must not load it -->
<section aria-label="Calendar" data-sveltekit-preload-data="off" data-sveltekit-noscroll>
	<div class="row nowrap top">
		<h2 class="spacer">{name}</h2>
		{#if cal.before}<a class="btn ghost" href={monthHref(cal.before)} aria-label="Month before"><ChevronLeft size={18} /></a>{/if}
		{#if cal.after}<a class="btn ghost" href={monthHref(cal.after)} aria-label="Month after"><ChevronRight size={18} /></a>{/if}
	</div>
	<div class="grid">
		{#each ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as w}<span class="week tiny" aria-hidden="true">{w}</span>{/each}
		{#each cal.days as d, i (d.date)}
			{@const n = Number(d.date.slice(8))}
			{#if d.state === 'closed'}
				<span class="day closed num" style:grid-column={i ? undefined : blanks + 1}>{n}</span>
			{:else}
				<a class="day num" class:today={d.date === cal.today} style:grid-column={i ? undefined : blanks + 1} href={dayHref(d.date)} aria-current={d.date === day ? 'date' : undefined} aria-label="{full(d.date)}{d.date === cal.today ? ', today' : ''}, {STATE[d.state]}">{n}<i class={d.state}></i></a>
			{/if}
		{/each}
	</div>
	<div class="row tiny muted key" aria-hidden="true"><span><i class="done"></i> Done</span><span><i class="some"></i> Partly</span><span><i class="none"></i> Not done</span></div>
</section>

<style>
	h2 { margin: 0; }
	.top { gap: 2px; min-height: 44px; }
	.top .btn { width: 44px; padding: 0; }
	.grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; margin-top: 6px; }
	.week { text-align: center; color: var(--faint); padding-bottom: 4px; }
	.day { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5px; min-height: 44px; border-radius: var(--radius-sm); border: 1px solid transparent; font-size: .94rem; line-height: 1; color: var(--text); }
	.closed { color: var(--faint); opacity: .55; padding-bottom: 9px; }
	a.day:hover { background: var(--panel-2); color: var(--text); }
	.today { color: var(--accent); font-weight: 680; }
	.day[aria-current] { border-color: var(--accent); background: var(--accent-soft); }
	i { display: block; width: 18px; height: 4px; transform: skewX(-22deg); background: var(--panel-3); }
	i.done { background: var(--accent); }
	i.some { background: linear-gradient(to right, var(--accent) 50%, var(--panel-3) 50%); }
	.key { gap: 16px; margin-top: 10px; }
	.key span { display: inline-flex; align-items: center; gap: 7px; }
</style>

<script lang="ts">
	import { EXERCISES, langLabel } from '$lib/content/exercises';
	import Ico from '$lib/components/Ico.svelte';
	import Check from '@lucide/svelte/icons/check';
	let { data } = $props();
	const done = (p: any) => Math.min(p.count, data.progress[`${p.exercise}:${p.lang}`] ?? 0);
</script>

<h1>Today's session</h1>
<p class="muted">{data.coached ? 'Built from what is due and what your coach chose after reading yesterday.' : 'Built from what is due, where you struggle, and what you have not practised lately.'}</p>
{#if data.coachHtml}<details class="panel coach"><summary><b>What your coach saw</b></summary><div class="review">{@html data.coachHtml}</div></details>{/if}
<form method="POST" action="?/rebuild" class="panel flat tight plan">
	<div class="row">
		<div class="chip-row">{#each [5, 15, 30] as m}<label class="choice"><input type="radio" name="minutes" value={m} checked={data.plan.minutes === m} /> {m} min</label>{/each}</div>
		<div class="chip-row">{#each [['en', 'English'], ['pt-PT', 'Português'], ['mixed', 'Both']] as [v, l]}<label class="choice"><input type="radio" name="lang" value={v} checked={data.plan.lang === v} /> {l}</label>{/each}</div>
		<button type="submit">Rebuild the plan</button>
	</div>
</form>
{#each data.plan.plan as p, i}
	{@const m = EXERCISES[p.exercise]}
	{@const d = done(p)}
	<div class="panel step" class:done={d >= p.count}>
		<div class="row nowrap">
			<Ico icon={m.icon} skill={m.skill} size={42} />
			<div style="flex:1;min-width:0">
				<div class="row title"><b>{i + 1}. {m.title}</b><span class="tag">{langLabel(p.lang)}</span><span class="faint small num">{d}/{p.count}</span></div>
				<div class="small muted">{p.reason}</div>
			</div>
			{#if d >= p.count}<span class="ok"><Check size={16} strokeWidth={3} /></span>{:else}<a class="btn primary" href="{p.href}&ds={data.plan.id}&n={Math.max(1, p.count - d)}">{d ? 'Continue' : 'Start'}</a>{/if}
		</div>
	</div>
{/each}
{#if data.held}<form method="POST" action="?/release" class="row small muted"><span>Your coach is holding back {data.held} review card{data.held === 1 ? '' : 's'} as of little use for now.</span><button class="ghost sm" type="submit">Bring them back</button></form>{/if}

<style>
	.coach summary { cursor: pointer; }
	.review :global(h2) { font-size: 1.05rem; margin-top: 16px; }
	.review :global(ul) { padding-left: 20px; margin: 6px 0; }
	.plan .row { justify-content: space-between; }
	.title { gap: 4px 8px; margin-bottom: 4px; }
	.step.done b { color: var(--muted); }
	@container (max-width: 720px) {
		.plan .chip-row, .plan button { width: 100%; }
		.plan .choice { flex: 1; padding-inline: 4px; }
		.plan .chip-row + .chip-row .choice:nth-child(2) { flex: 1.4; }
		.step > .row { flex-wrap: wrap; align-items: flex-start; }
		.step .btn { width: 100%; }
	}
	.ok { width: 30px; height: 30px; border-radius: 99px; display: grid; place-items: center; background: var(--accent); color: var(--accent-ink); flex: none; }
</style>

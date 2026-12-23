<script lang="ts">
	import Plan from '$lib/components/Plan.svelte';
	import { enhance } from '$app/forms';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	let { data, form } = $props();
	let rebuilding = $state(false);
	const time = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
	const day = $derived(data.past ? data.plan.date : '');
	const name = $derived(new Date(`${data.plan.date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }));
	const at = $derived(day ? `&day=${day}` : '');
</script>

<a href={day ? `/?day=${day}` : '/'} class="back"><ArrowLeft size={16}/> Home</a>
<h1>{day ? name : "Today's session"}</h1>
<p class="muted">{data.coached ? 'Built from what is due and what your coach chose after reading the day before.' : 'Built from what is due, where you struggle, and what you have not practised lately.'}</p>
{#if data.coachHtml}<details class="panel"><summary><b>What your coach saw</b></summary><div class="review">{@html data.coachHtml}</div></details>{/if}
<div class="layout">
	<section>
		<h2>Session plan</h2>
		<Plan plan={data.plan} progress={data.progress} done={data.done} past={data.past} />
		{#if data.held}<form method="POST" action="?/release{at}" class="row small muted"><span>Your coach is holding back {data.held} review card{data.held === 1 ? '' : 's'} as of little use for now.</span><button class="ghost sm" type="submit">Bring them back</button></form>{/if}
	</section>
	<form method="POST" action="?/rebuild{at}" class="panel" use:enhance={() => { rebuilding = true; return async ({ update }) => { await update({ reset: false }); rebuilding = false; }; }}>
		<h2>Adjust plan</h2>
		{#if form?.rebuilt}{@const r = form.rebuilt}
			<div class="flash" role="status">Rebuilt at {time(r.at)}: {r.steps} step{r.steps === 1 ? '' : 's'} in {r.minutes} minutes, {r.coached ? "from your coach's review" : 'from what is due and where you struggle'}.{#if r.left.length} Not enough time for: {r.left.join(', ')}. Choose a longer session to fit {r.left.length === 1 ? 'it' : 'them'}.{/if}</div>
		{/if}
		<fieldset>
			<legend class="eyebrow">Session length</legend>
			{#each [5, 15, 30] as m}<label class="choice"><input type="radio" name="minutes" value={m} checked={data.plan.minutes === m} /> {m} min</label>{/each}
		</fieldset>
		{#if data.coached}
			<input type="hidden" name="lang" value={data.plan.lang} />
			<p class="small muted">Your coach chose the games and languages; the length is yours.</p>
		{:else}
			<fieldset>
				<legend class="eyebrow">Language</legend>
				{#each [['en', 'English'], ['pt-PT', 'Português'], ['mixed', 'Both']] as [v, l]}<label class="choice"><input type="radio" name="lang" value={v} checked={data.plan.lang === v} /> {l}</label>{/each}
			</fieldset>
		{/if}
		<p class="small muted">Rebuilding starts the plan again: what you already did of it no longer counts, and stays in History.</p>
		<button class="primary block" type="submit" disabled={rebuilding}>{rebuilding ? 'Rebuilding…' : 'Rebuild the plan'}</button>
	</form>
</div>

<style>
	.review :global(ul) { padding-left: 20px; }
	.layout { display: grid; grid-template-columns: 1fr minmax(345px, 38%); gap: 4cqi; margin-top: 34px; align-items: start; }
	.panel, h2 { margin-top: 0; }
	details.panel { margin-top: 16px; }
	fieldset { border: 0; padding: 0; margin: 20px 0; display: flex; gap: 5px; flex-wrap: wrap; }
	legend { margin-bottom: 8px; }
	.choice { flex: 1; padding-inline: 4px; white-space: nowrap; }
	@container (max-width: 770px) {
		.layout { grid-template-columns: 1fr; margin-top: 20px; gap: 12px; }
		.panel { grid-row: 1; }
		fieldset { margin-block: 12px; }
	}
	@container (max-width: 320px) { .choice { font-size: .82rem; } }
</style>

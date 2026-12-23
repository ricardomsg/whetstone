<script lang="ts">
	import { EXERCISES, langLabel } from '$lib/content/exercises';
	import Ico from '$lib/components/Ico.svelte';
	import Spark from '$lib/components/Spark.svelte';
	import MessageCircleQuestion from '@lucide/svelte/icons/message-circle-question-mark';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import Bookmark from '@lucide/svelte/icons/bookmark';
	import Sun from '@lucide/svelte/icons/sun';
	import MessagesSquare from '@lucide/svelte/icons/messages-square';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Sliders from '@lucide/svelte/icons/sliders-horizontal';
	import Clock from '@lucide/svelte/icons/clock-3';
	import Languages from '@lucide/svelte/icons/languages';
	import Stone from '$lib/components/Stone.svelte';
	import Edge from '$lib/components/Edge.svelte';
	import Plan from '$lib/components/Plan.svelte';
	import Calendar from '$lib/components/Calendar.svelte';
	import Flame from '@lucide/svelte/icons/flame';
	import Trophy from '@lucide/svelte/icons/trophy';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	let { data } = $props();

	const hour = new Date().getHours();
	const greet = hour < 12 ? 'Good morning' : hour < 19 ? 'Good afternoon' : 'Good evening';
	const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
	const done = (p: any) => Math.min(p.count, data.progress[`${p.exercise}:${p.lang}`] ?? 0);
	const steps = $derived(data.plan.plan);
	const totalUnits = $derived(steps.reduce((a, p) => a + p.count, 0));
	const doneUnits = $derived(steps.reduce((a, p) => a + done(p), 0));
	const next = $derived(steps.find((p) => done(p) < p.count));
	const link = (p: any) => `${p.href}&ds=${data.plan.id}&n=${Math.max(1, p.count - done(p))}${data.past ? `&day=${data.plan.date}` : ''}`;
	const adjust = $derived(data.past ? `/today?day=${data.plan.date}` : '/today');
	const dayName = $derived(new Date(`${data.plan.date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }));
	const capture = [
		{ h: '/capture/tot', t: 'Tip of my tongue', s: "Save a meaning while it’s fresh", i: MessageCircleQuestion },
		{ h: '/sessions', t: 'Resume note', s: 'Choose a task before a break', i: Bookmark },
		{ h: '/capture/word', t: 'New word', s: 'A word met while reading', i: BookOpen },
		{ h: '/capture/recap', t: 'Recap', s: 'A conversation to remember', i: MessagesSquare },
		{ h: '/capture/missed', t: 'Missing in Portuguese', s: 'Only the English came?', i: Languages }
	];
	const skills = $derived(data.snapshot.filter((s) => s.ratings.length || s.r7 != null));
	const tone = (s: number | null) => (s == null ? '' : s >= 80 ? 'good' : s >= 50 ? 'warn' : 'bad');
</script>

<div class="heading">
	<div>
		<div class="eyebrow">{today}</div>
		<h1>{greet}{data.displayName ? `, ${data.displayName}` : ''}</h1>
	</div>
	{#if data.past}<a class="btn" href="/">Back to today</a>{:else if data.streak}<span class="row small streak"><Flame size={18} /> {data.streak}-day streak</span>{/if}
</div>

<section class="hero">
	<div class="art"><Stone /></div>
	<div class="session">
		<div class="row small"><Clock size={16}/> {data.plan.minutes} min <span class="sep"></span> {doneUnits} of {totalUnits} done</div>
		<h2>{data.past ? dayName : doneUnits >= totalUnits && totalUnits ? 'Done for today' : "Today’s session"}</h2>
		<Edge total={totalUnits} done={doneUnits} />
		<div class="row actions">
			{#if next}
				<a class="btn primary" href={link(next)} aria-label="{doneUnits ? 'Continue' : 'Start session'}: {EXERCISES[next.exercise].title}">{doneUnits ? 'Continue' : 'Start session'} <ArrowRight size={18}/></a>
			{/if}
			{#if next || !data.past}<a class="btn ghost" href={adjust}><Sliders size={16}/> Adjust</a>{/if}
		</div>
	</div>
</section>

<div class="columns">
	<div class="month"><Calendar cal={data.calendar} day={data.plan.date} /></div>
	<section class="plan">
		<div class="heading"><h2>Session plan</h2><a href={adjust} class="small">View plan <ArrowRight size={15}/></a></div>
		{#if data.past && !data.coached && !data.done.length}<p class="small muted">Your coach wrote no session for this day, so the plan is made from what is due and where you struggle.</p>{/if}
		<Plan plan={data.plan} progress={data.progress} done={data.done} past={data.past} compact />
		{#if !data.past}<div class="nudges">
			{#if data.threadsDue}<a href="/threads"><MessagesSquare size={19} /><b class="spacer">{data.threadsDue} conversation{data.threadsDue === 1 ? '' : 's'} due for recall</b><ChevronRight size={16} /></a>{/if}
			<a href="/checkin"><Sun size={20} /><span><b>Check-in</b><span class="small muted">{data.checkin ? 'Done today' : 'Six quick answers for today'}</span></span><ChevronRight size={16} /></a>
			{#if data.benchDue}<a href="/benchmark"><Trophy size={19} /><span><b>{data.lastBench ? 'Benchmark due' : 'First benchmark'}</b><span class="small muted">About 15 minutes, sets your baseline</span></span><ChevronRight size={16} /></a>{/if}
		</div>{/if}
	</section>
	<section class="capture">
		<h2>Quick capture</h2>
		{#each capture as c}
			<a href={c.h}><c.i size={19} /><span><b>{c.t}</b><span class="tiny muted">{c.s}</span></span><ChevronRight size={16} /></a>
		{/each}
		<details class="small muted">
			<summary>When to capture</summary>
			<p><b>Before a work break</b> · Choose your task, then tap Note. Save where you stopped and the next concrete action. When you return, open the session’s Notes.</p>
			<p><b>When a word won’t come</b> · Write the meaning you were reaching for while it is still fresh. One sentence is enough. Come back to the <a href="/tot">log</a> to resolve it and practise it later.</p>
		</details>
		{#if data.due || data.inbox || data.openTots}
			<div class="pending small">
				{#if data.due}<a href="/x/b2">{data.due} {data.due === 1 ? 'card' : 'cards'} due</a>{/if}
				{#if data.inbox}<a href="/words">{data.inbox} {data.inbox === 1 ? 'word' : 'words'} to confirm</a>{/if}
				{#if data.openTots}<a href="/tot">{data.openTots} word{data.openTots === 1 ? '' : 's'} still on the tip of your tongue</a>{/if}
			</div>
		{/if}
	</section>
</div>

{#if skills.length && !data.past}
	<div class="row" style="margin-top:26px"><h2 style="margin:0">Skills</h2><span class="spacer"></span><a class="small" href="/dashboard">Progress</a></div>
	<div class="skills">
		{#each skills as s}
			<a class="panel tight skill" style:--series-1={`var(--c-${s.dim})`} href="/dashboard">
				<div class="small muted">{s.label}</div>
				<div class="row nowrap" style="justify-content:space-between;align-items:flex-end">
					<div><span class="v num">{s.r7 != null ? Math.round(s.r7) : '—'}</span><span class="tiny faint" style="margin-left:5px">7-day</span></div>
					<Spark values={s.spark} />
				</div>
				<div class="tiny faint num">{#each s.ratings as r}{r.lang === 'all' ? '' : langLabel(r.lang) + ' '}rating {Math.round(r.rating)}&nbsp;&nbsp;{/each}</div>
			</a>
		{/each}
	</div>
{/if}

{#if data.recent.length && !data.past}
	<div class="row" style="margin-top:26px"><h2 style="margin:0">Latest</h2><span class="spacer"></span><a class="small" href="/history">History</a></div>
	<div class="panel flat" style="padding:2px 12px">
		<div class="list">
			{#each data.recent as r}
				{@const m = EXERCISES[r.exercise]}
				<a class="list-item" href="/history/{r.id}">
					<Ico icon={m.icon} skill={m.skill} size={32} />
					<div style="flex:1;min-width:0"><b>{r.title}</b><div class="tiny muted">{m.title} · {langLabel(r.lang)}</div></div>
					{#if r.score != null}<span class="tag {tone(r.score)} num">{r.score}</span>{/if}
				</a>
			{/each}
		</div>
	</div>
{/if}

<style>
	.streak { gap: 6px; color: var(--accent); font-weight: 580; }
	.hero { position: relative; isolation: isolate; overflow: hidden; background: light-dark(#e8e7de, #292e30); border-radius: var(--radius); }
	.art { position: absolute; z-index: -1; width: min(55%, 550px); right: 0; top: 50%; transform: translateY(-50%); }
	.session { width: 52%; max-width: 500px; padding: clamp(24px, 4cqi, 46px); --track: light-dark(#c6c7bf, #52595a); }
	.session h2 { font-size: clamp(2rem, 4.7cqi, 3.35rem); margin: 18px 0; letter-spacing: -.032em; }
	.session .small { color: var(--muted); font-weight: 540; gap: 8px; }
	.sep { height: 3px; width: 3px; border-radius: 50%; background: currentColor; margin: 0 3px; }
	.actions { margin-top: 30px; gap: 8px; }
	.actions .primary { gap: 18px; padding: 13px 20px; }
	.actions .ghost { color: var(--text); }
	.columns { margin-top: 38px; display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); grid-template-rows: auto 1fr; column-gap: 5cqi; }
	.plan { grid-column: 1; grid-row: 1 / span 2; }
	.month { grid-column: 2; margin-bottom: 30px; }
	.plan > p { margin: 0 0 14px; }
	h2 { margin: 0; }
	.columns .heading { margin-bottom: 14px; }
	.heading a { min-height: 32px; display: flex; align-items: center; gap: 6px; font-weight: 570; }
	.capture h2 { padding-bottom: 14px; border-bottom: 1px solid var(--line); }
	.capture > a, .nudges a { display: flex; align-items: center; gap: 14px; color: var(--text); padding-block: 13px; border-bottom: 1px solid var(--line-soft); }
	.columns a:hover b, .columns a:hover :global(svg:first-child) { color: var(--accent); }
	.columns a > span { flex: 1; }
	.columns a > span span { display: block; }
	.columns :global(svg) { color: var(--muted); }
	.capture b, .nudges b { font-size: .94rem; font-weight: 610; }
	.nudges { margin-top: 24px; padding-inline: 18px; background: var(--panel); border: 1px solid var(--line-soft); border-radius: var(--radius); }
	.nudges a:last-child { border: 0; }
	.nudges :global(svg:first-child) { color: var(--accent); }
	details { margin-top: 6px; }
	.pending { display: grid; gap: 8px; margin-top: 16px; }
	@container (max-width: 740px) {
		.columns { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; gap: 26px; margin-top: 26px; }
		.columns > :global(*) { grid-area: auto; margin: 0; }
		.session { width: 62%; }
		.art { right: -9%; top: 0; transform: none; }
		.actions .primary { padding-inline: 14px; gap: 8px; }
		.actions .ghost { padding-inline: 6px; }
	}
	@container (max-width: 540px) {
		.session { width: 100%; padding: 20px 16px 16px; }
		.art { width: min(55%, 220px); right: -5%; top: 0; }
		.session h2 { max-width: 7ch; font-size: 2rem; line-height: .96; margin: 10px 0 20px; }
		.session .small { font-size: .8rem; gap: 4px; }
		.actions { margin-top: 16px; }
		.actions .primary { flex: 1; }
		.actions .ghost { padding-inline: 10px; }
		.nudges { padding-inline: 12px; }
		.nudges a { gap: 10px; }
	}
	@container (max-width: 350px) {
		.art { top: 16px; right: -8%; }
		.actions :is(.primary, .ghost) { padding-inline: 5px; font-size: .88rem; }
	}
	.skills { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 228px), 1fr)); gap: var(--gap); margin-top: 12px; }
	.skill { margin: 0; color: var(--text); }
	.skill:hover { color: var(--text); border-color: var(--line); }
	.skill .v { font-size: 1.6rem; font-weight: 720; letter-spacing: -0.02em; }
</style>

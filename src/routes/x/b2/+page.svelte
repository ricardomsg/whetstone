<script lang="ts">
	import { page } from '$app/state';
	import { tick, onMount } from 'svelte';
	import { dayBack, post } from '$lib/api';
	import DrillHeader from '$lib/components/DrillHeader.svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';

	const lang = page.url.searchParams.get('lang') ?? undefined;
	const ds = page.url.searchParams.get('ds');
	const back = dayBack(page.url) ?? '/today';
	let cur = $state<any>(null);
	let answer = $state('');
	let hints = $state<any[]>([]);
	let res = $state<any>(null);
	let retry = $state<{ free?: boolean; note?: string } | null>(null);
	let busy = $state(false);
	let err = $state('');
	let input: HTMLInputElement | undefined = $state();
	const G = [
		[1, 'Again'],
		[2, 'Hard'],
		[3, 'Good'],
		[4, 'Easy']
	] as const;

	async function next() {
		err = '';
		res = null;
		answer = '';
		hints = [];
		retry = null;
		try {
			cur = await post('/api/b2', { action: 'next', lang, ds });
			await tick();
			input?.focus();
		} catch (e) {
			err = String(e);
		}
	}
	onMount(() => next());

	async function submit(giveUp = false) {
		if (busy) return;
		busy = true;
		try {
			const r = await post('/api/b2', { action: 'answer', attemptId: cur.attemptId, text: giveUp ? null : answer });
			if (r.retry) {
				retry = r;
				answer = '';
				input?.focus();
			} else res = r;
		} catch (e) {
			err = String(e);
		}
		busy = false;
	}
	async function hint() {
		const r = await post('/api/b2', { action: 'hint', attemptId: cur.attemptId });
		if (r.reveal) submit(true);
		else hints = [...hints, r];
		input?.focus();
	}
	async function grade(g: number) {
		await post('/api/b2', { action: 'grade', attemptId: cur.attemptId, grade: g });
		next();
	}
	function onkey(e: KeyboardEvent) {
		// The coach and navigation can stay open alongside a drill.
		if (e.target instanceof Element && e.target.closest('nav, dialog')) return;
		if (res && ['1', '2', '3', '4'].includes(e.key)) grade(Number(e.key));
		if (res && e.key === 'Enter') grade(res.computedGrade);
	}
</script>

<svelte:window onkeydown={onkey} />
<DrillHeader code="B2" lang={cur?.lang ?? ''} />
<p class="muted small">Follow-up practice for words from your own writing, Definition → word, your <a href="/words">inbox</a> and your <a href="/tot">tip-of-the-tongue log</a>. Recall each word when its card is due.</p>
{#if err}<p class="flash bad">{err}</p>{/if}

{#if cur?.capped}
	<p class="flash">Daily cap reached ({cur.cap} reviews). The rest waits for tomorrow; the cap is in Settings.</p>
	<a class="btn" href={ds ? back : '/'}>Done</a>
{:else if cur?.empty}
	<p class="flash">Nothing due. {cur.done} reviewed today.</p>
	<a class="btn" href={ds ? back : '/'}>Done</a>
{:else if cur}
	<div class="panel prompt">
		<div class="row small muted progress"><span class="num">{cur.done} of {cur.cap} today</span>{#if cur.sticky}<span class="tag bad">sticky word</span>{/if}{#if cur.tags.includes('own')}<span class="tag warn">from your writing</span>{/if}{#if cur.tags.includes('tot_item')}<span class="tag warn">was on the tip of your tongue</span>{/if}</div>
		<div class="eyebrow">{cur.mode === 'gap' ? 'Fill the gap' : 'Produce the word'}{cur.pos ? ` · ${cur.pos}` : ''}</div>
		{#if cur.yours}<p class="muted small">You wrote: “{cur.yours}”</p>{/if}
		<p class="definition">{cur.prompt}</p>
		{#if cur.mode === 'gap'}<p class="muted small">{cur.definition}</p>{/if}
		{#if !res}
			<form class="answer" onsubmit={(e) => (e.preventDefault(), submit())}><input bind:this={input} aria-label="Your answer" class="big-input" bind:value={answer} placeholder="Type the word…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" /><button class="primary lg" type="submit" disabled={!answer.trim() || busy} aria-label="Check"><ArrowRight size={20} /></button></form>
			{#if busy}<p class="muted small">Checking…</p>{:else if retry}<p class="flash warn">{retry.free ? retry.note : `Not it. ${retry.note ?? ''} Try again, take a hint, or reveal.`}</p>{/if}
			<div class="row" style="margin-top:8px">
				<button onclick={hint} disabled={busy}>{hints.length >= 4 ? 'Reveal' : `Hint ${hints.length + 1}`}</button>
				<span class="spacer"></span>
				<button class="ghost" disabled={busy} onclick={() => submit(true)}>Show the word</button>
			</div>
			{#if hints.length}<ol class="hints">{#each hints as h}<li><span class="muted">{h.label}:</span> {h.text}</li>{/each}</ol>{/if}
		{/if}
	</div>
	{#if res}
		<div class="panel pop {res.correct ? 'accent' : 'bad'}">
			<span class="tag {res.correct ? 'good' : 'bad'}">{res.correct ? 'Produced' : 'Not produced'}</span>
			<div class="word-big" style="margin:6px 0">{res.target}</div>
			{#if res.spelling}<p class="muted small">Spelling: {res.spelling}</p>{/if}
			<p class="muted small">Suggested grade <b style="color:var(--text)">{res.gradeName}</b>: {res.why}. Press Enter to accept, or choose another.</p>
			<div class="grades">{#each G as [g, l]}<button class:primary={g === res.computedGrade} onclick={() => grade(g)}>{l} <span class="kbd">{g}</span></button>{/each}</div>
		</div>
	{/if}
{/if}

<style>
	.progress { margin-bottom: 18px; }
	.grades button { min-height: 52px; }
	.grades { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 10px; }
	@container (max-width: 560px) { .grades { grid-template-columns: 1fr 1fr; } }
</style>

<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { dayBack, post } from '$lib/api';
	import DrillHeader from '$lib/components/DrillHeader.svelte';
	import Feedback from '$lib/components/Feedback.svelte';

	const lang = page.url.searchParams.get('lang') ?? 'en';
	const ds = page.url.searchParams.get('ds');
	const back = dayBack(page.url) ?? '/today';
	let total = $state(1); // set by the server, which counts the day's exercises
	let cur = $state<any>(null);
	let answer = $state('');
	let res = $state<any>(null);
	let done = $state(0);
	let busy = $state(false);
	let err = $state('');
	let pasted = $state<string[]>([]);

	async function next() {
		err = '';
		pasted = [];
		res = null;
		answer = '';
		cur = null;
		try {
			cur = await post('/api/e1', { action: 'next', lang, ds });
			// a reopened page starts after the exercises already graded
			total = Math.max(1, cur.total ?? 1);
			done = cur.empty ? total : total - cur.left;
		} catch (e) {
			err = String(e).replace('Error: ', '');
		}
	}
	onMount(() => next());
	async function submit() {
		busy = true;
		err = '';
		pasted = [];
		try {
			res = await post('/api/e1', { action: 'submit', attemptId: cur.attemptId, answer });
			done += 1;
		} catch (e) {
			err = String(e).replace('Error: ', '');
			pasted = (e as { data?: { pasted?: string[] } }).data?.pasted ?? [];
		}
		busy = false;
	}
</script>

<DrillHeader code="E1" {lang} n={done + (res ? 0 : 1)} {total} {done} />
{#if cur?.last && !res}<p class="small muted"><a href="/history/{cur.last.attemptId}">Back to your last grade</a> ({cur.last.score})</p>{/if}
{#if cur?.empty}
	<p class="flash">Nothing left from your coach for this day in this language.</p>
	<a class="btn" href={ds ? back : '/'}>Done</a>
{:else if cur}
	<div class="panel accent">
		<div class="row"><b>{cur.task.title}</b><span class="spacer"></span><span class="tiny faint num">about {cur.task.minutes} min</span></div>
		<p class="pre">{cur.task.instruction}</p>
		{#if cur.task.material}<blockquote class="pre">{cur.task.material}</blockquote>{/if}
		{#if cur.task.kind === 'prompt'}<p class="small muted">An assistant that sees only your answer will say what it understood. {cur.task.hidden ? `It has to get ${cur.task.hidden === 1 ? 'one thing' : `${cur.task.hidden} things`} right, and you see ${cur.task.hidden === 1 ? 'it' : 'them'} after you submit. ` : ''}Write the message yourself: quoting a figure or a detail is fine, but what you were given, pasted back with a line on top, is not graded. Grammar does not count.</p>{/if}
		{#if cur.task.criteria.length}<p class="small muted">Judged on: {cur.task.criteria.join(' · ')}</p>
		{:else if res && cur.task.hidden}<p class="small muted">The assistant had to get right: {res.criteria.join(' · ')}</p>{/if}
	</div>
	{#if err}
		<div class="flash bad">
			<p>{err}</p>
			{#if pasted.length}<p class="small">These lines are in your answer as they stand:</p><ul class="small">{#each pasted as l}<li>{l}</li>{/each}</ul>{/if}
		</div>
	{/if}
	<label for="answer">Your answer</label>
	<textarea id="answer" bind:value={answer} rows="6" readonly={!!res}></textarea>
	{#if !res}
		<button class="primary lg block" style="margin-top:12px" onclick={submit} disabled={busy || !answer.trim()}>{busy ? 'Grading… up to half a minute' : 'Submit'}</button>
	{:else}
		<Feedback attemptId={res.attemptId} score={res.score} feedback={{ note: res.grade.verdict, tips: res.grade.next ? [res.grade.next] : [] }} dim="STR" details={false} />
		{#if res.understood}<div class="panel"><div class="eyebrow">What an assistant understood</div><p class="pre">{res.understood}</p>{#each res.unclear as u}<p class="small muted">Had to guess: {u}</p>{/each}</div>{/if}
		<div class="panel">
			{#each res.grade.scores as s}
				<div class="crit"><div class="row nowrap"><span class="small">{s.criterion}</span><span class="spacer"></span><span class="tiny faint num">{s.score}/5</span></div><div class="small muted">{s.why}</div></div>
			{/each}
		</div>
		{#if res.source}
			<div class="panel">
				<div class="eyebrow">Where this exercise came from</div>
				<p class="small muted">You wrote</p>
				<blockquote>{res.source.yours}</blockquote>
				<p class="small muted">Better</p>
				<blockquote>{res.source.better}</blockquote>
				{#if res.source.connection}<p class="small">{res.source.connection}</p>{/if}
			</div>
		{/if}
		{#if res.grade.corrections.length}
			<div class="panel">
				<div class="eyebrow">Fix these</div>
				{#each res.grade.corrections as c}<p><s class="muted">{c.yours}</s> → <b>{c.better}</b><br /><span class="small muted">{c.why}</span></p>{/each}
			</div>
		{/if}
		{#if res.grade.example}<div class="panel"><div class="eyebrow">One strong answer</div><p class="pre">{res.grade.example}</p></div>{/if}
		<div class="row">{#if cur.left > 1}<button class="primary lg" style="flex:1" onclick={next}>Next exercise</button>{/if}<a class="btn lg" href={ds ? back : '/'}>Done</a></div>
	{/if}
{:else if err}<p class="flash bad">{err}</p>{/if}

<style>
	.pre { white-space: pre-wrap; }
	blockquote { margin: 10px 0; padding: 10px 14px; border-left: 3px solid var(--accent); background: var(--panel-2); border-radius: 8px; }
	.crit { margin-bottom: 10px; }
</style>

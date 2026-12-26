<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { post } from '$lib/api';
	import { draftOf } from '$lib/core/learn';
	import Plus from '@lucide/svelte/icons/plus';
	let { data } = $props();
	let newer = $state<typeof data>(); // the same list, once the answers being waited for were fetched
	const d = $derived(newer ?? data);
	let title = $state('');
	let want = $state('');
	let open = $state(false);
	let busy = $state(false);
	let problem = $state('');
	let titleBox: HTMLInputElement | undefined = $state();
	let form = { text: '', key: '' }; // what was last posted: the same topic posted twice is one topic

	onMount(() => {
		let timer: ReturnType<typeof setTimeout>;
		let alive = true;
		const look = async () => {
			if (d.on && !document.hidden && d.topics.some((t) => t.state === 'waiting')) {
				const res = await fetch('/api/learn').catch(() => null);
				if (res?.ok && alive) newer = await res.json();
			}
			if (alive) timer = setTimeout(look, 6000);
		};
		void look();
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	});

	async function create() {
		if (busy || !title.trim()) return;
		busy = true;
		problem = '';
		form = draftOf(form, JSON.stringify([title, want]));
		try {
			const r = await post<{ folder: string }>('/api/learn', { action: 'new', title, want, key: form.key });
			await goto(`/learn/${encodeURIComponent(r.folder)}`);
		} catch (e) {
			problem = e instanceof Error ? e.message : 'It could not be started';
			busy = false;
		}
	}

	function show() {
		open = !open;
		if (open) queueMicrotask(() => titleBox?.focus());
	}

	const when = (ms: number) => {
		const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86_400_000);
		return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 7 ? `${days} days ago` : new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
	};
</script>

<div class="heading">
	<div><div class="eyebrow">Practice</div><h1>Learn</h1></div>
	{#if d.on}<button class="primary" onclick={show} aria-expanded={open}><Plus size={18} /> New topic</button>{/if}
</div>

{#if !d.on}
	<p class="flash warn">Learn is not set up. Set <code>WS_LEARN_DIR</code>, <code>WS_LEARN_URL</code> and <code>WS_LEARN_TOKEN</code>. The usage guide has the steps.</p>
{:else}
	<p class="muted">Pick a topic and talk it through with a tutor who asks more than it tells. It keeps a map of what you can do and notes you can reread.</p>
	{#if d.problem}<p class="flash warn">{d.problem}</p>{/if}
	{#if d.blocked}<p class="flash warn">{d.blocked}</p>{/if}

	{#if open}
		<form class="panel" onsubmit={(e) => (e.preventDefault(), create())}>
			<h2>New topic</h2>
			<label for="title">What do you want to learn?</label>
			<input id="title" bind:this={titleBox} bind:value={title} maxlength="100" autocomplete="off" />
			<label for="want">What do you want from it? <span class="faint">Optional</span></label>
			<textarea id="want" bind:value={want} maxlength="4000" rows="3" placeholder="Where you start from, and what you want to be able to do"></textarea>
			{#if problem}<p class="flash bad small" role="alert">{problem}</p>{/if}
			<div class="row"><button class="primary" type="submit" disabled={busy || !title.trim() || !!d.blocked}>{busy ? 'Starting…' : 'Start'}</button><button type="button" class="ghost" onclick={show}>Cancel</button></div>
		</form>
	{/if}

	<div class="topics">
		{#each d.topics as t (t.folder)}
			<a class="panel topic" href="/learn/{encodeURIComponent(t.folder)}">
				<div class="row nowrap top"><h2 class="spacer">{t.title}</h2>
					{#if t.state === 'waiting'}<span class="tag good">answering</span>{:else if t.state === 'unsent'}<span class="tag bad">not sent</span>{:else if t.state === 'unsure'}<span class="tag warn">may not have arrived</span>{:else if t.status !== 'active'}<span class="tag">{t.status}</span>{/if}
				</div>
				{#if t.reached != null}
					<div class="bar" role="img" aria-label="{t.reached} percent of the way to level {t.target}"><i style="width:{t.reached}%"></i></div>
					<p class="small muted"><b class="num">{t.reached}%</b> of the way to level {t.target}{#if t.current}, now on <b>{t.current}</b>{/if}</p>
				{:else if t.problem}<p class="small warn">{t.problem}</p>
				{:else if !d.problem}<p class="small muted">The tutor has not drawn the skill map yet.</p>{/if}
				{#if t.question}<div class="question"><div class="eyebrow">Waiting for you</div><p>{t.question}</p></div>{/if}
				<p class="tiny faint">Last activity {when(t.last)}</p>
			</a>
		{:else}<p class="panel muted">No topics yet. Start one above.</p>{/each}
	</div>
{/if}

<style>
	form h2 { margin-top: 0; }
	form .row { margin-top: 16px; }
	.topics { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); gap: var(--gap); margin-top: 24px; }
	.topic { margin: 0; color: var(--text); display: flex; flex-direction: column; gap: 10px; }
	.topic:hover { border-color: var(--control); color: var(--text); }
	.topic h2 { margin: 0; overflow-wrap: anywhere; }
	.topic p { margin: 0; }
	.top { align-items: flex-start; }
	.topic .tag { flex: none; }
	.warn { color: var(--warm); }
	.flash.warn { color: inherit; }
	.question { border-left: 2px solid var(--accent); padding-left: 12px; }
	.question p { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; }
	.topic > :last-child { margin-top: auto; }
</style>

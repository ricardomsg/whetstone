<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { post } from '$lib/api';
	import { newId } from '$lib/core/ids';
	import { draftOf, type Draft, pieces, readDraft, withQuote } from '$lib/core/learn';
	import type { TopicView } from '$lib/server/learn';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import MapIcon from '@lucide/svelte/icons/map';
	import Quote from '@lucide/svelte/icons/text-quote';
	import Refresh from '@lucide/svelte/icons/refresh-cw';
	import X from '@lucide/svelte/icons/x';

	let { data } = $props();
	let newer = $state<TopicView>(); // what the server said last, once it has been asked
	const v = $derived(newer?.folder === data.folder ? newer : data);
	let notice = $state<string | null>(null); // the thread could not be read, or waits for something
	let problem = $state('');
	let busy = $state(false);
	let draft = $state('');
	let box: HTMLTextAreaElement | undefined = $state();
	let talk: HTMLElement | undefined = $state();
	let end: HTMLElement | undefined = $state();
	let sheet: HTMLDialogElement | undefined = $state();
	let picked = $state<{ text: string; x: number; y: number } | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let alive = true;
	let asked = 0; // when the wait began, to look less often in a long one
	let folder = ''; // the topic whose draft is in the composer

	// The draft stays in this browser with the key it will be sent under, so the same words sent again, after a lost
	// answer or from a second tab, are the same message. Storage can be unavailable (private windows): the page works
	// without it.
	const slot = (f: string) => `ws-learn-draft:${f}`;
	const stored = (f: string): Draft => {
		try {
			return readDraft(localStorage.getItem(slot(f)));
		} catch {
			return readDraft(null);
		}
	};
	let kept = readDraft(null); // the draft as it is stored
	function keep(d: Draft) {
		kept = d;
		try {
			if (d.text) localStorage.setItem(slot(folder), JSON.stringify(d));
			else localStorage.removeItem(slot(folder));
		} catch {
			// nothing to do
		}
	}
	let firstKey = ''; // of the message that opens the first thread

	function take(t: TopicView & { notice?: string | null }) {
		if (t.folder !== data.folder) return;
		const last = v.messages.at(-1)?.id;
		newer = t;
		if ('notice' in t) notice = t.notice ?? null;
		const added = t.messages.at(-1);
		// a long answer is read from its beginning
		if (added && added.id !== last) void tick().then(() => (added.role === 'assistant' ? document.getElementById(`m${added.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }) : bottom()));
		follow();
	}

	const bottom = () => end?.scrollIntoView({ block: 'end' });

	async function load() {
		clearTimeout(timer);
		const f = data.folder;
		try {
			const res = await fetch(`/api/learn?topic=${encodeURIComponent(f)}`);
			if (res.ok && alive) return take(await res.json());
			notice = 'The page could not be updated. It tries again by itself.';
		} catch {
			notice = 'Whetstone cannot be reached. The page tries again by itself.';
		}
		if (alive) timer = setTimeout(load, 8000);
	}

	/** While an answer is on its way, look for it; a hidden page waits until it is seen again. */
	function follow() {
		clearTimeout(timer);
		if (!v.waiting) asked = 0;
		else asked ||= Date.now();
		if (alive && v.waiting && !document.hidden) timer = setTimeout(load, Date.now() - asked < 120_000 ? 2500 : 10_000);
	}

	async function act(body: Record<string, unknown>): Promise<boolean> {
		if (busy) return false;
		busy = true;
		problem = '';
		try {
			take(await post<TopicView>('/api/learn', { topic: v.folder, ...body }));
			return true;
		} catch (e) {
			problem = e instanceof Error ? e.message : 'It was not sent';
			return false;
		} finally {
			busy = false;
		}
	}

	async function send() {
		const text = draft.trim();
		if (!text || busy || v.waiting || v.blocked) return;
		const [f, { key }] = [folder, draftOf(kept, draft)];
		keep({ text: draft, key, posted: { text, key } });
		if ((await act({ action: 'say', text, key })) && folder === f) {
			// what was typed while it was being sent stays
			draft = draft.trim() === text ? '' : draft;
			keep(draftOf(readDraft(null), draft));
		}
		box?.focus();
	}

	async function fresh() {
		if (v.attached && !confirm('Start a fresh thread? The tutor reads the notes of this topic and carries on from the open question. This conversation stays here to read.')) return;
		sheet?.close();
		// named after the last message, so that pressing it again after a lost answer opens no second thread
		await act({ action: 'fresh', key: last ? `fresh-after-${last.id}` : (firstKey ||= newId('f')) });
	}

	const nudge = (id: number) => act({ action: 'say', text: 'Your last turn stopped before an answer reached me. Please answer my last message.', key: `answer-to-${id}` });

	async function check(id: number) {
		await act({ action: 'check', id });
		await tick();
		if (id === last?.id) bottom(); // what was found is said above the composer, which then covers more
	}

	function resend(id: number) {
		if (confirm('Send it again? If the first one did arrive, the tutor gets the same message twice.')) void act({ action: 'resend', id });
	}

	function keys(e: KeyboardEvent) {
		// Enter sends where there is a keyboard; on a phone it is a new line and the button sends.
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) {
			e.preventDefault();
			void send();
		}
	}

	/** Text selected inside one reply can be asked about. */
	function select() {
		const s = getSelection();
		const text = s?.toString().trim();
		const at = (n: Node | null | undefined) => (n instanceof Element ? n : n?.parentElement)?.closest('.reply');
		if (!s || !text || s.isCollapsed || !at(s.anchorNode) || !talk?.contains(s.anchorNode) || !at(s.focusNode)) return void (picked = null);
		const r = s.getRangeAt(0).getBoundingClientRect();
		const t = talk.getBoundingClientRect();
		picked = { text, x: Math.max(0, Math.min(r.left - t.left, t.width - 170)), y: r.bottom - t.top + 8 };
	}

	async function quote() {
		if (!picked) return;
		draft = withQuote(draft, picked.text);
		picked = null;
		getSelection()?.removeAllRanges();
		await tick();
		box?.focus();
		box?.setSelectionRange(draft.length, draft.length);
		if (box) box.scrollTop = box.scrollHeight;
	}

	$effect(() => {
		// another topic can be opened without this page being made anew
		if (data.folder !== folder) {
			const first = !folder;
			folder = data.folder;
			firstKey = '';
			keep(stored(folder));
			draft = kept.text;
			problem = '';
			notice = null;
			void tick().then(bottom);
			if (!first) void load();
		}
	});
	$effect(() => {
		if (folder) keep(draftOf(kept, draft));
	});
	onMount(() => {
		void load(); // what was said in T3 Code itself, and an answer that came while the page was closed
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	});

	const stamp = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
	const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
	const last = $derived(v.messages.at(-1));
</script>

<svelte:head><title>{v.title}</title></svelte:head>
<svelte:document onselectionchange={select} onvisibilitychange={() => document.hidden || load()} />

{#snippet side()}
	{#if v.problem}<p class="flash warn small">{v.problem}</p>{/if}
	{#if v.progress}
		{@const p = v.progress}
		<section>
			<h2>Skill map</h2>
			<div class="bar" role="img" aria-label="{p.reached} percent of the way to level {p.target}"><i style="width:{p.reached}%"></i></div>
			<p class="small muted"><b class="num">{p.reached}%</b> of the way to level {p.target}{#if p.updated}, updated {day(p.updated)}{/if}</p>
			<ul class="skills">
				{#each p.skills as s}
					<li class:now={s.name === p.current}>
						<span class="small">{s.name}{#if s.name === p.current} <span class="tag">now</span>{/if}</span>
						<span class="steps" role="img" aria-label="Level {s.level} of 5">{#each [1, 2, 3, 4, 5] as n}<i class:on={n <= s.level} class:goal={n <= p.target}></i>{/each}</span>
					</li>
				{/each}
			</ul>
			{#if p.question}<div class="eyebrow">Open question</div><p class="small">{p.question}</p>{/if}
		</section>
	{:else if !v.problem}<p class="small muted">The tutor draws the skill map in its first turns.</p>{/if}
	{#if v.standingHtml}
		<section><h2>Where you are</h2><details><summary class="small">Where you started, what you showed, what was hard</summary><div class="md small">{@html v.standingHtml}</div></details></section>
	{/if}
	{#if v.notes.length}
		<section>
			<h2>Notes</h2>
			{#if v.notes.length === 1}<div class="md small">{@html v.notes[0].html}</div>
			{:else}{#each v.notes as n (n.name)}<details><summary class="small">{n.title}</summary><div class="md small">{@html n.html}</div></details>{/each}{/if}
		</section>
	{/if}
	<section class="thread">
		<button onclick={fresh} disabled={busy || !!v.blocked}><Refresh size={16} /> {v.attached ? 'Fresh thread' : 'Start the conversation'}</button>
		<p class="tiny faint">{v.attached ? 'For when the conversation has grown long. The tutor starts again from its notes.' : 'The tutor reads its notes on this topic and carries on from the open question.'}</p>
	</section>
{/snippet}

<div class="head">
	<a class="btn ghost" href="/learn" aria-label="All topics"><ArrowLeft size={19} /></a>
	<h1>{v.title}</h1>
	<button class="ghost open-map" onclick={() => sheet?.showModal()} aria-haspopup="dialog"><MapIcon size={19} /> Map</button>
</div>

<div class="columns">
	<div class="main">
		<div class="talk" bind:this={talk} role="log" aria-label="Conversation">
			{#each v.messages as m, i (m.id)}
				{#if m.opens && i > 0}<div class="line eyebrow"><span>Fresh thread</span></div>{/if}
				{#if m.role === 'user'}
					<div class="me" id="m{m.id}">
						<div class="bubble">{#each pieces(m.text) as p}{#if p.quote}<blockquote>{p.text}</blockquote>{:else}<p>{p.text}</p>{/if}{/each}</div>
						{#if m.state === 'failed'}
							<div class="flash bad small" role="alert"><b>Not sent.</b> {m.problem}
								<button class="sm" onclick={() => act({ action: 'retry', id: m.id })} disabled={busy || v.waiting || !!v.blocked}>Try again</button>
							</div>
						{:else if m.state === 'uncertain'}
							<div class="flash warn small" role="alert"><b>It may not have arrived.</b> {m.problem}
								<div class="row"><button class="sm" onclick={() => check(m.id)} disabled={busy || v.waiting || !!v.blocked}>Check again</button>
								<button class="sm ghost" onclick={() => resend(m.id)} disabled={busy || v.waiting || !!v.blocked}>Send again</button></div>
								<p class="tiny">Check again only looks. Send again can make it arrive twice.</p>
							</div>
						{:else if m.state === 'stopped'}
							<div class="flash warn small"><b>No answer.</b> {m.problem}
								{#if m.id === last?.id}<button class="sm" onclick={() => nudge(m.id)} disabled={busy || !!v.blocked}>Ask for the answer</button>{/if}
							</div>
						{:else}<div class="tiny faint">{m.state === 'sending' ? 'Sending…' : m.at ? stamp.format(m.at) : ''}</div>{/if}
					</div>
				{:else}
					<div class="them" id="m{m.id}">
						<div class="tiny faint"><b>Tutor</b> {m.at ? stamp.format(m.at) : ''}</div>
						<div class="reply md">{@html m.html}</div>
					</div>
				{/if}
			{:else}<p class="muted">{v.attached ? 'Nothing has been said here yet.' : 'This topic has notes and no conversation yet. Write below to begin, or let the tutor carry on from the open question.'}</p>
				{#if !v.attached}<div><button onclick={fresh} disabled={busy || !!v.blocked}>Start the conversation</button></div>{/if}
			{/each}
			{#if v.waiting}
				<div class="them" role="status">
					<div class="thinking" aria-hidden="true"><i></i><i></i><i></i></div>
					<div class="small muted">The tutor is thinking. This can take a minute, longer when it looks something up. You can close the page: the answer will be here.</div>
				</div>
			{/if}
			{#if picked}
				<button class="ask primary sm" style="left:{picked.x}px;top:{picked.y}px" onpointerdown={(e) => (e.preventDefault(), quote())} onclick={quote}><Quote size={16} /> Ask about this</button>
			{/if}
		</div>
		<div class="compose">
			{#if picked}
				<!-- on a touch screen the handles and the system's own menu sit around the selection, so the offer waits here -->
				<button class="ask-dock primary" onpointerdown={(e) => (e.preventDefault(), quote())} onclick={quote}><Quote size={16} /> Ask about this</button>
			{/if}
			{#if v.blocked}<div class="flash warn small">{v.blocked}</div>
			{:else if problem}<div class="flash bad small" role="alert">{problem}</div>
			{:else if notice && last?.state !== 'failed'}<div class="flash warn small" role="status">{notice}</div>{/if}
			<form onsubmit={(e) => (e.preventDefault(), send())}>
				<textarea bind:this={box} bind:value={draft} onkeydown={keys} rows="1" placeholder="Answer, or ask" aria-label="Your message"></textarea>
				<button class="primary" type="submit" disabled={busy || v.waiting || !!v.blocked || !draft.trim()} aria-label="Send"><ArrowUp size={18} strokeWidth={2.6} /></button>
			</form>
		</div>
		<div bind:this={end}></div>
	</div>
	<aside aria-label="Skill map and notes">{@render side()}</aside>
</div>

<dialog bind:this={sheet} aria-label="Skill map and notes">
	<button class="ghost close" aria-label="Close" onclick={() => sheet?.close()}><X size={20} /></button>
	{@render side()}
</dialog>

<style>
	.head { display: flex; align-items: center; gap: 6px; position: sticky; top: 0; z-index: 3; margin: calc(-1 * clamp(26px, 5vh, 60px)) -2px 0 -14px; padding: 12px 0; background: var(--bg); border-bottom: 1px solid var(--line-soft); }
	.head h1 { flex: 1; min-width: 0; margin: 0; font-size: 1.6rem; line-height: 1.15; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-block: 2px; }
	.head .btn { padding: 8px 12px; }
	.open-map { display: none; }
	.columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(260px, 320px); gap: clamp(24px, 4cqi, 48px); align-items: start; }
	aside { position: sticky; top: 70px; max-height: calc(100dvh - 90px); overflow-y: auto; overscroll-behavior: contain; padding: 20px 4px 20px 0; }
	section + section { margin-top: 26px; }
	section h2 { margin: 0 0 12px; font-size: 1.3rem; }
	.skills { list-style: none; margin: 14px 0 18px; padding: 0; }
	.skills li { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 8px 0; border-top: 1px solid var(--line-soft); }
	.skills li.now { font-weight: 600; }
	.skills .tag { margin-left: 6px; }
	.steps { display: flex; gap: 3px; flex: none; }
	.steps i { width: 13px; height: 6px; border-radius: 2px; background: var(--panel-2); }
	.steps i.goal { background: var(--panel-3); }
	.steps i.on { background: var(--accent); }
	.thread button { width: 100%; }
	details { border-top: 1px solid var(--line-soft); }
	details:last-child { border-bottom: 1px solid var(--line-soft); }
	summary { padding: 11px 0; font-weight: 550; }
	details .md { padding: 2px 0 14px; }

	.talk { position: relative; display: flex; flex-direction: column; gap: 22px; padding: 24px 0 28px; min-height: 40vh; }
	.me, .them { scroll-margin-top: 84px; }
	.me { align-self: flex-end; max-width: min(88%, 620px); display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
	.me .bubble { padding: 10px 14px; border-radius: var(--radius); background: var(--accent-soft); border: 1px solid var(--accent-line); white-space: pre-wrap; overflow-wrap: anywhere; }
	.bubble p { margin: 0; }
	.bubble > :not(:first-child) { margin-top: 8px; }
	blockquote, .md :global(blockquote) { margin: 0; padding-left: 12px; border-left: 2px solid var(--control); color: var(--muted); }
	.me .flash { margin: 0; }
	.me .flash > button { margin-left: 8px; }
	.me .flash .row { margin-top: 8px; }
	.me .flash p { margin: 6px 0 0; }
	.reply { border-left: 2px solid var(--accent); padding-left: 16px; margin-top: 6px; max-width: 74ch; }
	.md { overflow-wrap: anywhere; line-height: 1.6; }
	.md :global(> :first-child) { margin-top: 0; }
	.md :global(p) { margin: 0 0 12px; }
	.md :global(> :last-child) { margin-bottom: 0; }
	.md :global(ul), .md :global(ol) { margin: 0 0 12px; padding-left: 22px; }
	.md :global(li) { margin: 4px 0; }
	.md :global(:is(h2, h3, h4)) { font: 625 1.03rem/1.35 var(--font); letter-spacing: 0; margin: 18px 0 6px; }
	.md :global(code) { font-family: var(--mono); font-size: .86em; background: var(--panel-2); border-radius: 4px; padding: 1px 4px; }
	.md :global(pre) { margin: 0 0 12px; padding: 12px 14px; background: var(--panel-2); border-radius: var(--radius-sm); overflow-x: auto; white-space: pre; }
	.md :global(pre code) { background: none; padding: 0; }
	.md :global(table) { display: block; overflow-x: auto; margin: 0 0 12px; font-size: .92em; }
	.md :global(:is(th, td)) { overflow-wrap: normal; min-width: 64px; }
	.md :global(blockquote) { margin-bottom: 12px; }
	.md :global(a) { text-decoration: underline; text-underline-offset: .18em; }
	.md :global(:is(sup, sub)) { line-height: 0; }
	.md :global(hr) { border: 0; border-top: 1px solid var(--line); margin: 16px 0; }
	.line { display: flex; align-items: center; gap: 12px; }
	.line::before, .line::after { content: ''; flex: 1; height: 1px; background: var(--line); }
	.thinking { display: flex; gap: 5px; padding: 6px 0 10px; }
	.thinking i { width: 8px; height: 8px; border-radius: 99px; background: var(--accent); animation: blink 1.2s infinite; }
	.thinking i:nth-child(2) { animation-delay: .2s; }
	.thinking i:nth-child(3) { animation-delay: .4s; }
	@keyframes blink { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
	.ask { position: absolute; z-index: 2; box-shadow: 0 4px 14px #1013172e; }
	.ask-dock { display: none; width: 100%; margin-bottom: 8px; }

	.compose { position: sticky; z-index: 2; bottom: calc(var(--tabbar-h) + env(safe-area-inset-bottom)); background: var(--bg); border-top: 1px solid var(--line-soft); padding: 10px 0; }
	.compose .flash { margin: 0 0 8px; }
	form { display: flex; gap: 8px; align-items: flex-end; }
	textarea { min-height: 46px; max-height: 40vh; resize: none; field-sizing: content; }
	form button { width: 46px; min-height: 46px; padding: 0; flex: none; border-radius: 99px; }

	dialog { width: 100%; max-width: 100%; max-height: 85dvh; margin: auto auto 0; padding: 20px var(--gutter) calc(20px + env(safe-area-inset-bottom)); background: var(--panel); color: var(--text); border: 0; border-radius: 16px 16px 0 0; overscroll-behavior: contain; }
	dialog::backdrop { background: #10131788; }
	.close { float: right; width: 44px; padding: 6px; margin: -8px -10px 0 0; }

	@media (pointer: coarse) {
		.ask { display: none; }
		.ask-dock { display: flex; }
	}
	@container (max-width: 800px) {
		.columns { grid-template-columns: minmax(0, 1fr); }
		aside { display: none; }
		.open-map { display: inline-flex; }
		.head h1 { font-size: 1.25rem; }
	}
	@media (max-width: 860px) {
		.head { margin-top: -24px; }
	}
</style>

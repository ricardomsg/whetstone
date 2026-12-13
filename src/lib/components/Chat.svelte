<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { afterNavigate } from '$app/navigation';
	import { post } from '$lib/api';
	import MessageCircle from '@lucide/svelte/icons/message-circle-more';
	import X from '@lucide/svelte/icons/x';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import GraduationCap from '@lucide/svelte/icons/graduation-cap';
	import Wrench from '@lucide/svelte/icons/wrench';

	type Filed = { id: string; route: 'coach' | 'code'; title: string; status: string };
	type Msg = { id: string; role: 'user' | 'assistant' | 'note'; state: string; at: number; text: string; html: string | null; path: string | null; filed: Filed[]; noted?: string[] };

	let open = $state(false);
	let trigger: HTMLButtonElement;
	let messages = $state<Msg[]>([]);
	let waiting = $state(false);
	let canStart = $state(false);
	let unread = $state(false);
	let draft = $state('');
	let problem = $state('');
	let busy = $state(false);
	let list: HTMLElement | undefined = $state();
	let box: HTMLTextAreaElement | undefined = $state();
	let panel: HTMLElement | undefined = $state();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let alive = true;

	// Storage can be unavailable (private windows): the chat works without it.
	const store = {
		get: (k: string, session = false) => {
			try {
				return (session ? sessionStorage : localStorage).getItem(k);
			} catch {
				return null;
			}
		},
		set: (k: string, v: string, session = false) => {
			try {
				(session ? sessionStorage : localStorage).setItem(k, v);
			} catch {
				// nothing to do
			}
		}
	};
	const seen = () => Number(store.get('ws-chat-seen')) || 0;

	async function bottom() {
		await tick();
		if (list) list.scrollTop = list.scrollHeight;
	}

	function take(t: { messages: Msg[]; waiting: boolean; last: number; canStart: boolean }) {
		const grew = t.messages.length !== messages.length || t.messages.at(-1)?.state !== messages.at(-1)?.state;
		messages = t.messages;
		waiting = t.waiting;
		canStart = t.canStart;
		if (open) {
			store.set('ws-chat-seen', String(Math.max(seen(), t.last)));
			unread = false;
			if (grew) void bottom();
		}
		schedule();
	}

	async function load() {
		try {
			const res = await fetch('/api/chat');
			if (res.ok) return take(await res.json());
		} catch {
			// offline, or the app is restarting
		}
		clearTimeout(timer);
		if (alive && open) timer = setTimeout(load, 5000); // try again: an answer may still be on its way
	}

	async function peek() {
		try {
			const res = await fetch('/api/chat?peek');
			if (res.ok && !open) {
				const p = await res.json();
				unread = p.last > seen();
				waiting = p.waiting;
			}
		} catch {
			// the mark can wait
		}
		schedule();
	}

	/** Open: follow an answer that is on its way. Closed: look now and then for an answer or an outcome. */
	function schedule() {
		clearTimeout(timer);
		if (!alive) return;
		if (open) {
			if (waiting) timer = setTimeout(load, 2000);
		} else timer = setTimeout(peek, waiting ? 5000 : 90_000);
	}

	async function toggle(to = !open) {
		open = to;
		// on a wide screen the page moves over instead of sitting under the panel
		document.documentElement.classList.toggle('chat-open', open);
		store.set('ws-chat-open', open ? '1' : '', true);
		if (open) {
			await load();
			await bottom();
			box?.focus();
		} else {
			schedule();
			trigger.focus({ preventScroll: true });
		}
	}

	async function send() {
		const text = draft.trim();
		if (!text || busy) return;
		busy = true;
		problem = '';
		try {
			take(await post('/api/chat', { text, path: page.url.pathname + page.url.search }));
			draft = '';
			store.set('ws-chat-draft', '');
			await bottom();
		} catch (e) {
			problem = e instanceof Error ? e.message : 'It was not sent';
		}
		busy = false;
		box?.focus();
	}

	async function start(f: Filed) {
		problem = '';
		try {
			await post('/api/feedback', { id: f.id, action: 'start' });
		} catch (e) {
			problem = e instanceof Error ? e.message : 'It could not be started';
		}
		await load();
	}

	function keys(e: KeyboardEvent) {
		// Enter sends where there is a keyboard; on a phone it is a new line and the button sends.
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) {
			e.preventDefault();
			void send();
		}
	}

	function shortcut(e: KeyboardEvent) {
		if (e.key === 'Escape' && open && !e.defaultPrevented) return void toggle(false);
		if (e.defaultPrevented || e.repeat || e.isComposing || !e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.code !== 'KeyC') return;
		e.preventDefault();
		void toggle();
	}

	onMount(() => {
		draft = store.get('ws-chat-draft') ?? '';
		// closed, the first look for an answer comes from afterNavigate below, which also runs on the first page
		if (store.get('ws-chat-open', true)) void toggle(true);
		return () => {
			alive = false;
			clearTimeout(timer);
			document.documentElement.classList.remove('chat-open');
		};
	});
	afterNavigate(() => {
		if (!open) void peek();
	});
	$effect(() => store.set('ws-chat-draft', draft));
	// A phone's keyboard covers the bottom of the page without resizing it: keep the panel inside what is visible.
	$effect(() => {
		const v = window.visualViewport;
		if (!panel || !v) return;
		const el = panel;
		const fit = () => {
			el.style.height = `${v.height}px`;
			el.style.top = `${v.offsetTop}px`;
		};
		fit();
		v.addEventListener('resize', fit);
		v.addEventListener('scroll', fit);
		return () => {
			v.removeEventListener('resize', fit);
			v.removeEventListener('scroll', fit);
		};
	});

	const timestamp = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
	const LABEL = { coach: 'For your coach', code: 'For the app' }; // "coach" is on messages from before it kept notes
	const STATUS: Record<string, string> = { open: 'waiting', started: 'a session has it', done: 'done', dropped: 'withdrawn' };
</script>

<svelte:window onkeydown={shortcut} />

<button bind:this={trigger} class="fab" aria-expanded={open} onclick={() => toggle()} aria-label={open ? 'Close the chat with your coach' : unread ? 'Open the chat with your coach, new answer' : 'Open the chat with your coach'} title="Talk to your coach (Alt+Shift+C)">
	<MessageCircle size={20} /> Coach
	{#if unread}<i class="dot" aria-hidden="true"></i>{/if}
</button>
{#if open}
	<aside class="chat" bind:this={panel} aria-label="Chat with your coach">
		<header>
			<div class="row"><MessageCircle size={21} color="var(--accent)" /><h2 class="spacer">Coach</h2>
				<button class="ghost" onclick={() => toggle(false)} aria-label="Close the chat"><X size={20} /></button>
			</div>
			<div class="row links">
				<a class="small" href="/notes" onclick={() => toggle(false)}>My notes on you</a>
				<a class="small" href="/feedback" onclick={() => toggle(false)}>What I filed</a>
			</div>
		</header>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users need a focus target for scrolling the conversation) -->
		<div class="list" bind:this={list} role="log" aria-label="Conversation" tabindex="0">
			{#if !messages.length}
				<div class="hint">
					<div class="eyebrow">Your coach</div>
					<h2>What would you like to work on?</h2>
					<p>I review your day each night. Ask why something happened, tell me what you want from your training, or say what is wrong with the app.</p>
					<p class="muted small">I can see the page you are on and what you have done here. What matters I keep in my notes, and what needs a change to the app goes to a session that can make it.</p>
				</div>
			{/if}
			{#each messages as m (m.id)}
				{#if m.role === 'user'}
					<div class="me">
						<div class="byline"><b>You</b> <time datetime={new Date(m.at).toISOString()}>{timestamp.format(m.at)}</time></div>
						<div class="bubble">{m.text}</div>
						{#if m.path}<div class="tiny faint">on {m.path}</div>{/if}
					</div>
				{:else if m.role === 'note'}
					<div class="note small">{@html m.html}</div>
				{:else if m.state === 'pending'}
					<div class="them"><div class="bubble thinking" role="status" aria-label="Coach is typing"><i></i><i></i><i></i></div></div>
				{:else}
					<div class="them">
						<div class="byline"><b>Coach</b> <time datetime={new Date(m.at).toISOString()}>{timestamp.format(m.at)}</time></div>
						<div class="bubble" class:failed={m.state === 'failed'}>{@html m.html}</div>
						{#if m.noted?.length}
							<a class="filed small" href="/notes" onclick={() => toggle(false)}><GraduationCap size={14} /><span><b>Noted</b> under {m.noted.map((n) => (n.startsWith('Log/') ? 'today\'s log' : n)).join(', ')}</span></a>
						{/if}
						{#each m.filed as f (f.id)}
							<div class="filed small" class:off={f.status === 'dropped'}>
								{#if f.route === 'coach'}<GraduationCap size={14} />{:else}<Wrench size={14} />{/if}
								<span><b>{LABEL[f.route]}:</b> {f.title} <span class="faint">· {f.route === 'coach' ? 'in my notes now' : STATUS[f.status]}</span></span>
								{#if f.route === 'code' && f.status === 'open' && canStart}<button class="sm" onclick={() => start(f)}>Start a session</button>{/if}
							</div>
						{/each}
					</div>
				{/if}
			{/each}
		</div>
		{#if problem}<div class="flash bad small">{problem}</div>{/if}
		<form class="say" onsubmit={(e) => (e.preventDefault(), send())}>
			<textarea bind:this={box} bind:value={draft} onkeydown={keys} rows="2" placeholder="Ask, tell, or say what is wrong…" aria-label="Your message"></textarea>
			<button class="primary" type="submit" disabled={busy || !draft.trim()} aria-label="Send"><ArrowUp size={18} strokeWidth={2.6} /></button>
		</form>
	</aside>
{/if}

<style>
	.fab { order: 2; position: relative; flex: none; background: var(--panel); justify-content: flex-start; padding-inline: 13px; gap: 12px; }
	.fab :global(svg), .fab[aria-expanded=true] { color: var(--accent); }
	.dot { position: absolute; top: 9px; right: 12px; width: 10px; height: 10px; border-radius: 50%; background: var(--accent); }
	.chat {
		position: fixed; top: 0; right: 0; height: 100dvh; z-index: 30; width: min(394px, 100vw); display: flex; flex-direction: column;
		background: var(--panel); border-left: 1px solid var(--line); animation: slide .2s ease-out;
	}
	@keyframes slide { from { transform: translateX(14px); opacity: .4; } }
	header { padding: 14px 18px 0; border-bottom: 1px solid var(--line-soft); }
	header h2 { margin: 4px 0 0; }
	header button { padding: 6px; width: 44px; margin-right: -10px; }
	.links { gap: 18px; }
	.links a { padding-block: 11px; font-weight: 550; }
	.list { flex: 1; overflow-y: auto; padding: 20px; gap: 16px; overscroll-behavior: contain; }
	.list:focus-visible { outline-offset: -3px; }
	.hint { margin: auto 4px; }
	.hint .eyebrow { color: var(--accent); }
	.hint h2 { margin-top: 16px; font-size: 2rem; }
	.hint p { margin-top: 14px; }
	.byline { font-size: var(--tiny); color: var(--faint); }
	.byline b { color: var(--text); margin-right: 6px; }
	time { font-variant-numeric: tabular-nums; }
	.me { align-self: flex-end; max-width: 88%; text-align: right; }
	.them { align-self: flex-start; max-width: 94%; display: flex; flex-direction: column; gap: 6px; }
	.bubble { padding: 9px 13px; border-radius: var(--radius); background: var(--bg); font-size: 1rem; line-height: 1.55; overflow-wrap: anywhere; text-align: left; }
	.me .bubble { margin-block: 6px; background: var(--accent-soft); border: 1px solid var(--accent-line); white-space: pre-wrap; }
	.them .bubble:not(.failed, .thinking) { border-radius: 0; border-left: 2px solid var(--accent); background: transparent; padding: 2px 0 2px 12px; }
	.bubble.failed { border: 1px solid var(--warm-line); background: var(--warm-soft); }
	.bubble :global(p) { margin: 0 0 6px; }
	.bubble :global(p:last-child) { margin-bottom: 0; }
	.bubble :global(ul), .bubble :global(ol) { margin: 4px 0; padding-left: 20px; }
	.bubble :global(h2), .bubble :global(h3), .bubble :global(h4) { font-size: 0.95rem; margin: 8px 0 4px; }
	.bubble :global(code) { font-family: var(--mono); font-size: 0.82rem; }
	.bubble :global(table) { font-size: 0.82rem; }
	.thinking { display: flex; gap: 5px; padding: 14px 16px; }
	.thinking i { width: 7px; height: 7px; border-radius: 99px; background: var(--muted); animation: blink 1.2s infinite; }
	.thinking i:nth-child(2) { animation-delay: 0.2s; }
	.thinking i:nth-child(3) { animation-delay: 0.4s; }
	@keyframes blink { 0%, 80%, 100% { opacity: 0.25; } 40% { opacity: 1; } }
	.filed { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border: 1px solid var(--line); border-radius: 10px; color: var(--muted); }
	.filed span { flex: 1; min-width: 0; }
	a.filed { text-decoration: none; }
	.filed :global(svg) { flex: none; color: var(--accent); }
	.filed.off { text-decoration: line-through; }
	.note { align-self: center; max-width: 94%; padding: 8px 12px; border: 1px dashed var(--line); border-radius: 10px; color: var(--muted); }
	.note :global(p) { margin: 0 0 4px; }
	.say { display: flex; gap: 8px; align-items: flex-end; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); border-top: 1px solid var(--line-soft); }
	.say textarea { min-height: 46px; max-height: 40vh; resize: none; field-sizing: content; }
	.say button { width: 46px; min-height: 46px; padding: 0; flex: none; border-radius: 99px; }
	.flash { margin: 0 12px 8px; }
	@media (min-width: 1100px) {
		:global(html.chat-open body) { padding-right: 394px; }
	}
	@media (max-width: 1099px) {
		:global(html.chat-open) { overflow: hidden; }
		:global(html.chat-open .skip), :global(html.chat-open .workspace), :global(html.chat-open nav > :not(.chat)), :global(html.chat-open header:not(.chat header)) { visibility: hidden; }
		.chat { width: 100vw; border: 0; }
		.list, header, .say { width: min(100%, 660px); margin-inline: auto; }
	}
	@media (max-width: 860px) {
		.fab { order: 0; justify-content: center; flex-direction: column; border: none; gap: 4px; color: var(--muted); font: 510 .72rem/1.3 var(--font); padding: 0; }
		.fab :global(svg) { color: inherit; }
	}
</style>

<script lang="ts">
	import '@fontsource-variable/inter';
	import '@fontsource-variable/newsreader/standard.css';
	import '../app.css';
	import { page } from '$app/state';
	import { afterNavigate, goto } from '$app/navigation';
	import House from '@lucide/svelte/icons/house';
	import Layers from '@lucide/svelte/icons/layers';
	import Book from '@lucide/svelte/icons/book-open';
	import Pen from '@lucide/svelte/icons/notebook-pen';
	import Folder from '@lucide/svelte/icons/folder';
	import Messages from '@lucide/svelte/icons/messages-square';
	import History from '@lucide/svelte/icons/history';
	import ChartLine from '@lucide/svelte/icons/chart-line';
	import Settings from '@lucide/svelte/icons/settings';
	import GraduationCap from '@lucide/svelte/icons/graduation-cap';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import X from '@lucide/svelte/icons/x';
	import Chat from '$lib/components/Chat.svelte';
	import Brand from '$lib/components/Brand.svelte';
	let { data, children } = $props();
	const tabs = $derived([
		{ h: '/', l: 'Home', i: House, group: 'Practice', m: ['/', '/today', '/checkin'] },
		{ h: '/drills', l: 'Train', i: Layers, m: ['/drills', '/x/', '/benchmark'] },
		...(data.learn ? [{ h: '/learn', l: 'Learn', i: GraduationCap, m: ['/learn'] }] : []),
		{ h: '/words', l: 'Words', i: Book, group: 'Library', m: ['/words', '/tot', '/capture/word', '/capture/tot', '/capture/missed'] },
		{ h: '/threads', l: 'Conversations', i: Messages, m: ['/threads', '/capture/recap'] },
		{ h: '/sessions', l: 'Sessions', i: Folder, m: ['/sessions'] },
		{ h: '/journal', l: 'Journal', i: Pen, m: ['/journal'] },
		{ h: '/history', l: 'History', i: History, group: 'Review', m: ['/history', '/attempts'] },
		{ h: '/dashboard', l: 'Progress', i: ChartLine, m: ['/dashboard'] },
		{ h: '/settings', l: 'Settings', i: Settings, m: ['/settings'] }
	] as { h: string; l: string; i: typeof House; group?: string; m: string[] }[]);
	const kept = $derived(tabs.findIndex((t) => t.h === '/words') + 1); // the destinations a phone's bottom bar shows; More has the rest
	const route = $derived(page.route.id ?? '');
	const active = $derived(tabs.find((t) => t.m.some((m) => m === '/' ? route === m : route.startsWith(m))));
	const bare = $derived(route === '/login');
	const wide = $derived(['/', '/today', '/drills', '/journal', '/history', '/dashboard', '/settings', '/sessions', '/words', '/learn', '/learn/[topic]'].includes(route));
	let more = $state<HTMLDialogElement>();
	afterNavigate(() => more?.close());
	function shortcut(event: KeyboardEvent) {
		if (bare || event.defaultPrevented || event.repeat || event.isComposing || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.code !== 'KeyN') return;
		if (event.composedPath().some((target) => target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select, [role="textbox"]')))) return;
		event.preventDefault();
		void goto('/sessions/note');
	}
</script>

<svelte:window onkeydown={shortcut} />

{#snippet item(t: (typeof tabs)[number])}
	<a href={t.h} class="destination" aria-current={active === t ? 'page' : undefined}><t.i size={19} />{t.l}</a>
{/snippet}

{#if bare}
	<main class="bare">{@render children()}</main>
{:else}
	<a class="skip" href="#workspace">Skip to content</a>
	<header>
		<a href="/" aria-label="Whetstone home"><Brand /></a>
		<a href="/settings" class="btn ghost" aria-label="Settings"><Settings size={20} /></a>
	</header>
	<nav aria-label="Main">
		<a class="brand" href="/" aria-label="Whetstone home"><Brand /></a>
		{#each tabs as t, i}
			{#if t.group}<span class="eyebrow">{t.group}</span>{/if}
			<div class:extra={i >= kept} class:settings={t.h === '/settings'}>{@render item(t)}</div>
		{/each}
		<Chat />
		<button class="destination more" class:selected={active && tabs.indexOf(active) >= kept} onclick={() => more?.showModal()} aria-haspopup="dialog"><Ellipsis size={21} />More</button>
	</nav>
	<dialog bind:this={more} aria-label="More destinations">
		<div class="row"><h2 class="spacer">More</h2><button class="ghost" aria-label="Close menu" onclick={() => more?.close()}><X size={20} /></button></div>
		{#each tabs.slice(kept) as t}{@render item(t)}{/each}
	</dialog>
	<div class="workspace">
		<main id="workspace" class:wide class:drill={route.startsWith('/x/')} tabindex="-1">{@render children()}</main>
	</div>
{/if}

<style>
	.skip { position: fixed; top: -10rem; left: 1rem; background: var(--panel); padding: 1rem; z-index: 40; }
	.skip:focus { top: 1rem; }
	header, .more { display: none; }
	nav { position: fixed; inset: 0 auto 0 0; width: var(--rail); z-index: 10; display: flex; flex-direction: column; gap: 3px; padding: 30px 16px 18px; background: var(--rail-bg); border-right: 1px solid var(--line-soft); overflow-y: auto; }
	.brand { margin: 0 8px 14px; }
	.eyebrow { margin: 24px 12px 4px; font-size: .68rem; }
	.destination { display: flex; align-items: center; gap: 13px; padding: 10px 13px; min-height: 44px; border-radius: var(--radius-sm); color: var(--muted); font-weight: 510; font-size: .94rem; }
	.destination:hover { color: var(--text); background: var(--panel-2); }
	.destination[aria-current], .selected { color: var(--accent); font-weight: 650; background: var(--accent-soft); }
	.settings { margin-top: auto; padding-top: 20px; order: 1; }
	.workspace { margin-left: var(--rail); }
	main:focus { outline: none; }
	dialog { width: 100%; max-width: 100%; margin: auto auto 0; padding: 12px var(--gutter) calc(20px + env(safe-area-inset-bottom)); background: var(--panel); color: var(--text); border: none; border-radius: 16px 16px 0 0; }
	dialog[open] { animation: pop .15s ease-out; }
	dialog::backdrop { background: #10131788; }
	dialog h2 { margin: 0; }
	dialog a { min-height: 50px; }
	@media (min-width: 861px) and (max-height: 760px) {
		nav { padding-block: 14px; }
		.eyebrow { margin-top: 12px; }
		.settings { padding-top: 4px; }
		.brand { margin-bottom: 0; }
	}
	@media (min-width: 861px) {
		nav .more { display: none; }
	}
	@media (max-width: 860px) {
		header { display: flex; align-items: center; justify-content: space-between; padding: 6px var(--gutter); background: var(--rail-bg); border-bottom: 1px solid var(--line-soft); }
		header .btn { padding: 8px; width: 44px; margin-right: -10px; }
		nav { inset: auto 0 0; width: 100%; padding: 0 0 env(safe-area-inset-bottom); display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 0; border: 0; border-top: 1px solid var(--line); background: var(--panel); }
		nav .destination { flex-direction: column; justify-content: center; gap: 4px; background: none; font-size: .72rem; height: var(--tabbar-h); line-height: 1.3; border: 0; border-radius: 0; padding: 0; }
		nav .destination[aria-current], .selected { box-shadow: inset 0 2px var(--accent); }
		nav .eyebrow, nav .extra, nav .brand { display: none; }
	}
</style>

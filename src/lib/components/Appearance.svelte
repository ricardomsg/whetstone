<script lang="ts">
	import { onMount } from 'svelte';
	import Monitor from '@lucide/svelte/icons/monitor';
	import Sun from '@lucide/svelte/icons/sun';
	import Moon from '@lucide/svelte/icons/moon';
	const options = [
		{ id: 'system', title: 'System', icon: Monitor },
		{ id: 'light', title: 'Light', icon: Sun },
		{ id: 'dark', title: 'Dark', icon: Moon }
	];
	let selected = $state('system');
	let temporary = $state(false);
	onMount(() => {
		selected = document.documentElement.dataset.theme || 'system';
	});
	function choose(id: string) {
		selected = id;
		if (id === 'system') delete document.documentElement.dataset.theme;
		else document.documentElement.dataset.theme = id;
		try {
			localStorage.setItem('ws-theme', id);
			temporary = false;
		} catch {
			temporary = true;
		}
	}
</script>

<section class="panel row">
	<div class="spacer">
		<h2>Appearance</h2>
		<p class="muted small" aria-live="polite">{temporary ? 'Storage unavailable. Applies until you reload.' : 'Saved on this device. System follows your display.'}</p>
	</div>
	<div class="modes" role="group" aria-label="Theme">
		{#each options as option}
			<button aria-pressed={selected === option.id} onclick={() => choose(option.id)}>
				<option.icon size={20} /> {option.title}
			</button>
		{/each}
	</div>
</section>

<style>
	h2, p { margin: 0; }
	.spacer { flex-basis: 210px; }
	.modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; width: min(100%, 300px); }
	button { flex-direction: column; font-size: var(--small); padding: 14px 0 10px; }
	button[aria-pressed='true'] { background: var(--accent-soft); color: var(--accent); border-color: currentColor; box-shadow: inset 0 0 0 1px; }
</style>

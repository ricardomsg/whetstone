<script lang="ts">
	import Stone from '$lib/components/Stone.svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import Brand from '$lib/components/Brand.svelte';
	let { data, form } = $props();
</script>

<div class="wrap">
	<div class="cover">
		<div class="art"><Stone /></div>
		<p>Communication is the skill of the century. <span>Hone it like your sword.</span></p>
	</div>
	<div class="entry">
		<h1><Brand /></h1>
		{#if data.continueTo}
			<p>Tailscale has signed you in. Continue to open Whetstone.</p>
			<!-- No preloading: hovering or touching must not load the destination. The click is a full, fresh navigation. -->
			<a class="btn primary lg block" href={data.continueTo} data-sveltekit-reload data-sveltekit-preload-data="off" data-sveltekit-preload-code="off" style="margin-top:14px">Continue</a>
		{:else if data.noMetadata && !data.configured}
			<p class="flash warn">This browser does not send the information Whetstone needs to trust Tailscale's sign-in. Use a current version of Chrome, Edge, Firefox or Safari.</p>
		{:else if !data.configured && data.tailscale}
			<p class="flash warn">Passphrase login is off. Open Whetstone through Tailscale Serve, signed in to the Tailscale account set in WS_TAILSCALE_LOGIN.</p>
		{:else if !data.configured}
			<p class="flash warn">No passphrase is configured. Set WS_PASSPHRASE_HASH (see the README).</p>
		{/if}
		{#if data.configured || !data.tailscale}<form method="POST">
			<label for="p">Passphrase</label>
			<input id="p" name="passphrase" type="password" autocomplete="current-password" required />
			{#if form?.error}<p class="flash bad">{form.error}</p>{/if}
			<button class="primary lg block" type="submit" style="margin-top:14px">Enter <ArrowRight size={19}/></button>
		</form>{/if}
	</div>
</div>

<style>
	.wrap { display: grid; grid-template-columns: 1fr 1fr; min-height: 100svh; }
	.cover { background: light-dark(#e8e7de, #292e30); display: grid; align-content: space-between; justify-items: center; overflow: hidden; }
	.art { width: 110%; }
	.cover p { font: 470 clamp(2rem, 3.4vw, 4rem)/1.08 var(--serif); letter-spacing: -.035em; margin: 6vw; max-width: 20ch; }
	.cover span { display: block; color: var(--accent); }
	h1 { margin-bottom: 36px; }
	h1 :global(.wordmark) { font-size: 2.45rem; }
	h1 :global(svg) { height: 1em; }
	.entry { width: min(390px, 85%); align-self: center; justify-self: center; padding: 40px 0; }
	@container (max-width: 760px) {
		.wrap { grid-template-columns: 1fr; grid-template-rows: auto auto 1fr; }
		.cover { display: contents; }
		.art { display: grid; place-items: center; height: clamp(132px, 32svh, 300px); overflow: hidden; width: 100%; background: light-dark(#e8e7de, #292e30); }
		.art :global(svg) { width: min(108%, 55svh); }
		.cover p { grid-row: 3; place-self: end center; margin: 0 0 32px; text-align: center; font-size: 1.15rem; line-height: 1.35; color: var(--muted); max-width: 24ch; letter-spacing: -.01em; }
		.entry { grid-row: 2; padding-block: 32px; }
		h1 { margin-bottom: 24px; }
		h1 :global(.wordmark) { font-size: 2rem; }
	}
</style>

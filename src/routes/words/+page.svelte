<script lang="ts">
	import { langLabel } from '$lib/content/exercises';
	import Plus from '@lucide/svelte/icons/plus';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Repeat from '@lucide/svelte/icons/repeat';
	import PenLine from '@lucide/svelte/icons/pen-line';
	let { data } = $props();
	const stages = $derived([
		{ title: 'Inbox', rows: data.inbox, tip: 'Confirm to start practising' },
		{ title: 'Learning', rows: data.learning, tip: 'Practise in your own sentences' },
		{ title: 'Active', rows: data.active, tip: 'Words you’ve graduated' }
	]);
</script>

<div class="heading">
	<div><div class="eyebrow">Library</div><h1>Words</h1></div>
	<a class="btn primary" href="/capture/word"><Plus size={17}/> Add a word</a>
</div>

<div class="layout">
	<section>
		{#each stages as stage}
			<div class="row heading">
				<h2>{stage.title} <span class="num">{stage.rows.length}</span></h2>
				<span class="small muted">{stage.tip}</span>
			</div>
			<div class="list">
				{#each stage.rows as v}
					<a class="list-item" href="/words/{v.id}">
						<div class="spacer">
							<div class="row"><b>{v.word}</b><span class="tag">{langLabel(v.lang)}</span></div>
							<span class="small muted">{(v.enrichment as any)?.definition ?? (v.enrichment ? '' : 'not enriched yet')}</span>
						</div>
						<span class="tiny muted num">{v.productiveUses} uses · {v.useDays.length} days</span>
						<ChevronRight size={17}/>
					</a>
				{:else}
					<p class="muted small">None yet.</p>
				{/each}
			</div>
		{/each}
	</section>
	<aside class="panel">
		<h2>Practise</h2>
		<a class="btn block" href="/x/b2"><Repeat size={17}/> Review</a>
		<a class="btn block" href="/x/b3"><PenLine size={17}/> Use it</a>
		<div class="divider"></div>
		<a href="/tot">Tip-of-the-tongue log <ChevronRight size={16}/></a>
		<a href="/capture/missed">Missing in Portuguese <ChevronRight size={16}/></a>
	</aside>
</div>

<style>
	.layout { display: grid; align-items: start; grid-template-columns: minmax(0, 1fr) 284px; gap: 5cqi; margin-top: 40px; }
	section .heading { margin-bottom: 12px; }
	h2 .num { color: var(--accent); margin-left: 6px; font: 500 1rem var(--mono); }
	.list { border-top: 1px solid var(--line); margin-bottom: 36px; }
	.list p { margin-block: 14px; }
	.list-item { padding-block: 17px; }
	.list-item b { font: 520 1.45rem var(--serif); letter-spacing: -.02em; }
	.list-item:hover b { color: var(--accent); }
	aside { margin: 0; padding: 20px; }
	aside a { display: flex; justify-content: space-between; align-items: center; min-height: 44px; font-size: .91rem; }
	aside .btn { justify-content: flex-start; margin-top: 10px; }
	@container (max-width: 755px) {
		.layout { grid-template-columns: 1fr; margin-top: 22px; gap: 26px; }
		aside { grid-row: 1; background: none; padding: 0; border: 0; box-shadow: none; display: grid; grid-template-columns: 1fr 1fr; gap: 0 10px; }
		aside h2, .divider { display: none; }
		aside .btn { justify-content: center; margin: 0; }
		aside a:not(.btn) { font-size: var(--tiny); padding-top: 8px; }
		aside a:not(.btn) :global(svg) { display: none; }
		.list-item { display: grid; grid-template-columns: 1fr auto; gap: 6px; }
		.list-item :global(svg) { grid-column: 2; grid-row: 1/3; }
		section .heading { gap: 6px; }
	}
</style>

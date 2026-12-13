<script lang="ts">
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import NotebookPen from '@lucide/svelte/icons/notebook-pen';
	let { data, form } = $props();
	const ago = (t: number | null) => {
		if (!t) return '—';
		const m = Math.round((Date.now() - t) / 60000);
		return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
	};
	const short = (p: string | null) => (p ? p.replace(/^\/home\/[^/]+\//, '~/') : '');
</script>

<div class="heading">
	<div><div class="eyebrow">Library</div><h1>Work sessions</h1></div>
	<a class="btn primary" href="/sessions/note"><NotebookPen size={17}/> Write a note</a>
</div>
<p class="muted">Save where you stopped and what comes next. The resume drill asks you to recall both before showing your note when you return to a task.</p>
<div class="layout">
	<section>
		<h2>{data.showingAll ? 'All sessions' : 'Recent sessions'}</h2>
		<div class="list" data-sveltekit-preload-data="off">
			{#each data.sessions as s}
				<div class="list-item">
					<div class="spacer">
						<a href="/sessions/{s.id}"><b>{s.title ?? s.id.slice(0, 8)}</b></a>
						<div class="muted small">{short(s.projectPath)}{s.source === 'manual' ? 'Manual' : ''} · {ago(s.lastActivity)}{#if s.note} · note {ago(s.note.createdAt)}{#if s.note.quality}, quality {(s.note.quality as any).score}{/if}{:else} · no note{/if}</div>
					</div>
					<a class="btn" href="/sessions/{s.id}?note=1">Note</a>
					<a class="btn" href="/sessions/{s.id}?resume=1">Resume <ArrowRight size={15}/></a>
				</div>
			{:else}
				<p class="muted">No sessions yet.</p>
			{/each}
		</div>
		<p class="muted small">{#if data.showingAll}Showing all {data.total}. <a href="/sessions">Show recent work only</a>{:else}Showing recent titled work sessions. <a href="/sessions?all=1">Show all {data.total}</a>, including automated agents.{/if}</p>

		<h2 id="new-session">Something else</h2>
		<form method="POST" action="?/create" class="row create">
			<input aria-label="Session title" name="title" placeholder="A meeting, a task, a thread…" style="flex:1" />
			<button type="submit">New session</button>
		</form>
		{#if form?.error}<p class="flash bad">{form.error}</p>{/if}
	</section>
	<aside>
		<form method="POST" action="?/toggle" class="panel">
			<h2>Resume drills <span class="tag" class:good={data.prompting}>{data.prompting ? 'On' : 'Off'}</span></h2>
			<p class="muted small">{data.prompting ? 'Resuming a session asks you to recall before showing the note.' : 'Resuming shows the note straight away. Nothing prompts you.'}</p>
			<input type="hidden" name="on" value={data.prompting ? '0' : '1'} />
			<button class="block" type="submit">{data.prompting ? 'Turn off' : 'Turn on'}</button>
		</form>
		<p class="muted small">Desktop shortcut: <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>N</kbd> (<kbd>Option</kbd> + <kbd>Shift</kbd> + <kbd>N</kbd> on Mac) opens a note for your most recently active work session. It stays inactive while you type in a field. <a href="/sessions/note">Write that note</a></p>
		{#if !data.transcripts}<p class="muted small">Claude Code sessions are not visible: WS_CLAUDE_PROJECTS_DIR is unset or not mounted.</p>{/if}
	</aside>
</div>

<style>
	.layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(290px, 31%); gap: 5cqi; margin-top: 36px; }
	h2:first-child { margin-top: 0; }
	.list { border-block: 1px solid var(--line); margin-bottom: 16px; }
	.list-item { padding: 20px 0; }
	.spacer a { color: var(--text); font-size: 1.06rem; }
	.spacer a:hover, .list-item a:last-child { color: var(--accent); }
	aside .panel { margin-top: 0; }
	aside p { margin-bottom: 18px; }
	.tag { vertical-align: middle; }
	@container (max-width: 835px) { .layout { grid-template-columns: 1fr; margin-top: 26px; } }
	@container (max-width: 540px) {
		.list-item, .create { display: grid; grid-template-columns: 1fr 1fr; }
		.list-item .spacer, .create > * { grid-column: span 2; }
	}
</style>

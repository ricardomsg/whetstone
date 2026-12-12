<script lang="ts">
	let { data } = $props();
	const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
</script>

<h1>Your coach's notes</h1>
{#if !data.where}
	<p class="muted">The notes cannot be read: their folder is missing or cannot be written.</p>
{:else}
	<p class="muted">What your coach keeps about you from one day to the next, as a teacher keeps notes on a student. Every answer in the chat and every nightly review is a session that starts in the coach's folder, is handed these notes, and writes to them itself.</p>
	<p class="muted small">They are files in {data.where}, under Notes: change or delete anything there. To have something remembered or forgotten from here, tell the coach in the chat (Alt+Shift+C). Preferences and Goals hold only what you told it yourself.</p>

	{#each data.files as f (f.file)}
		<div class="panel tight">
			<h2>{f.file}</h2>
			<div class="notes" class:muted={f.empty}>{@html f.html}</div>
		</div>
	{/each}

	{#if data.log.length}
		<h2>Log</h2>
		<p class="muted small">One file a day: what came up, and what the review set for the next day.</p>
		{#each data.log as l, i (l.day)}
			<details class="panel flat tight" open={i === 0}>
				<summary><b>{day(l.day)}</b></summary>
				<div class="notes">{@html l.html}</div>
			</details>
		{/each}
	{/if}

	{#if data.instructions}
		<h2>Its instructions</h2>
		<p class="muted small">AGENTS.md in the same folder: what the coach is told about keeping these notes and reading your journal. The file is yours to change, and the coach cannot.</p>
		<details class="panel flat tight">
			<summary><b>AGENTS.md</b></summary>
			<div class="notes">{@html data.instructions}</div>
		</details>
	{/if}
{/if}

<style>
	h2 { margin: 0 0 4px; }
	.notes { overflow-wrap: anywhere; }
	.notes :global(ul) { margin: 4px 0 0; padding-left: 20px; }
	.notes :global(li) { margin: 3px 0; }
	.notes :global(p) { margin: 4px 0; }
	summary { cursor: pointer; }
</style>

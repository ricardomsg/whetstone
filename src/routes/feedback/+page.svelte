<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
	const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
</script>

<h1>Feedback</h1>
<p class="muted">What you told the coach in the chat, and what came of it. The chat button is on every page (Alt+Shift+C).</p>
{#if form?.problem}<div class="flash warn">{form.problem}</div>{/if}

<h2>Standing notes for your coach <span class="muted small">({data.coach.length})</span></h2>
<p class="muted small">The nightly coach reads each of these every night until you remove it.</p>
{#each data.coach as f (f.id)}
	<div class="panel tight">
		<div class="row nowrap">
			<div style="flex:1;min-width:0"><b>{f.title}</b><div class="small muted body">{f.body}</div><div class="tiny faint">since {day(f.createdAt)}</div></div>
			<form method="POST" action="?/drop" use:enhance><input type="hidden" name="id" value={f.id} /><button class="ghost sm" type="submit">Remove</button></form>
		</div>
	</div>
{:else}
	<p class="muted small">None.</p>
{/each}

<div class="row">
	<h2>For the app <span class="muted small">({data.code.length})</span></h2>
	<span class="spacer"></span>
	{#if data.canStart && data.code.some((f) => f.status === 'open')}
		<form method="POST" action="?/start" use:enhance>
			{#each data.code.filter((f) => f.status === 'open') as f}<input type="hidden" name="id" value={f.id} />{/each}
			<button class="sm" type="submit">Start a session on all that wait</button>
		</form>
	{/if}
</div>
<p class="muted small">{data.canStart ? 'A coding session picks these up when you start one.' : 'These wait until a coding session reads them with ww feedback.'} When one is finished, what was done shows here and in the chat.</p>
{#each data.code as f (f.id)}
	<div class="panel tight">
		<div class="row nowrap">
			<div style="flex:1;min-width:0">
				<div class="row" style="gap:8px"><b>{f.title}</b>{#if f.status === 'started'}<span class="tag good">a session has it</span>{:else}<span class="tag">waiting</span>{/if}</div>
				<div class="small muted body">{f.body}</div>
				<div class="tiny faint">{day(f.createdAt)}{f.context?.about ? ` · said on ${f.context.about}` : ''}</div>
			</div>
			<div class="col">
				{#if data.canStart && f.status === 'open'}<form method="POST" action="?/start" use:enhance><input type="hidden" name="id" value={f.id} /><button class="sm" type="submit">Start</button></form>{/if}
				<form method="POST" action="?/drop" use:enhance><input type="hidden" name="id" value={f.id} /><button class="ghost sm" type="submit">Remove</button></form>
			</div>
		</div>
	</div>
{:else}
	<p class="muted small">Nothing waiting.</p>
{/each}

{#if data.closed.length}
	<h2>Closed</h2>
	{#each data.closed as f (f.id)}
		<div class="panel flat tight">
			<div class="row nowrap">
				<div style="flex:1;min-width:0">
					<div class="row" style="gap:8px"><b>{f.title}</b><span class="tag" class:good={f.status === 'done'}>{f.status === 'done' ? 'done' : 'removed'}</span><span class="tiny faint">{f.route === 'coach' ? 'coach' : 'app'} · {day(f.updatedAt)}</span></div>
					{#if f.resolution}<div class="small body">{f.resolution}</div>{/if}
				</div>
				<form method="POST" action="?/reopen" use:enhance><input type="hidden" name="id" value={f.id} /><button class="ghost sm" type="submit">Reopen</button></form>
			</div>
		</div>
	{/each}
{/if}

<style>
	.body { white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 2px; }
</style>

<script lang="ts">
	import { EXERCISES, PAUSED } from '$lib/content/exercises';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	let { data } = $props();
	const games = Object.values(EXERCISES).filter((exercise) => exercise.kind === 'game').filter((exercise) => !PAUSED[exercise.code]);
	const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
	const cov = (ex: string, lang: string) => data.coverage.find((c) => c.exercise === ex && c.lang === lang);
</script>

<div class="heading">
	<div><div class="eyebrow">Practice</div><h1>Train</h1></div>
	<a class="btn" href="/today">Today's session <ArrowRight size={17} /></a>
</div>
<p class="muted">Play a game, practise what you saved, or pick up where you left off.</p>
<section aria-labelledby="games-heading">
	<h2 id="games-heading">Games</h2>
	<p class="muted small">{COUNT[games.length] ?? games.length} games you can play straight away, in English or European Portuguese.{#each Object.values(PAUSED) as note}<span class="pause">{note}</span>{/each}</p>
	<div class="games">
		{#each games as game}
			<article class="game" style:--ink={game.colour}>
				<div class="art"><img src={game.illustration} alt="" width="200" height="160" /></div>
				<div class="game-copy"><span class="eyebrow">{game.skillName}</span><h3>{game.title}</h3><p>{game.short}</p></div>
				<div class="langs">
					{#each (game.langLabels ? [['pt-PT', game.langLabels['pt-PT']], ['en', game.langLabels.en]] : [['en', 'English'], ['pt-PT', 'Português']]) as [lang, name]}
						{@const coverage = cov(game.code, lang)}
						<a class="lang" href="{game.href}?lang={lang}">
							<span class="sr-only">Play {game.title} in </span><span class="row nowrap"><b>{name}</b><ChevronRight size={14} /></span>
							{#if coverage}<span class="tiny muted num">{coverage.seen} / {coverage.total} seen</span>{/if}
						</a>
					{/each}
				</div>
				{#if game.setup}<a class="setup small" href={game.setup}>Choose languages: definition in one, answer in one or both <ChevronRight size={14} /></a>{/if}
			</article>
		{/each}
	</div>
</section>

<section aria-labelledby="tools-heading" class="tools">
	<h2 id="tools-heading">Tools &amp; practice</h2>
	<p class="muted small">Work with your saved words, conversations and tasks, or check your progress.</p>

	<section class="tool-group" aria-labelledby="vocabulary-heading">
		<h3 id="vocabulary-heading">Your vocabulary</h3>
		<p class="muted small">Save words, recall them later, and practise using them in your own sentences.</p>
		<div class="list">
			<a class="list-item" href="/words"><div><b>Word inbox</b><p class="small muted">Add a word you met while reading, then confirm its meaning to start learning it.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/tot"><div><b>Tip-of-the-tongue log</b><p class="small muted">Capture a word you could not find. Once resolved, it joins your review cards.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/capture/missed"><div><b>Missing in Portuguese</b><p class="small muted">Only the English word came? Save it, try to find the Portuguese at once, and meet it again in later rounds.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/x/b2"><div><b>Review</b><span class="count small">{data.due} due</span><p class="small muted">Recall words from their meaning or fill a gap. Cards come from your inbox, tip-of-the-tongue log and Definition → word practice.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/x/b3"><div><b>Use it</b><span class="count small">{data.learning} in learning</span><p class="small muted">Write sentences with words you confirmed in the inbox. This is separate from the sentence step inside Definition → word.</p></div><ChevronRight size={18} /></a>
		</div>
	</section>

	<section class="tool-group" aria-labelledby="conversations-heading">
		<h3 id="conversations-heading">Your conversations</h3>
		<p class="muted small">Start with a recap of a real conversation. The two practice modes use its confirmed key points.</p>
		<div class="list">
			<a class="list-item" href="/capture/recap"><div><b>Conversation recap</b><p class="small muted">Save what was decided, the current state and what is still open.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/threads"><div><b>Delayed recall</b><span class="count small">{data.threadsDue} due</span><p class="small muted">Recall a saved conversation before seeing its key points. The first recall is due the next day.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/threads"><div><b>Re-entry drill</b><p class="small muted">Choose a saved conversation, then write an opener to pick it up again. You have 60 seconds.</p></div><ChevronRight size={18} /></a>
		</div>
	</section>

	<section class="tool-group" aria-labelledby="work-heading">
		<h3 id="work-heading">Your work sessions</h3>
		<p class="muted small">Leave a note when you stop working. Use it to get back into the task later.</p>
		<div class="list">
			<a class="list-item" href="/sessions/note"><div><b>Resume note</b><p class="small muted">Write where you stopped, what comes next and anything still blocking you.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/sessions"><div><b>Sessions &amp; resume drill</b><p class="small muted">Choose a work session. Recall where you stopped before seeing your note. Switch the drill off to open the note directly.</p></div><ChevronRight size={18} /></a>
		</div>
	</section>

	<section class="tool-group" aria-labelledby="progress-heading">
		<h3 id="progress-heading">Assessments &amp; progress</h3>
		<div class="list">
			<a class="list-item" href="/benchmark"><div><b>Benchmark</b><span class="count small">Assessment</span><p class="small muted">A fixed test every four weeks to compare your progress over time. Allow about 15 minutes.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/checkin"><div><b>Check-in</b><p class="small muted">Six optional questions about sleep, energy and stress.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/history"><div><b>History</b><p class="small muted">See past answers and feedback, or dispute a judged score.</p></div><ChevronRight size={18} /></a>
			<a class="list-item" href="/dashboard"><div><b>Progress</b><p class="small muted">See your skill ratings and trends over time.</p></div><ChevronRight size={18} /></a>
		</div>
	</section>
	<a class="settings-link" href="/settings"><b>Settings</b><span class="small muted">AI feature switches, training preferences and data exports.</span><ChevronRight size={18} /></a>
</section>

<style>
	.pause { display: block; margin-top: 4px; color: var(--faint); }
	#games-heading, #tools-heading { margin-bottom: 4px; }
	.games { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 252px), 1fr)); gap: var(--gap); margin-top: 20px; }
	.game { display: flex; flex-direction: column; border-radius: var(--radius); background: var(--panel); border: 1px solid var(--line-soft); overflow: hidden; }
	.art { display: grid; place-items: center; background: color-mix(in srgb, var(--ink) 10%, var(--bg)); }
	.art img { width: 100%; height: 146px; transition: transform .24s; }
	.game:focus-within img, .game:hover img { transform: translateY(-4px); }
	.game-copy { padding: 18px 19px; flex: 1; }
	.game h3 { font: 520 1.65rem/1.1 var(--serif); letter-spacing: -.025em; margin: 8px 0; }
	.eyebrow { color: var(--ink); }
	.game p { color: var(--muted); font-size: .92rem; margin-bottom: 0; }
	.langs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.lang { color: var(--text); padding: 12px 14px; border-block: 1px solid var(--line-soft); }
	.lang + .lang { border-left: 1px solid var(--line-soft); }
	.lang .row { font-size: .89rem; gap: 2px; justify-content: space-between; }
	.game a:hover { background: var(--panel-2); }
	.game a:focus-visible { outline-offset: -3px; }
	.setup { display: flex; align-items: center; gap: 6px; padding: 10px 14px; min-height: 48px; }
	.tools { margin-top: 44px; }
	.tool-group { margin-top: 28px; padding-top: 18px; border-top: 1px solid var(--line); display: grid; grid-template-columns: 1fr 2fr; gap: 0 5cqi; grid-template-rows: auto 1fr; }
	.tool-group h3 { font: 520 1.45rem var(--serif); margin: 0; }
	.list { grid-area: 1/2/3/3; }
	.list-item { padding: 16px 8px; }
	.list-item:first-child { padding-top: 0; }
	.list-item > div { flex: 1; }
	.list-item p { margin: 3px 0 0; }
	.count { display: inline-block; margin-left: 10px; color: var(--accent); }
	.settings-link { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; color: var(--text); padding: 14px 0; margin-top: 20px; border-top: 1px solid var(--line); }
	.settings-link span { flex: 1; }
	@container (min-width: 795px) {
		.game { display: grid; grid-template-rows: subgrid; grid-row: span 4; gap: 0; }
		.langs:last-child { grid-row: span 2; }
		.lang { padding: 16px; }
		.langs:last-child .lang { display: flex; flex-direction: column; justify-content: center; }
		.lang .row { margin-bottom: 4px; }
	}
	@container (max-width: 794px) {
		.games { grid-template-columns: 1fr; }
		.game { display: grid; grid-template-columns: 29% 1fr; }
		.art img { height: auto; width: min(100%, 146px); }
		.game-copy { padding: 14px; }
		.game h3 { font-size: 1.35rem; }
		.langs, .setup { grid-column: 1 / -1; }
		.tool-group { display: block; }
		.list-item:first-child { padding-top: 12px; }
	}
</style>

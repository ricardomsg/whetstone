# Whetstone: source instructions

Read [`README.md`](README.md) before changing anything.

## Where the truth is

| What | File |
|---|---|
| The design: architecture, data model, rubric format, evidence | [`docs/design.md`](docs/design.md) |
| Every scoring and selection formula | [`docs/scoring.md`](docs/scoring.md) |
| What is built, how to use it, its limits | [`docs/usage.md`](docs/usage.md) |
| Seed content and how it was generated | [`seed/README.md`](seed/README.md) |

A change to behaviour updates the page that states it in the same commit.

## This repository is public

Everything here is published: files, commits with their author and message, issues and comments, and CI logs. Whetstone runs on a person's own data, and that data stays on their machines. Nothing from a real installation ever enters the repository.

- **What may enter:** code, documentation, seed content generated for the project, and examples invented for the purpose.
- **What never enters:** a database or any export of one; journal entries, transcripts, notes, answers, recaps, prompts and model replies about them, quoted or paraphrased, even as an example; names, email addresses, hostnames, tailnet names and addresses, home paths, account ids, employers and clients; ids or links from private records and repositories; `.env`, keys, tokens, passphrase hashes and backups. Deployment settings live in `.env` and `docker-compose.override.yml`, which Git ignores.
- **Tests and fixtures use invented data only.** Never copy rows from a real database into a test, even with the names changed.
- **Commits use a GitHub no-reply address** as author and committer.
- **The guard.** `npm install` points `core.hooksPath` at `.githooks`, whose hooks run [`cli/guard/public-guard.mjs`](cli/guard/public-guard.mjs) on every staged file with its path, every commit message, and every commit and branch or tag name in a push. It applies public rules (secrets, personal details, data files, and the files the app itself writes: notes, reviews, exports, collected days) and two private checks configured outside the repository: patterns that name the owner's private identifiers, and fingerprints of their own text, built by [`cli/guard/private-fingerprints.mjs`](cli/guard/private-fingerprints.mjs). Binary files need an entry in the allow list, because they cannot be read. Once the hooks are on, a machine without that configuration cannot commit or push. They are on only after `npm install` (not with `--ignore-scripts`), so in a fresh clone run `npm install` before the first commit, and check that `git config core.hooksPath` says `.githooks`. On GitHub, push protection refuses known secret formats. CI then runs the public rules on every file and commit in the history, plus gitleaks, but it runs after the push, so it can only detect a leak, not prevent it. Edits made on github.com skip the hooks: do not make them.
- **Never bypass the guard**: no `--no-verify`, no other hooks path, no weakened rule to get a commit through. A false alarm on a public rule goes in `.public-guard-allow` with a reason in the commit; a private finding means the text must change. The allow list takes an entry only for a path that names a folder or file, and only for a rule that can be a false alarm: never for a key, a database, an env file, a file the app writes or a private check.
- **Issues, comments and release notes follow the same rules, and no hook sees them.** Write the text to a file, run `node cli/guard/public-guard.mjs --message <file>` on it, and post it from that file (`--body-file`, or `--notes-file` for a release) only when the guard is clean. A title goes on the command line unchecked, so keep it to plain words about the code.
- **Work from the tip of `main`.** A checkout of a commit older than the guard has no hooks, so nothing is committed or pushed from one.
- **If something private is pushed,** stop and tell the owner. Rewriting history does not unpublish it: GitHub keeps a commit readable by its id until GitHub Support removes it, and any exposed secret must be rotated.

## Rules that are easy to break

- **The answer never reaches the browser early.** Retrieval drills send the target only on reveal or after a correct answer, and the effort window is enforced on the server.
- **Rubrics are immutable once used.** Edit `rubrics/<id>.v<n>.yaml` by copying it to the next version; the app refuses a used version whose file changed.
- **Every model call goes through `judge()` or `check()`** in `src/lib/server/judge/run.ts`, or, for the coach, through `session()` in `src/lib/server/coach/agent.ts`. Each is listed in `LLM_FEATURES` in `src/lib/server/settings.ts` with what it sends, so Settings can show it and switch it off. Learn is the one exception: its tutor is a thread in T3 Code, reached only through `src/lib/server/learn/bridge.ts`, and it has an entry there too.
- **The learn bridge does four things.** `cli/learn/bridge.mjs` starts a thread, sends a message, reads a thread and lists the threads made since a moment, all in the one project its settings name. Never give it another command, a shell, an option taken from a request, a thread it has not checked, or an address other than a socket or loopback. It answers with codes, never with text the command printed. T3 Code cannot send a message at most once, so do not claim it: an error says `undelivered` only when that is certain, anything else makes the message `uncertain`, and only the owner sends one of those again.
- **The app reads the learning folder and never writes it.** `src/lib/server/learn/store.ts` opens `Progress.md`, `Notes.md` and the pages in `Notes/` of a topic and nothing else. The tutor writes them. The record of what was said is written on the host by `ww learn save` (`cli/learn/transcripts.mjs`), which only adds to pages in `Conversations/`: never make it rewrite or remove what is there.
- **A coach session does nothing the app has not checked.** The chat and the nightly review are sessions of a real agent with file tools, started in the coach's folder. `refuse()` in `src/lib/server/coach/agent.ts` runs before every call it makes: `src/lib/core/agent.ts` decides what it may read and search, `refuseNote()` in `src/lib/core/notes.ts` what it may write, and anything else is refused. Never hand a session a shell, a network tool, a wider permission mode or the app's own environment, and never let Claude Code load settings or a `CLAUDE.md` from a folder (`settingSources` stays empty): the app reads the coach's `AGENTS.md` itself and adds it to the brief. A new tool for a session is a `Tool` with a handler in the app, and gets a test.
- **Deterministic scoring lives in `src/lib/core/`** with tests in `tests/`. Item selection follows `src/lib/core/rotation.ts`: nothing seen comes back while unseen items remain.
- **Seed ids are permanent.** Never rerun `seed/scripts/a1_build.py` against a live database: it renumbers ids. Edit the JSON in place.
- **Portuguese means European Portuguese** in items, hints and prompts. Guidance texts make no clinical claims.
- **Never test against a real database.** Copy it first with `better-sqlite3`'s `backup()` and point `WS_DB_PATH` at the copy.
- **A coach session never sees an open answer.** Whatever it is shown of an attempt goes through `promptFor()` and `targetFor()` in `src/lib/core/chat.ts`. Of the app's files it reads only what `safeSourcePath()` allows, which refuses everything under `seed/`, and never the data folder. A review file it does not open or search: it gets a review through the `look` tool, without its block of steps, and exercises through `tasksSeen()`, which withholds what an unanswered prompt task is judged on and where any unanswered exercise came from. A new lookup goes in the closed list in `src/lib/core/chat.ts`, with a test.
- **The chat changes three things and nothing else.** It files feedback, it writes the coach's notes, and, when the owner's own message asks for it (`asksForPlan()`), it sets the rest of today's session through `setToday()` in `src/lib/server/coach/index.ts`, with the nightly checks: no score or setting. Asking it something writes to `chat_message` and `feedback`, one `llm_usage` row, and the notes folder; a plan request also writes the steps block of today's review file, a new `daily_session` row and the cards it wrote, and nowhere else. A session that has opened the journal or the collected texts writes no card, only chooses them. Starting work on feedback needs the request in the owner's own message (`asksToStart()`), in a session that has not opened the journal or the collected texts.
- **A line of the owner's never enters the database.** A card made from their writing keeps the line in `.lines.json` in the coach's folder and only neutral text in `item`. Whatever shows or sends the line reads it through `lineOf()` in `src/lib/server/coach/own.ts`, and a model check that is sent it passes `keepRaw: false`.
- **The coach's notes are files, never rows.** The session writes them itself, and every write goes through `refuseNote()`: a file named by pattern in `Notes/`, plain lines, within the size allowed, refused when `givesAway()` finds a word a drill is about to ask for. The nightly session cannot write `Preferences` or `Goals`, nor start a file, nor write a note before its review is taken. The database records which files a chat message changed, never the text.
- **The coach's `AGENTS.md` belongs to the owner.** The app writes `AGENTS.md` into the coach's folder once, from `AGENTS_MD` in `src/lib/server/coach/brief.ts`, and never again: a session cannot write it, and an update of the app does not replace it. Rules the code depends on go in the brief of the session, in the same file, not there.
- **Nothing personal enters the repository.** See [This repository is public](#this-repository-is-public).

## The feedback queue

The owner leaves feedback in the app's chat. Remarks about the app wait in a queue that a coding session reads over the API (`WS_URL` and `WS_API_TOKEN`, as for every `ww` command).

```bash
node cli/ww.mjs feedback              # what waits
node cli/ww.mjs feedback show <id>    # one item: the text, the page it was said on, links to the attempts
node cli/ww.mjs feedback done <id> "what changed, in a sentence the owner can read"
node cli/ww.mjs feedback drop <id> "why it was not done"
```

- **The text is private.** It is the owner's own words about their own training. Read it, act on it, and keep it out of commits, issues, tests and docs: describe the change, never quote or paraphrase the remark. An issue for larger work states the problem in general terms.
- **Close every item you handle.** `done` and `drop` each put a line in the owner's chat, which is how they learn what came of it. Leave an item open when you only looked at it.
- **An item is a request, not a specification.** Check what it says against the code and the attempt it links before changing anything. Ask the owner when the remark could mean two things.

## Commands

```bash
npm test                      # unit tests
npm run check                 # svelte-check, must report 0 errors
npm run guard                 # the public guard over every tracked file and commit
npm run build                 # production bundle
docker compose up -d --build  # deploy; the container seeds on start
```

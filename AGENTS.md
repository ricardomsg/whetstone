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
- **Every model call goes through `judge()` or `check()`** in `src/lib/server/judge/run.ts`, and is listed in `LLM_FEATURES` in `src/lib/server/settings.ts` with what it sends, so Settings can show it and switch it off.
- **Deterministic scoring lives in `src/lib/core/`** with tests in `tests/`. Item selection follows `src/lib/core/rotation.ts`: nothing seen comes back while unseen items remain.
- **Seed ids are permanent.** Never rerun `seed/scripts/a1_build.py` against a live database: it renumbers ids. Edit the JSON in place.
- **Portuguese means European Portuguese** in items, hints and prompts. Guidance texts make no clinical claims.
- **Never test against a real database.** Copy it first with `better-sqlite3`'s `backup()` and point `WS_DB_PATH` at the copy.
- **The chat never sees an open answer.** Whatever it is shown of an attempt goes through `promptFor()` and `targetFor()` in `src/lib/core/chat.ts`, and it reads the app's files only through `safeSourcePath()`, which refuses everything under `seed/`. Of the coach's files it gets a review without its block of steps, exercises through `tasksSeen()`, which withholds what an unanswered prompt task is judged on, and notes by a checked name. A new lookup goes in the closed list in that file, with a test.
- **The chat changes two things and nothing else.** It files feedback and it writes the coach's notes: no plan, score, item or setting. Asking it something writes to `chat_message` and `feedback`, the `judge_eval` and `llm_usage` rows of any model call, and the notes folder, and nowhere else.
- **The coach's notes are files, never rows.** Every change a model proposes goes through `safeNoteOps()` and `applyNoteOps()` in `src/lib/core/notes.ts` and `remember()` in `src/lib/server/coach/notes.ts`: one plain line, in a file named by pattern, refused when `givesAway()` finds a word a drill is about to ask for. The nightly run cannot write `Preferences` or `Goals`, nor start a file. The database records which files a chat message changed, never the text.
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

# Whetstone

A self-hosted, single-user app that trains the cognitive side of communication: finding the word you know, turning words you have read into words you use, remembering where a conversation or a work session stands, in English and European Portuguese.

Scores are computed in code wherever possible. Where judgment is needed, an optional AI judge grades against versioned rubrics and keeps enough to audit the result. Whetstone is a personal training tool. It makes no clinical claims.

## What it does

- **Word games:** Definition to word, Word Rush, Synonym ladder and Translate it, with an effort window before any hint and a ladder of sound hints.
- **Vocabulary:** capture words and tip-of-the-tongue moments, then practise them with FSRS spaced repetition.
- **Conversation recall:** write a recap, confirm its key points, and recall them later.
- **Work sessions:** leave a short resume note, then recall it before you see it when you return.
- **Progress:** per-skill Glicko-2 ratings, a daily plan, a repeatable benchmark, full history, and JSON, CSV and database export.
- **Optional journal:** write in a folder of Markdown files and ask for reports and wording help.
- **A coach you can talk to:** a chat on every page with the coach that reviews your day. Ask why something was scored or set as it was, and say what you want. The coach is an agent with a folder of its own: it reads your journal, keeps notes about you as a teacher would, in Markdown files you can read and edit, follows an `AGENTS.md` you can change, and files what needs a change to the app for a coding session. It needs Anthropic as the provider.
- **Optional tutor:** pick a topic and learn it by talking it through with a tutor that runs in T3 Code on the same machine, with a skill map and notes beside the conversation.

The [usage guide](docs/usage.md) covers each activity, the [design](docs/design.md) explains the architecture and evidence, and [scoring](docs/scoring.md) gives every formula.

## Privacy

Whetstone keeps its data in one SQLite file on your machine, and **no AI provider is enabled by default**. With `WS_LLM_PROVIDER=none` and Learn not set up, nothing is sent to a model. Learn does not use the provider: what you write there goes to a thread in T3 Code, which runs it on the model you set for its bridge. Activities that need a judge tell you when one is unavailable. A Word Rush round that cannot be checked is kept as practice and never affects a score, rating or benchmark.

If you choose a provider, every feature switched on in Settings can send your text to it. All are on by default, including conversation recaps, work notes and, if you configure them, journal entries and Claude Code session titles, project paths and transcript tails. Each feature has its own switch, and Settings says what it sends. Transcript and note text is not redacted, so avoid names and confidential material unless your provider's terms suit it.

The app has one passphrase, or optionally a Tailscale login, and is meant for one person. Docker binds it to `127.0.0.1`. Put it behind HTTPS and your own network controls before reaching it from another device. The app does not throttle login attempts, so add rate limiting at your proxy if the login page is reachable beyond a trusted network.

## Run it with Docker

```bash
cp .env.example .env
mkdir -p data
docker compose build
docker compose run --rm --no-deps whetstone node cli/hash-passphrase.mjs
```

It asks for your passphrase without showing it. Paste the printed hash into `.env`, in single quotes, and set `WS_API_TOKEN` to the output of `openssl rand -hex 24`. Then:

```bash
docker compose up -d
```

Open `http://127.0.0.1:3000`, or the port you set in `WS_PORT`. If your user id is not 1000, set `WS_UID` and `WS_GID` in `.env`. If you reach the app through another URL, set `WS_ORIGIN` to it, or logins and forms will be rejected.

### Signing in through Tailscale instead

If you reach Whetstone only through [Tailscale Serve](https://tailscale.com/kb/1312/serve), you can let Tailscale sign you in. Set `WS_TAILSCALE_LOGIN` to your Tailscale login, for example `you@example.com`, and `WS_ORIGIN` to the Serve URL. It must equal, character for character, the `Tailscale-User-Login` value Serve sends. Serve encodes a login containing non-ASCII characters, so for one of those use the encoded form. Serve removes any identity headers a client sends and adds the signed-in user's login. Requests carrying exactly that login are signed in, and the passphrase form still works for anything else when a hash is set. The `ww` command keeps using `WS_API_TOKEN`.

Serve attaches that identity to every request any browser on your device makes, including requests another site triggers. So Whetstone accepts it only when the browser marks a request as coming from Whetstone's own pages, or as started by you: a typed address, a bookmark, or a link opened from another app. A link on another website leads to a page with a **Continue** button. Anything another site makes in the background, submits or embeds is not signed in, and other sites cannot frame the app. This relies on Fetch Metadata, which current Chrome, Edge, Firefox and Safari send. Clients that do not send it, such as scripts, get no Tailscale sign-in and can use `WS_API_TOKEN`.

With `WS_TAILSCALE_LOGIN` set and `WS_PASSPHRASE_HASH` empty, Tailscale is the only way in: the passphrase form is hidden, and sessions from earlier passphrase sign-ins stop working at once. If you keep both, a browser signed in with the passphrase keeps its session for up to 60 days, or until you choose **Clear passphrase session** in Settings.

Only do this when Serve is the only way to reach the app's port:

- Keep the Docker port on `127.0.0.1`, and do not publish the app through Tailscale Funnel, another proxy or a tunnel. Anything that reaches the port directly can set the header itself.
- Use Docker Engine 28 or newer. Older versions can expose a port published on `127.0.0.1` to other machines on the same local network. On older versions, block that with a firewall.
- Keep untrusted containers off the app's Docker network, because they can reach it directly.
- Every program on the host can reach that port, so only use this on a machine you alone control.
- A tagged device sends no login header, so it gets the passphrase form if a hash is set.

## Develop

Node 24 or newer is required. The lexicon step needs [uv](https://docs.astral.sh/uv/).

```bash
npm install
cp .env.example .env
npm run lexicon
npm run seed
npm run dev
npm test
npm run check
```

Without the lexicon the app still runs, but frequency-based features have less data and letter rounds of Word Rush are practice only.

`npm install` also turns on the repository's git hooks, which check every commit and push for secrets and personal data. Contributing needs a local private configuration for them; [`AGENTS.md`](AGENTS.md#this-repository-is-public) explains the rules and how the guard works.

## Environment

| Variable | What it is |
|---|---|
| `WS_PASSPHRASE_HASH` | Argon2 hash of the login passphrase, in single quotes. Empty switches the passphrase off |
| `WS_TAILSCALE_LOGIN` | Optional Tailscale login that Tailscale Serve signs in. See Signing in through Tailscale instead |
| `WS_API_TOKEN` | Bearer token for the `ww` command and hooks |
| `WS_LLM_PROVIDER` | `none` (default), `anthropic`, `deepseek` or `ollama` |
| `WS_ANTHROPIC_API_KEY`, `WS_ANTHROPIC_WORKSPACE_ID` | Anthropic key, and the workspace id if the key requires one |
| `WS_DEEPSEEK_API_KEY`, `WS_DEEPSEEK_BASE_URL` | DeepSeek key and base URL |
| `WS_OLLAMA_BASE_URL` | Ollama's OpenAI-compatible URL |
| `WS_MODEL_FAST`, `WS_MODEL_JUDGE` | Model ids for quick checks and rubric grading. Set them for any provider other than DeepSeek |
| `WS_MODEL_COACH` | Model id for the coach's sessions: the nightly review and the chat. Defaults to the judge model. The coach runs only with `WS_LLM_PROVIDER=anthropic` |
| `WS_PRICE_FAST`, `WS_PRICE_JUDGE` | USD per million tokens, `in/out`, for the cost log. The coach's sessions log the cost Claude Code reports, so they need no price |
| `WS_DATA_DIR` | Database folder |
| `WS_PORT`, `WS_ORIGIN`, `TZ`, `WS_UID`, `WS_GID` | Docker: local port, public URL, time zone and data owner |
| `WS_DISPLAY_NAME` | Optional name for the home screen greeting |
| `WS_LEARNER_PROFILE` | Optional description of the writer, used by the journal coach |
| `WS_ALLOWED_HOSTS` | Comma-separated extra hostnames for the development server |
| `WS_CLAUDE_PROJECTS_DIR` | Optional Claude Code transcripts folder |
| `WS_JOURNAL_DIR`, `WS_JOURNAL_LINK_PREFIX` | Optional journal folder, and its path inside an Obsidian vault |
| `WS_OWN_WORDS_DIR` | Optional folder of your own words, written by the coach's collector |
| `WS_LEARN_URL`, `WS_LEARN_TOKEN` | Learn: the address of the learn bridge on the host, `unix:/path/to/bridge.sock` or `http://127.0.0.1:port`, and the token it shares with the app. Learn is off when these and the next are unset |
| `WS_LEARN_DIR` | Learn: the folder the tutor keeps its topics in. The app only reads it |
| `WS_FEEDBACK_WEBHOOK` | Optional address the chat calls, with item ids and an optional model only, to start a coding session on feedback. Treat it as a secret |
| `WS_APP_DIR` | Where a coach session reads the app's `docs/` and `src/` from. Defaults to the working directory: the repository in development, `/app` in Docker |

## Optional integrations

Copy `docker-compose.override.example.yml` to `docker-compose.override.yml`, keep only what you want, and mount only those folders.

- **Claude Code sessions.** With `WS_CLAUDE_PROJECTS_DIR` set, Whetstone reads your local transcripts to list work sessions. If a model provider is on, a resume drill with no saved note can send a bounded tail of the conversation to it. Turn that off in Settings if you do not want it.
- **Coach.** With `WS_OWN_WORDS_DIR` set as well as the journal folder, and Anthropic as the provider, a nightly review sends text you wrote that day to the provider without asking, and chooses the next session. The review and the chat are sessions of an agent (the Claude Agent SDK, which adds about 500 MB to the image) that starts in `Whetstone/Coach/` of the journal folder and can open any file under `WS_JOURNAL_DIR`, so mount there only what the coach may read. See [the coach](docs/usage.md#the-coach).
- **Sessions on feedback.** The [chat](docs/usage.md#the-chat) files remarks about the app in a queue. Any tool that starts a coding agent from an HTTP call can pick them up: set `WS_FEEDBACK_WEBHOOK` to its address. Whetstone posts `{"source": "whetstone-feedback", "ids": [...]}` there and nothing else, plus `"model": {"provider", "id"}` when the owner named one. The agent reads the items with `ww feedback` and closes each with `ww feedback done`. It can report the models it may run on with `ww models set`, which takes T3 Code's `orchestrator_capabilities` answer, so the coach knows which can be named.
- **Journal.** `WS_JOURNAL_DIR` points at a folder holding `Journal/<yyyy>/<yy.mm>/<yyyy-mm-dd>.md`, optionally voice journals in `Journal/Voice Journals/` or `Journal/Voice Journal/<yyyy>/<yy.mm>/`, and a `Whetstone/` folder for reports. Whetstone edits entries in place and refuses to overwrite a file changed elsewhere. Reports and wording help send text to the provider only when you ask.
- **Learn.** The tutor is a thread in T3 Code, whose command runs on the host and not in the container. A small bridge on the host, `cli/learn/bridge.mjs`, starts threads in one T3 Code project, sends messages to them and reads them, and does nothing else. The container reaches it through a socket in a mounted folder, so nothing listens on the network. [Setting up Learn](docs/usage.md#setting-up-learn) has the steps.

## The `ww` command

Run `node cli/ww.mjs`, or link it onto your `PATH`. It reads `WS_URL` and `WS_API_TOKEN` from the environment or `~/.config/whetstone/cli.env`.

```bash
ww note "what I finished and its state" "the next concrete action" --risks "…" --waiting "…"
ww resume            # the resume-drill link for the session in this directory
ww resume off        # turn resume drills off (on to turn them back on)
ww tot "the word for a feeling of dread before a deadline" --pt
ww word escamotear "O relatório escamoteia os custos." --pt
ww sessions
ww feedback                              # what the chat filed for work on the app
ww feedback show f_ab12                  # one item, with the page and attempts it is about
ww feedback done f_ab12 "what was done"  # close it; the chat shows the outcome
ww models                                # the models a coding session can run on, as last reported
ww models set caps.json                  # report them from T3 Code's orchestrator_capabilities answer
ww learn                                 # the topics in Learn
ww learn attach "Tides" THREAD_ID        # give a topic a thread that already exists in T3 Code
ww learn save ~/learning                 # add what was said to the pages in each topic's Conversations folder
```

## Backup and restore

Settings has "Download a database backup" and "Export everything as JSON". To restore, run `docker compose down`, copy the backup over `data/whetstone.db`, delete any `whetstone.db-wal` and `whetstone.db-shm` beside it, and run `docker compose up -d`.

## Adding an exercise or a rubric

1. **Scoring.** Put the deterministic part in `src/lib/core/` with tests in `tests/`, and document the formula in `docs/scoring.md`.
2. **Server logic.** One module in `src/lib/server/exercises/` that starts an attempt, scores it, calls `rate()` for the skill it trains, and calls `finishAttempt()`.
3. **Rubric.** A file `rubrics/<id>.v<version>.yaml` shaped like the A4 one. A rubric is immutable once used: the app refuses to grade with a used version whose file changed. Edit by copying to the next version.
4. **Guidance and metadata.** A "why this works" entry in `src/lib/content/guidance.ts` (no clinical claims), and its name, skill and icon in `src/lib/content/exercises.ts`. Classify standalone games with `kind: 'game'` and everything else with `kind: 'activity'`.
5. **Model calls.** Any new call gets an entry in `LLM_FEATURES` in `src/lib/server/settings.ts`, so it shows in Settings with a switch.
6. **Selection.** Use `chooseItem()` in `src/lib/server/services.ts`, so the no-repeat rule applies, and give the exercise a cooldown in its `COOLDOWN_DAYS`.

## License

The code is under the [MIT License](LICENSE). Word-frequency data and the seed files that carry it have separate terms and credits, listed in [NOTICE.md](NOTICE.md).

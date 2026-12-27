# Whetstone: design

This page records how Whetstone is built and why. The [usage guide](usage.md) describes what it does day to day, and [scoring](scoring.md) gives the formulas.

| Choice | What was chosen |
|---|---|
| Stack | SvelteKit on Node 24, SQLite through Drizzle, Zod, `ts-fsrs` 5 |
| Where it runs | One Docker container, on localhost by default, behind any HTTPS proxy |
| AI judge | Optional. Two roles, quick checks and rubric grading, behind one provider interface for Anthropic, DeepSeek and Ollama |
| Capture | Installable PWA that registers as an Android share target, a `ww` command-line tool, and an HTTP endpoint for hooks |

## The goals

The app trains four things that fail people in real communication: finding a word they know, owning words they have read, recalling where a conversation or an AI session stands, and saying things point-first.

- **Word retrieval comes first.** Tip-of-the-tongue states are access failures, and self-resolving them is what stops them recurring. So the drills make you produce words, never reveal early, and climb a hint ladder of sounds before showing the answer.
- **Every score must be comparable over time.** Objective metrics are computed in code. The AI judge only grades what needs judgment, against versioned rubrics, and stores enough to audit and re-score. A fixed benchmark every four weeks measures real progress apart from the adaptive difficulty.
- **The app adapts.** Each skill has a rating, items have difficulty ratings, and selection aims at 70 to 80 percent success. A weakness map says where you struggle, and the daily session says why each drill was chosen.
- **Resuming parallel Claude Code sessions is a first-class use.** You write a one-minute note when leaving a session, recall before seeing it when returning, and both the note and the recall are scored.
- **Both languages throughout.** Every item carries a language, sessions can be English, Portuguese or mixed, and every chart splits by language. Portuguese means European Portuguese.

## The science behind the design

These principles shaped the drills. They come from research on other populations and tasks, so Whetstone uses them as design guidance and makes no clinical claims.

- **Tip-of-the-tongue states are access failures.** Word production moves from concept to lemma to sound form, and these states occur when the lemma is reached but the sound form is not. Training therefore emphasises producing words.
- **Self-resolving matters.** These states tend to recur on the same words, and error learning is the proposed cause (Warriner and Humphreys, 2008; D'Angelo and Humphreys, 2015). States the person resolves alone recur much less than ones where the answer was shown. So answers are never revealed immediately, a short effort window is enforced, a sound-hint ladder comes before a reveal, and a reveal is followed by producing the word.
- **Sound and meaning cues help.** First sound, syllable count, rhymes and similar words are the basis of Phonological Components Analysis, and Semantic Feature Analysis is its meaning-based counterpart. Both come from aphasia therapy. Here they are structured drills, not validated treatments.
- **Productive retrieval beats receptive study.** Retrieval practice beats re-studying (Roediger and Karpicke, 2006), and going from meaning to word builds more usable vocabulary than going from word to meaning. Cards default to the productive direction.
- **Spacing and difficulty.** Card-like items use FSRS, and selection keeps success around 70 to 80 percent.
- **Resuming a task.** A ready-to-resume plan written before switching reduces attention residue (Leroy and Glomb, 2018). Resumption involves recalling what you were doing and what you were about to do, and cues tied to the goal help (Altmann and Trafton, 2002; Trafton et al., 2003). So the app captures a structured note at suspension, asks you to recall before showing it, scores the recall against the note, and scores whether the note holds a concrete next action.
- **State matters, but the evidence is mixed.** Evidence on sleep and verbal fluency is inconsistent, and aerobic fitness correlates with fewer tip-of-the-tongue states in older adults (Segaert et al., 2018). The app stores a daily check-in so these effects can be measured for one person. Correlations are planned, and should appear only with enough data and honest caveats.
- **Practise the target skill.** Generic brain training transfers poorly, so drills stay as close as possible to real communication.

## Architecture

```mermaid
flowchart LR
  subgraph Devices["Your devices"]
    PWA["PWA: drills, capture, dashboard"]
    CLI["ww CLI in the terminal"]
  end
  subgraph Host["Your server"]
    PROXY["HTTPS reverse proxy"]
    subgraph App["whetstone container (SvelteKit, Node 24)"]
      UI["Pages and form actions"]
      API["/api: capture, notes, hooks"]
      CORE["Core: scoring, rating, FSRS, session generator"]
      JUDGE["Judge runner: rubric + provider + schema check"]
      DB[("SQLite on a volume")]
    end
    CC["Claude Code transcripts (optional, read-only)"]
    J["Journal folder (optional)"]
    BR["Learn bridge (optional)"]
    T3["T3 Code: the tutor's threads"]
    L["Learning folder (optional, read-only)"]
  end
  LLM["Model provider (optional)"]
  PWA --> PROXY --> UI
  CLI --> PROXY --> API
  UI --> CORE --> DB
  API --> CORE
  CORE -.-> JUDGE -.-> LLM
  CORE -.-> CC
  CORE -.-> J
  CORE -.->|socket| BR --> T3 --> L
  CORE -.-> L
```

- **SvelteKit.** It ships little JavaScript, its form actions keep most screens working without client state, and it has a built-in service worker for the PWA. Timers and the hint ladder still need client code, which Svelte handles well.
- **SQLite, one file.** One user and low write volume. Restore is stopping the container and copying a file back.
- **Word frequency is computed offline.** A small Python script uses `wordfreq` to build the lexicon at setup or image build time. The app never needs Python at runtime.
- **Auth.** A passphrase hashed in the environment, and a session cookie. Optionally, the Tailscale login header that Tailscale Serve sets. It is trusted only for one configured account, only on requests the browser marks as same-origin or user-initiated, and only when Serve is the only way to reach the app (see Signing in through Tailscale instead in the README). The CLI and hooks use a separate bearer token.
- **Every LLM call is visible.** Settings lists each feature that calls a model and its on/off switch. A usage table logs tokens and cost per day.

## Data model

Most tables have an `id` and a creation time. JSON columns hold what varies by exercise. Language is `en` or `pt-PT` everywhere.

| Table | Holds | Key columns |
|---|---|---|
| `auth_session` | Login sessions | session id, expiry |
| `user_settings` | One row of preferences | default language, session length, effort window seconds, review cap, LLM toggles per feature, keep audio |
| `daily_checkin` | F1 | date (unique), sleep hours, sleep quality, energy, stress, exercise yesterday, main language |
| `rubric` | Versioned rubric files, loaded at start | rubric id, version, file hash, body; a changed file with an unchanged version refuses to load |
| `item` | Anything shown as a prompt | exercise, language, target, prompt JSON, part of speech, Zipf band, concreteness, difficulty rating and deviation, source (seed, tot_log, inbox, generated), parallel set (for benchmarks), validated flag |
| `attempt` | One try at one exercise | exercise, item ids, session id, benchmark run id, raw input, transcript, timings JSON, hints used, state (correct, tot, dont_know, near_miss), objective metrics JSON, normalised scores per skill JSON |
| `judge_eval` | One judge call for an attempt | attempt, rubric id and version, model id, temperature, prompt hash, raw response, parsed scores, tokens, cost, retries |
| `score_override` | The user's score disputes | attempt, criterion, old and new score, reason |
| `skill_rating` | Current rating per skill and language | dimension, language, rating, deviation, volatility |
| `skill_rating_history` | One row per update | dimension, language, attempt, before, after |
| `card` | FSRS state per item | item, direction (productive or receptive), FSRS fields, sticky flag, tags (`tot_item`) |
| `review_log` | FSRS log | card, grade computed, grade overridden, elapsed, latency, hints |
| `vocab_entry` | B1 inbox and stages, and the practised words from the owner's own writing | word, language, source sentence, enrichment JSON, stage (inbox, learning, active), productive uses, distinct days used |
| `tot_log` | A7 captures | meaning reached for, interlopers, resolution (self, looked_up, open), resolved word, context, language, captured_at |
| `thread` and `thread_keypoint` | C1 to C3 | label or initials, topic, language, recap, editable vague cue, draft/active/archived status, version, FSRS state and next recall due; ordered keypoints with kind (fact, decision, open) |
| `thread_practice` | C2 and C3 reference at the start of a drill | attempt, thread version, original capture time and immutable point snapshot; sent to the browser only after submission |
| `work_session` | D1 to D3 | source (manual, claude_code), project path, Claude session id, title, last activity |
| `resume_note` | D1 | session, stopped at, next action, open risks, waiting on, quality eval |
| `resume_attempt` | D2 | session, note (or transcript summary) used as truth, retrospective and prospective answers, recall scores, time to "back in flow" |
| `daily_session` | Generated plan | date, length, planned drills with the reason for each, completion |
| `benchmark_run` | The battery | date, parallel set used, per-section results |
| `llm_usage` | Cost accounting | date, feature, provider, model, tokens in and out, cost |
| `chat_message` | The chat | role (user, assistant, note), text, state (pending, done, failed), the page it was said on, the feedback it filed, the files of notes it changed |
| `feedback` | What the chat filed for work on the app | route (code; coach on rows from before the coach kept notes), title, text, the page and attempts it is about, status (open, started, done, dropped), what was done |
| `learn_topic` | A topic in Learn | folder name (key), title, the T3 Code thread its next message goes to |
| `learn_message` | The app's copy of a topic's conversation, in order of id | the browser's key (unique), folder, role, text, state (sending, sent, done, stopped, failed, uncertain), whether it opens a thread, thread and run id, the run it came after, whether it may have arrived, what went wrong |

## Scoring, judging and adapting

- **Objective scoring lives in pure functions**, one module per exercise, each with unit tests. For A1: unaided correct scores 100, each hint costs 15, a reveal scores 0; latency, TOT and "don't know" are recorded separately and never folded into the score.
- **The judge runner** fills the rubric, calls the model at low temperature, validates the JSON with Zod, and retries up to twice. It stores everything in `judge_eval`, so an attempt can be re-scored later and drift checked on a fixed anchor set.
- **Items are validated by a solver that never sees the answer.** A generated A1 definition is kept only when a separate call, given only the definition, names the target and no equally good alternative. The same pattern is the A5 guesser.
- **Ratings use Glicko-2 per skill and language.** Items carry a rating too, and both update after each attempt. To aim at 75 percent success, selection picks items rated about 190 points below the user's current rating.
- **FSRS grades come from the attempt**, and are shown with an override. Proposed mapping: unaided and under 5 s is Easy; unaided is Good; one or two hints or over 15 s is Hard; a reveal, a wrong answer or three or more hints is Again.
- **A word graduates to active** after three correct productive uses on three separate days. The number is a setting.

## Rubric format

One YAML file per exercise and version under `rubrics/`, named `<id>.v<version>.yaml`. It holds the judge instructions, the input template, the objective metrics computed in code, anchored 1-to-5 criteria with weights, few-shot anchor examples, the JSON output schema and the normalisation formula. The full example for A4 is [`../rubrics/a4-synonym-ladder.v1.yaml`](../rubrics/a4-synonym-ladder.v1.yaml).

## Folder structure

```text
whetstone/
  AGENTS.md, CLAUDE.md         instructions for agents working in the repository
  README.md, LICENSE, NOTICE.md
  docs/                        this design, scoring and selection, the usage guide
  rubrics/                     <id>.v<n>.yaml, one per exercise and version
  content/prompts/             fluency prompt pools, both languages
  src/
    routes/                    home, today, train (/drills), drills (/x/[exercise]), capture, tot, words,
                               learn, sessions, history, dashboard, benchmark, checkin, settings, login, api
    lib/components/            drill header, score bar, hint ladder parts, feedback card, charts, sparkline
    lib/content/               guidance texts and exercise metadata (names, skills, icons)
    lib/core/                  pure, tested logic: text matching, scoring, FSRS mapping, Glicko-2,
                               fluency clusters, item rotation
    lib/server/db/             Drizzle schema and migrations
    lib/server/exercises/      one module per drill: selection, objective scoring, finishing an attempt
    lib/server/judge/          rubric loader, judge and quick-check runner
    lib/server/llm/            provider adapters: DeepSeek, Anthropic, Ollama
    lib/server/claude-code/    transcript reader (read-only)
    lib/server/journal/        journal storage and coach
    lib/server/learn/          Learn: the conversation, the bridge's client, the tutor's files (read-only)
    lib/server/coach/          the coach: its sessions, its folder and notes on disk, its lookups, the nightly review
    lib/server/chat/           the chat: one coach session per message, context, filing
    lib/server/                services, planner, benchmark, analytics, history, feedback, settings, auth
    service-worker.ts
  cli/ww.mjs                   ww note, ww resume, ww tot, ww word, ww sessions, ww feedback, ww learn
  cli/learn/                   the learn bridge, which runs on the host, with example settings and unit
  seed/                        items, prompts, the generator scripts and the loader
  tests/                       scoring, rating, grade mapping, rotation, rubric files
  Dockerfile, docker-compose.yml, docker-compose.override.example.yml
```

## Navigation and appearance

The desktop sidebar groups practice, saved material and review. On narrow screens the bottom bar keeps Home, Train, Words and Coach visible, and Learn after Train where it is set up. More opens the remaining destinations in a modal sheet. Login has no application navigation.

The browser chooses a light or dark palette through CSS `color-scheme`. A script before the first stylesheet applies a saved Light or Dark preference from `ws-theme` in local storage. System leaves the choice to the browser. The colour pairs also drive the charts. A line break in a trend indicates missing data, and the table gives the underlying values.

## Game identity and catalogue

Implemented 2026-10-04, with Translate it added 2026-10-09. Train separates the standalone games from tools and practice that use saved content. A completed or scored activity is not necessarily a game.

| Game | Pitch | Colour | Illustration |
|---|---|---|---|
| Definition → word | Read the meaning. Find the missing word. | Copper | A cut facet on a stone |
| Word Rush | One category or letter. How many words in 60 seconds? | Steel blue | Three strokes across a dial |
| Synonym ladder | Find five ways to say it. Pick the most precise. | Violet | Stacked facets |
| Translate it | The English word came. Find the Portuguese one, fast. | Teal | Two opposing facets |

Each game uses its name, pitch and colour on the Train card and drill header. The card and wider drill headers also show the SVG illustration. The card shows the trained skill and English and European Portuguese entry links; Translate it labels its two links by direction, English → Português first. Definition → word also links to a setup screen to read the definition in one language and answer in one or both. Metadata in `src/lib/content/exercises.ts` distinguishes games from other activities; Train selects only entries marked as games. Colour supports recognition alongside text and illustration.

### Tools and practice

Train groups the other activities by the material or purpose they serve:

| Group | Contents | Relationship |
|---|---|---|
| Your vocabulary | Word inbox, tip-of-the-tongue log, Review, Use it | Captured or difficult words feed later practice. The separate Use it activity draws from confirmed inbox words. |
| Your conversations | Conversation recap, Delayed recall, Re-entry drill | Save and confirm a recap before practising recall or writing a re-entry opener. |
| Your work sessions | Resume note, Sessions and resume drill | Record where work stopped and what comes next, then recall that context when returning. |
| Assessments and progress | Benchmark, Check-in, History, Progress | Measure progress, record daily state and inspect past attempts. Benchmark is an assessment. |

Today's session stays prominent above the catalogue and on Home. It combines games and follow-up practice. Settings follows the grouped tools with a description of AI switches, preferences and exports. Score disputes remain attached to attempts in History.

The [usage guide](usage.md#games-and-follow-up-practice) explains the sources of review cards and the distinction between the sentence step within Definition → word and the separate Use it activity.

## Proposed additions and tool adoption

Initial evidence screening, 2026-10-04. Game additions remain recommendations. The daily tool focus below was implemented on 2026-10-05. Every added game should have the same evidence justification as the existing exercises, and training should stay close to real communication.

### Evidence required for an addition

For each candidate, document the everyday difficulty it addresses, the practice mechanism, the relevant study population and outcomes, and what is still an inference. Distinguish evidence for a mechanism from validation of Whetstone's implementation. Define a check on new material and a useful everyday outcome; a higher score on repeated training prompts alone is insufficient. This standard should also apply when reviewing existing exercises.

| Candidate | Fit with the goals | Evidence from this screening | Recommendation |
|---|---|---|---|
| Circumlocution / Taboo, A5 | Practise explaining a concept when its name will not come to mind. A guesser sees only the description. | [Dörnyei, 1995](https://onlinelibrary.wiley.com/doi/abs/10.2307/3587805) reports that focused communication-strategy instruction can improve some strategies. The study concerns second-language learners, not validation of an AI Taboo game for a proficient bilingual. | First candidate for a fuller evidence review. Include instruction, examples and feedback; a guessing score alone is not the studied intervention. |
| Precision rewrite, A6 | Practise making incident updates and stakeholder messages specific while preserving meaning. | Direct match to the intended task is a design rationale. This screening did not establish intervention evidence for the proposed game. | Second candidate to investigate, not yet justified as an evidence-backed addition. |

The vocabulary evidence also illustrates the boundary. [Yanagisawa, 2016](https://www.jstage.jst.go.jp/article/katejournal/30/0/30_11/_article/-char/en) found a productive-retrieval advantage on a productive vocabulary test with 18 undergraduates learning 24 pseudowords. That supports matching practice to the desired form of recall; it does not demonstrate broad improvement in everyday communication from this app.

For A5, use unseen concepts and a listener or blind guesser that receives no target information. Check whether the description communicates the intended meaning within the time allowed. Treat model guesses as an imperfect measure and include a human check before claiming transfer. Add one candidate at a time if its review supports a trial.

### Daily tool focus

Resume note and the tip-of-the-tongue log are the first tools to use regularly. Home puts both at the top of Quick capture. Before a work break, choose the intended work session and save where work stopped and the next concrete action. On return, open that session's Notes. When a word will not come, capture its intended meaning even if the word is still unknown. These prompts stay visible after use and across days. New word, Recap and Missing in Portuguese follow them. Check-in sits with the session plan.

[Leroy and Glomb, 2018](https://experts.umn.edu/en/publications/tasks-interrupted-how-anticipating-time-pressure-on-resumption-of/) report four studies supporting a brief ready-to-resume plan to reduce attention residue and protect performance on interrupting work when return time pressure is anticipated. That is evidence for planning at suspension. It is not direct evidence for Whetstone's AI grading or recall-before-reveal step.

Use a cue where the work happens: pin the chosen session's Note page in the work browser with a label such as "Before lunch: leave my next step". A single reminder at a chosen break time is an alternative cue. [Chen et al., 2015](https://www.sciencedirect.com/science/article/abs/pii/S0165178115000360) synthesised 36 comparisons and found that explicit situation-action plans help prospective memory. Applying that finding to this particular app remains a design inference.

The Home prompts use the labels "Before a work break" and "When a word won't come". The resume-note action opens Sessions for an explicit choice of task; the missing-word action opens its capture form directly. A card visible only inside Whetstone cannot by itself remind someone working elsewhere, so a bookmark to the chosen session's note page or the missing-word capture page is a useful companion. No notification schedule is part of this change.

The current shortcut opens the most recently active eligible Claude Code work session. The Home prompt instead opens the session chooser, especially useful when working outside Claude Code. No cross-application session detection or scheduled reminder has been added.

Source scope: the app's entry routes were checked. Published abstracts and university records were reviewed for the studies above. This is an initial screening, not a systematic review or approval to implement another game.

## Translate it (A8): the evidence

Added 2026-10-09. It follows the [evidence standard](#evidence-required-for-an-addition) above.

**The everyday difficulty.** A bilingual speaker who uses a second language for much of daily life may find that, when speaking their first language, the second-language word comes to mind and the first-language one does not. This exercise practises that retrieval from English to European Portuguese. Slower word finding is the most commonly reported sign of first-language attrition in adults immersed in a second language ([Schmid and Köpke, 2008](https://languageattrition.org/wp-content/uploads/2019/02/schmid-kopke-2008.pdf)). [Linck, Kroll and Sunderman, 2009](https://www.psychologicalscience.org/journals/psychological-science/j.1467-9280.2009.02407.x/) found reduced native-language access during immersion. Whether the cause is active suppression of the first language is contested ([Levy et al., 2007](https://www.psychologicalscience.org/journals/psychological-science/j.1467-9280.2007.01844.x/); [Runnqvist and Costa, 2011](https://www.cambridge.org/core/journals/bilingualism-language-and-cognition/article/is-retrievalinduced-forgetting-behind-the-bilingual-disadvantage-in-word-production/AF49D584613AABB37182983805751E15)).

| Design choice | Evidence | Population and limits |
|---|---|---|
| English cue, Portuguese answer, produced not recognised | Practice in the direction of the needed skill: productive learning builds productive knowledge ([Webb, 2009](https://ir.wgtn.ac.nz/handle/123456789/23701)); recall tests beat recognition ([Rowland, 2014](https://courseware.epfl.ch/assets/courseware/v1/fdde2f0aa590bf3b1324077a6bf1540c/asset-v1%3AEPFL%2BDEMO%2B2020%2Btype%40asset%2Bblock/Rowland2014-meta-analysis.pdf), 61 studies, g ≈ 0.50) | Second-language learners and lab word lists, not attriters |
| Retrieve before any help; effort window | Testing beats restudy ([Karpicke and Roediger, 2008](https://pubmed.ncbi.nlm.nih.gov/18276894/)); failed attempts followed by the answer beat reading it ([Kornell, Hays and Bjork, 2009](https://pubmed.ncbi.nlm.nih.gov/19586265/)) | The second finding is from general-knowledge material |
| Several retrievals per round, misses back in spaced Review | The number of retrievals mattered more than depth of processing ([Folse, 2006](https://stars.library.ucf.edu/facultybib2000/6135)); spacing helps second-language learning (Kim and Webb, 2022, meta-analysis) | Classroom learners |
| Phrases, collocations and idioms beside single words | Learners taught formulaic sequences were rated more proficient in speech (Boers et al., 2006, *Language Teaching Research* 10(3)) | One study; replication pending |
| Say it aloud, then type | Words produced aloud are remembered better than words read silently ([MacLeod et al., 2010](https://uwaterloo.ca/memory-attention-cognition-lab/sites/default/files/uploads/files/jep10.pdf)) | Mixed-list designs only; no study compares saying with typing. The app cannot check speech until voice input exists |
| Your own misses, captured and tried at once | Dormant words relearn much faster than new ones ([Hansen, Umeda and McKinney, 2002](https://www.benjamins.com/catalog/sibil.43.09han), 304 returned missionaries) | Second-language data; it supports reactivation, not a specific method |
| Time shown, not scored | Speed gains from word-level training are hard to separate from knowledge gains ([Hulstijn, van Gelderen and Schoonen, 2009](https://www.cambridge.org/core/journals/applied-psycholinguistics/article/automatization-in-second-language-acquisition-what-does-the-coefficient-of-variation-tell-us/554D00B8D979BD1CFF17774087D14326)) | Speaking under shrinking time limits is better supported ([Thai and Boers, 2016](https://metatoc.com/papers/74068-repeating-a-monologue-under-increasing-time-pressure-effects-on-fluency-complexity-and-accuracy)) and needs voice input |

**What remains inference.** No study found trains English intrusions or false friends down in attriters, so the game makes no claim that it does; false friends are included because they are the wrong answer that comes first. Translation direction for attriters was not studied directly. A higher score on the seed items is not the outcome that matters.

**Checks on new material and in life.** Items saved as missing in Portuguese are new material by definition, and their first-try success, hints and time are recorded. The everyday outcome is fewer captured misses per week of Portuguese speaking, together with the user's own sense of how Portuguese conversations go. A spoken 4/3/2-style round under shrinking time is the next candidate once voice input exists.

## The coach

An optional feature, enabled with `WS_OWN_WORDS_DIR` beside the journal. Once a day it judges how the owner is communicating and chooses the next session.

- **Two halves, with a file between them.** The collector in `cli/coach/` runs on the owner's machines, reads the sources and writes one private JSON file per day and machine. The app mounts that folder read-only. The nightly session is handed those files, and they can be read to check what the collector kept. They are no longer the limit of what can be sent: a session can also open the journal folder itself, so that limit is the files plus whatever is mounted under `WS_JOURNAL_DIR`. The files are deleted after 14 days.
- **Own words only, by evidence.** A source counts when something other than a default label shows who wrote it: the file's place in the journal, a transcript heading, the sync markers, T3 Code's own record of who created a message and through which client, or a logged prompt's recorded sender. `cli/coach/extract.mjs` holds the rules, and leaves out what is doubtful.
- **The coach is an agent with a folder of its own.** The nightly review and every answer in [the chat](#the-chat) are sessions of one agent, run by `session()` in `src/lib/server/coach/agent.ts` with the Claude Agent SDK, which starts Claude Code inside the app's container. A session starts in the coach's folder, `Whetstone/Coach/` in the journal folder (`coach/` beside the database without one), and is given the `AGENTS.md` kept there: the app reads the file for each session and puts it after its own brief. Claude Code loads nothing by itself, from that folder or from one above it: no settings and no `CLAUDE.md`. The folder is synced from other machines, and settings found there could run a command or lift a rule. The app writes `AGENTS.md` once; from then on the file is the owner's, and it says what the folder holds and how the notes are kept. A session has five file tools (Read, Grep, Glob, Edit, Write) and the tools the app hands it, and nothing else: no shell, no network tool. It needs Anthropic as the provider, and runs on the coach model (`WS_MODEL_COACH`).
- **The app decides on each tool call before it happens.** `session()` registers a hook that Claude Code calls ahead of every tool call. The hook asks `refuse()`, and a refused call does not run. Reading is settled in `src/lib/core/agent.ts`. Open to a session are the coach's folder, the journal folder, the collected texts, and from the app `README.md`, `docs/`, `rubrics/`, `src/` and `cli/`. Closed are `seed/` (the answers of drills still to come), the data folder, and any folder with a name that begins with a dot. Links are resolved before the path is judged. Claude Code trims the path of a search and expands `~` only after the hook has run, so a search path that this would alter is refused, and the search then runs on the resolved path the hook hands back. A review file holds the criteria of prompt exercises and the source of every exercise, both withheld until it is answered. So a session cannot open one, and cannot search the contents of a folder that holds one. It gets a review from the `look` tool, with that part left out. Writing is settled by `refuseNote()` in `src/lib/core/notes.ts`: files of notes, nothing more. The process of a session receives the provider key and none of the app's other secrets. Its settings folder is temporary and removed at the end, and Claude Code saves no history of it.
- **The review lives in the journal folder.** `Whetstone/Coach/<date>.md` holds the review and, in a comment at its end, the chosen steps. The nightly session is handed the day as one JSON object and submits the review through the `submit_review` tool; the same code as before checks it, builds the steps and writes the file, and answers with what was taken or why it was refused. Nothing of the review is kept in the database. `daily_session` keeps the chosen exercises, counts and item ids; the coach's sentence about a step, and the exercises it wrote, are read from the file each time. What is done on those exercises is appended to `Whetstone/Coach/<date> exercises.md`, and the database keeps a hash of the task and the score. Each graded exercise is a section of that file headed by its title and score, with a comment naming the attempt under the heading, and History shows an attempt's section again (`workSection()` in `src/lib/core/coach.ts`). A section written before these comments is found by its place in the order the attempts were graded, and only when its heading carries the same score.
- **Each text is judged by what it is for.** Posts and journal entries are held to grammar and to how memetic and marketable they are. Speech is judged only on whether the point comes through. Prompts are judged only on whether the assistant understood them, and the evidence is the owner's own next messages: the collector labels each message with its conversation (a hash), the model names a prompt that had to be corrected or restated, and code accepts it only when both lines are there, in that order, in one conversation. Replies are never read, so a misreading the owner let pass is not seen. A prompt's language cannot become a focus or an exercise. A prompt exercise is tried rather than marked: an assistant that sees only the answer says what it understood, and the grade compares that with the task. Its material is a situation in fragments (notes, a thread, a log) and never the request, because the material stands for what the owner has in their head and a request written out can be sent back as it is. The things the assistant must get right reach the browser only with the grade; before that the page says how many there are. `isCopy()` in `src/lib/core/coach.ts` refuses, before any model call, an answer that hands the task back as it stands; reusing part of the material's wording is allowed, since a good prompt gives the facts as they are. Code drops a prompt task that has no material or no criteria, or whose instruction repeats five words in a row of a criterion.
- **A day is compared with other days.** A review carries the day it read. The focus of earlier days is sent from reviews of other days written under the same rules, so reviewing a day twice never counts as a fault that recurred.
- **It keeps notes, and they are its only memory.** A folder of Markdown files holds what a teacher would keep about one student: `Student`, `Goals`, `Preferences`, `Progress`, `Struggles` and `Teaching`, each a list of dated one-line notes, plus `Log/<date>.md`, one file a day. The folder is `Notes/` in the coach's folder, and nothing of it is in the database. Every session is handed all the files and the last five days of the log in its prompt, and writes to them itself with its file tools, as `AGENTS.md` tells it to. The owner can read and edit the files, and the Notes page shows them with `AGENTS.md`.
- **The session writes its notes, code decides which writes go through.** `refuseNote()` in `src/lib/core/notes.ts` allows a write only to a file named from a fixed pattern, directly in `Notes/`, or to the log of the session's own day, and that log only at its end. A file holds 6,000 characters and a day's log 3,000; the session is told when one is nearly full so that it merges before adding. An edit goes through only when the app can work out its result. The notes are opened in a note app, so a line with a tag, an embed, a link, a bracket, code or an address is refused. They are also shown and quoted, so `givesAway()` refuses a line that names a word with a review card, in today's plan or in an open drill (the word or a plain inflection of it; A4 is left out, and so are the review cards of paused drills), and one that repeats four words in a row of what a prompt exercise written that night will be judged on. The check runs when the note is written: a word noted today can get a card later, and a paraphrase passes. The nightly session cannot write `Preferences` or `Goals`, nor start a file: those two are for what the owner said in the chat, so at night a wish that appears in the day's text never becomes an instruction. In the chat no code can tell the owner's wish from one the session read in a file it opened: the brief tells it to write there only what the owner said, and the files are the owner's to correct. The lines under `Preferences` steer what the session holds and what the review watches. They change nothing in how a text is judged or in what the review may name. At night the notes can be written only after the review file, so a night that fails leaves them as they were. When a journal folder is set but missing, nothing is written anywhere.
- **Wide freedom in what to train.** The coach sets the order and the size of every step, reviews included. It can write its own exercises (E1: any task done by reading and typing, with the criteria it is judged on, and optionally its source: the line of the owner's it was built on, a better version and one sentence on how the exercise relates to it. Code keeps a source only when the line is in the day's writing or speech, or, for a prompt exercise, is a prompt proven misread. The page shows it with the grade, the exercises file keeps it, and the grader is never told it), and choose which cards of each word game come up (A1, A4, A2 and A8): cards from the game's set, offered as a sample of unseen ones, cards of its own, or both. A card it writes is kept in the item table and joins that game's set. It can also hold back review cards that are of little use now. The fixed catalogue could only prescribe word drills, and what costs a writer most is often not a word.
- **Your own words lead.** Added 2026-12-22. The review's findings about words and small grammar (`words`) are cards, not advice. Each names a line of the owner's, the same line said better with a gap, and a meaning and an example on neutral subjects. `safeFinding()` in `src/lib/core/own.ts` keeps one only when the line is in that day's own text: a grammatical one only in writing, as speech is transcribed by machine and a prompt is judged on whether it was understood; a word also in speech or a prompt. Prompts weigh less: at most two findings a night come from them (`MAX_FROM_PROMPTS`), behind the rest. It leaves the line out when it would show the answer. The item table keeps the word, its meaning and the neutral example. The line is the owner's text, so it stays in `Whetstone/Coach/.lines.json` in the journal folder, where a session cannot open it. `ownFirst()` puts these cards at the head of the session, up to half of it, and the exercises the coach writes at its end. A practised word joins `vocab_entry`, so Use it can ask for it and the owner's later writing can graduate it; one the owner captured keeps the entry it has. `keepFindings()` in `src/lib/server/coach/own.ts` writes no second card for a word already in review: that card takes the new line and comes due. The lines are written before the cards, and what changes in the deck (words counted as used, cards brought back) only after the review file, so a review that fails to be written can be submitted again. When the review itself names an answer of such a card, the submission is sent back once; after that a card whose word is named is left out, and an accepted alternative that is named is taken off its card. The reason for all this: before, the same findings were printed in the review as words to try, no drill ever asked for them, and Review was filled with stock words already known.
- **The coach plans the whole session.** When a review for the day exists, its steps, behind the owner's own words, are the session, as far as the length set in Settings goes; the rule-based steps are added only when there is no review, or when the coach planned nothing beside the owner's own words, and due reviews come first only when the coach did not place them. A paused exercise is never served by the rules, and runs only on cards the coach wrote for it, set in that day's plan (`onlyCards()` in `src/lib/core/coach.ts`): while A8 is paused, its own seed cards wait, and `start()` in `src/lib/server/exercises/a8.ts` opens only a card that `plannedItem()` hands it.
- **Every day keeps its plan.** Added 2026-12-23. `planFor()` in `src/lib/server/planner.ts` gives the plan of any day gone by, built from that day's review when it was never opened, and Home shows it with `?day=`. An attempt belongs to the day of its `daily_session`, so what is done late counts for the plan it was done for, and a coach's exercise is written into that day's exercises file; its time stays the real one, and the streak, the scores over time and the nightly review go by that. The review therefore also reads the answers given that day to an earlier day's exercises (`workOn()`). `stepsNow()` lowers a step to what can still be served, and closes a review step that was begun on an earlier day, because the cards due now were not part of it. `calendar()` marks a day by its latest plan and builds none, and the links to its days are not preloaded, since opening a day is what makes its plan. The coach's chat still sets only today's.
- **The model proposes, code decides.** `src/lib/core/coach.ts` accepts only known exercises (a paused one only with its own cards), offered items and plain text of bounded length, and a quote is printed only when it is in the text that was sent. An item the coach writes is kept in the item table, so it is refused when it repeats five words in a row from what was sent, when it contains its own answer, or when the review or an exercise names it. A held card keeps its schedule; words the owner captured, and those from their own writing, are never offered for holding, and one the owner brings back is never held again. The chosen words never reach the browser. A missing, broken or unreachable review leaves the rule-based session in place.

## The chat

A chat with the coach on every page. It is the same coach as the nightly one: each message is answered by a session of the same agent, started in the same folder, with the same notes, its own review for the day and the exercises it wrote, and what the owner tells it reaches the next review through the notes. The owner asks about their training, their writing and the app, says what they want, and leaves feedback. It needs Anthropic as the provider to answer, and keeps what is said without one.

- **A message is saved before any model is called.** `say()` in `src/lib/server/chat/index.ts` writes the message and an empty answer, returns, and runs the turn afterwards, one at a time. The browser polls for the answer, so a drill never waits for it. When no answer comes (the model is off, down, or the app restarted), the message is filed as unsorted feedback.
- **The session asks, code fetches.** What the app's records hold is reached through the `look` tool, from a closed list: attempts, one attempt, progress, today's plan, the review written for a date, the answers given on that date's exercises, captured words, filed feedback and settings (`src/lib/server/coach/look.ts`). Files it opens itself, under [the check every session call goes through](#the-coach): its notes, the journal, the collected texts, and the app's `docs/`, `rubrics/`, `src/` and `cli/`, which the image carries for this. A session ends after at most 40 turns, five minutes or two dollars.
- **An open drill keeps its answer.** `promptFor()` and `targetFor()` in `src/lib/core/chat.ts` remove the target, accepted forms, hints, example and notes from an attempt that is not finished. The History page uses the same two functions. The chat sees what the page shows and what was typed so far. For a day after a drill was opened, the chat is also not shown earlier attempts on the same word or conversation, or that word among the captured ones.
- **Asking changes the plan only when the owner asks for it.** The chat reads today's plan as saved and never builds one by itself, because a plan built before the coach's review would keep the rule-based session. When the owner's own message asks for today's training to change (`asksForPlan()` in `src/lib/core/chat.ts`, which the session's word alone never satisfies), the session can call `set_today` with the whole plan for the rest of the day, choosing cards from a sample `game_cards` gives it or writing its own. `setToday()` in `src/lib/server/coach/index.ts` checks it as the night's plan is checked, against what the session was sent, writes the steps into today's review file (or a file of their own when there is no review) and builds the plan again. A prompt task needs a proven misreading, which only the night has, so the chat sets none. A session that opened the journal or the collected texts writes no card, because a card is kept in the database and cannot be checked against what it read there. An answer that names a word the new plan will ask for is replaced by a plain line.
- **What it is told goes to one of two places.** What a teacher would want to remember about the owner (a wish about the training, an aim, how something went) is written into [the coach's notes](#the-coach) by the same session, and the nightly run reads it there. What needs a change to the app is filed in the `feedback` table and waits for a session that can change the code. Rows on the route `coach` are standing notes from before the coach kept notes; the first read of the notes moves each one under `Preferences` and closes it.
- **It sees a coach exercise as the owner does.** `tasksSeen()` gives the day's exercises with a prompt task's criteria and any exercise's source withheld until it is answered, and the review without its block of steps, which is what the Today page shows.
- **The session proposes, code decides.** `safeFiled()` accepts feedback only with a title and a text of bounded length and ties it only to attempts the session was shown; an item is withdrawn only while it is open; and a write to the notes goes through `refuseNote()`. A refusal is told to the session, which can say so in its answer. The session cannot change a score or an existing item, and changes the plan only as above.
- **A coding session reads the queue through the API.** `ww feedback` lists what waits, and `ww feedback done` closes an item with what was done, which the chat then shows. With `WS_FEEDBACK_WEBHOOK` set, the owner can start a session from the chat. The session's word alone starts nothing: `asksToStart()` must also find the request in the owner's own message. And a session that has opened the journal or the collected texts starts nothing for the rest of that message, because those hold other people's words too; the button on the item still works. The call to that address carries item ids and nothing else, except a model when the owner's message named one. The coach passes it as provider/id, and it is sent only when it is in the list a coding session last reported with `ww models set` (kept in the settings row, from T3 Code's `orchestrator_capabilities` answer, disabled providers left out) and `namesModel()` finds it in the owner's own message: its id, or the words of its name after the family, versions aside. Without one the hook's own default applies. The session fetches the text itself with the API token.
- **What is kept.** Messages and feedback stay in the database, like notes and recaps, and are part of the exports. A session that reaches its end leaves one row in `llm_usage`, with the tokens and the cost Claude Code reports, and nothing in `judge_eval`. One cut off by its time limit or by an error leaves no row, though the provider charged for it. Its history is not saved anywhere. A message records which files of notes it changed and never their text. The session can open the journal, the reviews, the exercises and the notes, so an answer or a filed item can quote them, and both are kept: these are the ways text from the journal can reach the database.

## The journal

An optional feature, enabled with `WS_JOURNAL_DIR`. You write your journal in Whetstone and can ask for reviews and wording help there.

- **The folder is the only store.** `WS_JOURNAL_DIR` holds `Journal/`, optionally read-only voice journals (flat in `Journal/Voice Journals/`, or in `Journal/Voice Journal/<yyyy>/<yy.mm>/`), and `Whetstone/`. Written entries are Markdown files at `Journal/<yyyy>/<yy.mm>/<yyyy-mm-dd>.md`, and Whetstone edits them in place; a file is editable only when its name starts with a date that matches its folders. Reports go to `Whetstone/Reports/<yyyy-mm-dd hhmm>.md` with the picked entries and the request in the file, and wording requests to `Whetstone/Wording/<yyyy-mm>.md`. Nothing else in the folder is read or written; `src/lib/server/journal/store.ts` is the only code that touches it.
- **No journal text in the database.** The journal model features call `check()` with `keepRaw: false`, so `judge_eval` keeps only the purpose, model and token counts. Usage still counts in `llm_usage`.
- **Writing after midnight counts as the night before**, until 05:00. A new entry's file is created on its first save, never empty.
- **A change made elsewhere is never overwritten.** Each save sends the hash of the version the editor started from; if another app changed the file since, the save is refused and you choose between the two versions.
- **Reports run only on request**, on the entries you name in a sentence or pick by hand, with what you want looked at, which the model answers first. A sentence is turned into date ranges by a quick model call that sees only the request, today's date and the journal's first and last day; code then picks the entries. Code computes the numbers (vocabulary range as MTLD, sentence length, sentence openers, fillers per 1,000 words, repeated words, words used far more than in the whole written journal, missing apostrophes, share of less common words) and the model uses them as evidence. A voice journal contributes only its raw transcript, never the AI summary above it. The model is the grading role, with reasoning.
- **Wording help** sends the selected words, the sentence around them and what you say you mean; it never sees the rest of the entry. A suggestion goes into the entry only when you tap it, and a single word can go to the vocabulary inbox from there or from a report.

## Learn

The owner learns a topic by talking with a tutor. The tutor is not a model call of this app. It is a thread in T3 Code on the same machine, one per topic, in a project of its own whose instructions say how to teach. It keeps a `Progress.md` and notes per topic, in a learning folder. The app shows the conversation and those files, and writes none of them.

- **The bridge.** T3 Code's command runs on the host and the app runs in a container, so `cli/learn/bridge.mjs` stands between them. It has four calls: start a thread, send a message, read a thread, list the threads made since a moment. The project, the provider, the model and the command come from its own settings, never from a request. It starts the command directly, without a shell, and passes the text on stdin. Before any use of a thread it reads which project the thread is in, and refuses every project but its own. The bearer token is compared in constant time, and a body over 128 KB is refused.
- **A socket, not a port.** The bridge listens on a Unix socket in a folder that is mounted into the container. A socket is a file, so it has no address on the local network, needs no firewall rule, and opens only to its own user (mode 600). A port would have to listen on the Docker network's address, which needs a firewall rule on many hosts and depends on it staying right. For an app outside a container the bridge also accepts a loopback address, and refuses any other. The app does the same with `WS_LEARN_URL`, because the token and the conversation travel unencrypted.
- **A message is saved, then sent.** The row is written before the bridge is called, and the page does not wait. The tutor works in T3 Code whether or not a page is open, so nothing in the app has to stay running for the answer. A page that is open asks every few seconds, and the app then reads the thread and copies what is new. What was said in T3 Code itself is copied the same way.
- **What is certain about sending.** The browser gives a message a key as it is typed, stores the key with the draft, and posts both. The same words posted twice, after a lost answer or from a second tab, are one row, and the server refuses a message without a key. That covers the way from the browser to the app. From there on nothing can promise that a message arrives exactly once: T3 Code's command takes no key and gives messages no id. While it runs, the bridge does remember the messages it handed over, by key.
- **Failed or uncertain.** The bridge marks an error as undelivered only when T3 Code cannot have the message: the command was not there, no server was running, the thread was gone. Then the message is `failed`, and Try again is safe. After a timeout, a broken connection, a restart in the middle or any failure the bridge does not recognise, it is `uncertain`. It then stays uncertain until it is found or the owner sends it again. The app never sends it again by itself.
- **Check again only looks.** It searches the thread, up to 1,000 messages back, for the exact words in a run the app does not know, after the run the thread ended with before the message was sent. For a message that opens a thread it goes through the project's threads made since, and takes one only if it was opened with those words, never for its title. Opening the page does the same with the last 40 messages. Finding nothing proves nothing, since the message can still turn up, so the state does not change. **Send again** is a separate button with a warning, because the tutor can then get the message twice.
- **An answer that never shows.** A message that T3 Code accepted is waited for by its run. If the run is not at work and not among the last messages a minute after it was sent, the app looks further back, and calls the message uncertain when the run is nowhere, so the topic is not blocked.
- **Fixed sentences.** The bridge answers with codes, and the app has a sentence for each. What the T3 Code command prints, or why it says a run failed, is matched against known patterns and then dropped, because it can hold paths and message text, and the app's rows are exported.
- **One message at a time.** T3 Code would queue a second one, but an answer could then not be matched to its question at a glance. The draft can be written meanwhile.
- **A turn that ends without an answer** had received its message, so it is not sent again. The page offers a new message that asks for the answer.
- **A fresh thread** opens with a message that names the topic's folder and asks the tutor to read its files. The topic moves to it only once it exists. The old messages stay, with a line where the new thread begins.
- **Rendering.** Replies and notes go through `renderMarkdown()` in its rich form, which adds fenced code, web links and powers. It escapes everything first and turns only `http` and `https` addresses into links.
- **The record.** `ww learn save` copies what was said into pages in the learning folder, one per topic and day. It runs on the host, because the container mounts that folder read-only, and it is code rather than a task of the tutor, which could forget, shorten or reword. Each message carries its key in a comment, and one whose key is on any page of the topic is left alone. So the command only adds: it can run as often as wanted, a page keeps what its reader wrote on it, and an app restored from an older backup removes nothing.
- **The front matter** of `Progress.md` is written by the tutor, so `parseProgress()` accepts what is missing where it can and otherwise returns a sentence for the page. Progress is the sum of the levels, each counted up to the target, divided by the target times the number of skills.
- **The switch in Settings** (`learn`) stops sending. It is listed there because the text reaches a model, although the call does not go through `judge()` and the provider setting does not apply to it. T3 Code runs the model and accounts for it, so there is no row in the usage table.

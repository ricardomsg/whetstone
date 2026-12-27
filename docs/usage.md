# Whetstone — how to use it, and what it does not do yet

Open your Whetstone URL on a computer or phone. Over HTTPS on Android, "Add to home screen" installs it, and it then appears in the share menu.

## Finding your way around

Use the sidebar on a computer. On a phone, the bottom bar puts Home, Train, Words and Coach within reach, and Learn once it is set up. More opens Conversations, Sessions, Journal, History, Progress and Settings. On Home, each mark in the session bar represents one planned item. **Adjust** opens the language and duration controls and the coach’s review when available.

**Settings → Appearance** follows your device by default. Choose Light or Dark to override it, or System to follow it again. The change is immediate and stays in this browser’s local storage, separate from the practice settings you save on the server.

## A day with it

1. **Check-in.** The home screen nudges once a day. Six answers, all optional.
2. **Today's session.** The home screen shows a plan for 15 minutes: due reviews, drills aimed at your weakest areas, and one rotation drill. Each step says why it was chosen. Change the length or language on the Today page. The review step takes every due card in either language, whatever language the session is set to, and it counts as finished once no card is left due or the daily review cap is reached, even if that is fewer than it first asked for. Under each step on Home is what you did for it, and a tap opens the exercise as you answered it.
   - **Any other day.** Added 2026-12-23. The calendar on Home shows which days are done, partly done or not done. Choose one to see its plan, look back at each exercise, or do what you missed: the plan your coach wrote for that day, or, when it wrote none, one made from what is due and where you struggle. What you do for an earlier day marks that day as done. Its scores, your streak and the coach's next review go by the day you did it. A day still to come has no plan yet.
3. **Capture as life happens.**
   - **A word on the tip of your tongue:** the "Tip of my tongue" link, or `ww tot "the meaning"`. Only the meaning is required. If you have not found it yet, the app offers sound hints before any suggestion.
   - **A new word while reading:** share the text to Whetstone from any Android app, or use "New word". Check the enrichment and confirm; it becomes a review card.
   - **Leaving a Claude Code session:** `ww note` in that session's directory, or choose Note beside the task on the Sessions page.
4. **Coming back to a session.** `ww resume` prints the link, or open it from Sessions. You recall first, then see the note. Press "Back in flow" once you are working again. `ww resume off` or the switch on the Sessions page turns the drill off; the note is then shown straight away.
5. **Benchmark.** Take the first one in week one, then every four weeks. About 15 minutes, one language at a time.
6. **At night, the journal, if you enabled it.** The Journal tab opens tonight's entry; see [Journal](#journal).

## Journal

This optional feature needs `WS_JOURNAL_DIR`. The Journal tab is where you write. Every entry is a Markdown file in your journal folder; Whetstone keeps no copy. How it is built is in the [design](design.md#the-journal).

- **Writing.** The tab opens tonight's entry; until 05:00 that is still the previous day's. It saves a second and a half after you stop typing, and when you leave the page. The arrows step to the previous and next entry; Entries lists them all by month, with voice journals marked and read-only.
- **If the entry changed elsewhere** (Obsidian, another device) while you were writing, nothing is overwritten: you choose to keep what is in Whetstone or load the other version.
- **Other words.** Select a word or a sentence and press Other words: alternatives that fit the sentence, each with its nuance, or rewordings with a different structure. Add what you are trying to say if the selection is not enough. Tap one to put it in the entry. **Find a word** takes only a description, for the word on the tip of your tongue, and inserts at the cursor. Learn sends a single word to the word inbox. Every request is logged in `Whetstone/Wording/<month>.md` in the journal folder.
- **Report.** Press Report and say in your own words which entries to read and what you want looked at or where you need help: "all my October entries, I keep using the same connectors", "my voice journals from last week", "my last five entries". Whetstone works out the entries from what you wrote; if you would rather pick them, open Pick entries yourself, and a pick wins over the request. One report reads up to about 300k characters, roughly a month of written and voice entries. It takes up to a minute. It answers your note first, then names where the writing or speech is weakest with your own sentences rewritten, words to try instead of the ones you used, sentence shapes you do not use, spelling, and short exercises built on your entries. The numbers at the end are counted by code. The report is a file in `Whetstone/Reports/`, and its words can be sent to the inbox from the report page.
- **What is sent.** Working out the entries sends only your request, today's date and the first and last day of the journal. A report sends the chosen entries (only the raw transcript of a voice journal) and your request; wording help sends the selection, its sentence and your description. Each has a switch in Settings → model features, and nothing of the reply is kept in the database.

## Learn

Pick a topic and learn it by talking with a tutor that asks more than it tells. Learn appears in the navigation once it is [set up](#setting-up-learn).

- **The list** shows each topic with how far it is to its target, the skill in focus, the question waiting for you and the last activity.
- **New topic** asks for a title and, if you like, what you want from it. The tutor answers with its first questions, and draws the skill map in its first turns.
- **The conversation** has a box at the bottom. Enter sends on a computer; on a phone the button sends. Your message is saved at once, and you can close the page: the answer is there when you come back. What you typed and did not send stays in that browser.
- **Ask about this.** Select part of a reply and press the button that appears, beside the selection on a computer and above the box on a phone. The passage is added to your message as a quote.
- **Not sent** means the message did not reach the tutor, and **Try again** sends it.
- **It may not have arrived** means something broke while it was being sent, and Whetstone cannot tell whether the tutor has it. **Check again** looks for the message in T3 Code and sends nothing. If it is not there, it can still turn up later. **Send again** sends it once more, and the tutor then gets it twice if the first one did arrive. Whetstone never does that by itself.
- **No answer** means the tutor had it and stopped; **Ask for the answer** sends a short new message.
- **The skill map, where you are and the notes** are beside the conversation, and behind **Map** on a phone. **Where you are** opens what the tutor wrote under the front matter of `Progress.md`: where you started, what you showed, what was hard. The tutor writes them; the app only shows them.
- **Fresh thread** starts the tutor again from its notes, for when a conversation has grown long. The old one stays above it to read.

### Setting up Learn

You need T3 Code on the machine that runs Whetstone, with a project whose folder holds your topics and whose `AGENTS.md` tells the tutor how to teach. Each topic is a folder with a `Progress.md` and notes, kept by the tutor. Notes are one `Notes.md`, or a page for each idea in a folder `Notes`, shown in order of name (`1 Tides and the Moon.md`, `2 Springs and neaps.md`). `Progress.md` begins with this front matter:

```yaml
---
topic: Reading tide tables
status: active        # active, paused or done
target: 4             # the level to reach, up to 5
updated: 2026-03-02
skills:
  - name: Why there are two tides a day
    level: 3
  - name: Springs and neaps
    level: 1
current: Springs and neaps
question: "Why is the highest tide a day or two after the full moon?"
---
```

1. Make a folder for the socket that only you can open, for example `mkdir -m 700 -p ~/.local/share/whetstone-learn`. It must belong to the user the container runs as (`WS_UID`), and the socket's path must be at most 107 characters.
2. Copy `cli/learn/bridge.env.example` out of the repository, make it readable by you only, and fill it in.
3. Install the bridge as a service from `cli/learn/whetstone-learn.service.example`, and check that it says it is listening.
4. Set `WS_LEARN_TOKEN` in `.env` to the same token. Add the two mounts and the two settings from `docker-compose.override.example.yml` to your override file, and run `docker compose up -d --build`.
5. If a topic already has a thread in T3 Code, run `ww learn attach "Topic folder" THREAD_ID`. It copies the last 100 messages, without their times.

6. To keep the conversations as pages beside the notes, run `ww learn save /path/to/learning` on the host from a timer, every ten minutes for example. It adds each message, word for word, to `<topic>/Conversations/<date> <topic>.md`. It never changes or removes what is on a page, so you can write on them. A message that is on its way or not certain to have arrived is added once it is settled.

Mount the folder of the socket, not the socket: the bridge makes a new one each time it starts. If the bridge, T3 Code or the folder is not there, the page says which. After an update of the repository, restart the bridge too.

## The coach

This optional feature needs `WS_OWN_WORDS_DIR` as well as `WS_JOURNAL_DIR`. How it is built is in the [design](design.md#the-coach).

- **What it does.** Each morning it reads one day, from 05:00 to 05:00: your training results and the text you wrote or said yourself. It writes a review to `Whetstone/Coach/<date>.md` in the journal folder, with what to focus on, shown on your own sentences, and designs the next session: which exercises, in what order, how many, and which words come up. It can write exercises of its own, such as rewriting a rambling message or repairing a sentence that carries another language's structure, and you see what they are judged on before you start. When it built one on a line of yours, the grade shows that line, a better version and how the exercise relates to it. You see it only after you submit, because the better version can be the answer, and a line the coach quotes that you never wrote is left out. A prompt exercise works differently. It shows a situation, you write the message you would send, and an assistant that sees only that message says what it understood. What it had to understand is shown after you submit. Quoting a figure or a detail is fine, but the task handed back as it stands, such as what you were given pasted back with a line on top, is not graded: nothing is sent to the model, the exercise stays open, and the page lists the lines of the task your answer holds as they stand. When the model is off or does not answer, the page says so, so the two cannot be confused. The Today page shows the review, and each step says why the coach chose it. A graded exercise can be opened again from History, with the task, your answer and the whole grade, read back from the exercises file; the exercise page links to the last one you graded, so leaving it does not lose the grade.
- **Words from your own writing.** Added 2026-12-22. Each night the coach goes through what you wrote and said, line by line, for a better word than the one you used and for small grammar that went wrong. Each find becomes a card: you see your line, then the same line said better with a gap, and find what goes in it. These cards open the session, for up to half of it, and come first in Definition → word when you start a round yourself. From the next day on they come back in Review, sometimes in your line and sometimes in a new sentence, and the words appear under Words. A card you open and leave waits for you. When more wait than a session holds, start Definition → word yourself to go on with them. The coach also notices when a word you practised turns up in your own writing, which counts toward making it active, and brings one back at once, with the new line, when your writing was missing it again on a later day; that holds for words you saved yourself too. The review says how many cards there are and never which words. Your prompts to assistants count for less: at most two cards a night come from them, after the others, and only for a word that would have made clearer what you wanted done. Their grammar is never looked at. A practised word used in a prompt counts as used. The lines are kept in a hidden file in the coach's folder, not in the database.
- **The session.** The coach plans the whole session to the length you set (15 minutes unless you change it), and its steps run in its order as far as that length allows; when it does not place the reviews, they come first. The rules add nothing to a session it planned; the app puts the words from your own writing at its head. Each word game has its own set of cards, and the coach chooses which come up: cards from the game's set, cards it writes, or both. A card it writes stays in that game's set. Translate it, while paused, runs only on cards the coach wrote. It may hold back review cards that are of little use to you now; Today says how many, and "Bring them back" returns them for good. Without a review for the day, the session is built by the rules as before. The coach also chooses each step's language, so a coached plan offers only the length to change; the language choice shapes only a plan built by the rules. A plan made before the review was written keeps the rules; "Rebuild the plan" takes the review in, says when it was rebuilt and from what, and names any of the coach's steps the length left out. A rebuilt plan starts again: what you did before under the old plan no longer counts toward its steps. To have today's session coached at once, run the collector with `--today` and then `run.mjs --now`: it reviews the day so far, and the nightly review still follows.
- **How it judges.** Posts and journal entries get a mark for grammar and one for how memetic and marketable they are, with errors fixed and a sharper version. Voice journals are judged on whether the point comes through. Prompts are judged only on effect: the review says how many you had to explain again and what was missing, going by your own next messages. One slip is not a pattern; a focus needs to recur.
- **What it is handed.** What the collector put in the folder. Since 2026-12-12 the coach can also open your journal folder itself, as described under "It is an agent with a folder of its own" below. The [collector](../cli/coach/collect.mjs) runs on your own machine and takes journal entries without the sections a model wrote, the raw transcripts of voice journals, your posts without the people you quote, the messages T3 Code records as created by you on the web or mobile client, and, if you point it at a folder of logged prompts, the inputs whose sender the original tool recorded as you. A prompt that reaches the folder late is taken the next night. It drops pasted text, code, logs, formatted documents, agent briefs, very long and very short messages (a few words that correct the assistant, from a closed list, are kept as evidence), and lines that look like a secret. `--counts` shows how much was kept and dropped.
- **Its limit.** Rules cannot recognise every paste: a short, plain sentence someone else wrote, pasted without a quote mark, passes. Read the files in the folder to see what the collector kept. What can be sent is those files and anything in the journal folder you mounted.
- **What is sent.** Every morning, without asking: that text (a prompt only when another message of yours follows it in the same conversation), your results and ratings with the general words practised, the exercises it wrote for that day with your answers, the focus points of earlier days, the notes it keeps about you, a sample of unseen practice words, the words you are learning with how often you have used them, and the due review words it may hold back. Checking an answer to a card made from your writing sends the improved line with it. On top of that, whatever the session opens itself goes to the provider: any file of your journal folder and of the collected texts, and what it looks up in the app, as in the chat. Grading one of its exercises sends that exercise and your answer. Settings → model features has both switches. The database keeps none of the text, the answers or the review, only general words and sentences the coach wrote for the drills.

- **Its notes.** Added 2026-12-12. The coach keeps a folder of notes about you, as a teacher keeps notes on a student: who you are as a learner, your goals, what you asked for, your progress, what keeps going wrong, what it tried, and a log with one file a day. They are its only memory from one day to the next. It is handed them at the start of every review and every answer in [the chat](#the-chat), and writes to them itself. The Notes page shows them ("My notes on you" in the chat header). They are Markdown files in `Whetstone/Coach/Notes/` in the journal folder, or in `coach/Notes/` beside the database without one, and you can change or delete anything there. Preferences and Goals hold only what you told it yourself; the nightly review cannot write them. A note that names a word a drill is about to ask you for is refused when it is written. A file holds 6,000 characters.
- **It is an agent with a folder of its own.** Also since 2026-12-12, the nightly review and every answer in the chat are sessions of one agent, started in the coach's folder (`Whetstone/Coach/`). The file `AGENTS.md` there tells it what the folder holds and how to keep its notes. The app writes that file once, and from then on it is yours: change it and the next session works by what it says. The Notes page shows it. A session can open any file in your journal folder (nothing under a folder whose name starts with a dot), the texts the collector gathered, and the app's documentation and code. It can write only its notes. The app checks every file it opens and every change it makes. This needs Anthropic as the provider (`WS_LLM_PROVIDER=anthropic`); with another provider the coach and the chat are off.

To set it up, write `~/.config/whetstone/coach.json` as the collector describes, run the collector and then `docker exec <container> node cli/coach/run.mjs` on a timer after 05:00, and mount the output folder read-only. Several machines can each write their own file into the same folder.

## The chat

Added 2026-12-02. Choose Coach in the sidebar or bottom bar to open the chat on any signed-in page. Alt+Shift+C (Option+Shift+C on Mac) opens and closes it, also while you type in a drill. While the chat has focus, typing a number or pressing Enter cannot grade or advance the drill behind it. How it is built is in the [design](design.md#the-chat).

- **Who answers.** Since 2026-12-12 it is the same coach that reviews your day each night. It has its review for today, the exercises it wrote and its notes about you, so you can ask it why it set something, tell it what you want, and expect the next review to know.
- **What it is for.** Ask why something happened, say what you want from your training, or say what is wrong with the app: "why did I get 70 on that one?", "why this exercise?", "stop giving me farm vocabulary", "that definition fits two words".
- **What it sees.** Its notes, the page you are on, any drill you have open, your latest attempts, today's plan, and its review and exercises for today. To answer, it looks up your history, progress, captured words, settings, earlier reviews and your answers to its exercises, and it opens files itself: your journal entries and voice journals, anything else in the journal folder, the texts collected from your day, and the app's documentation and code. While a drill is open it cannot see the answer, so it cannot give it away, and on a prompt exercise it does not see what the message will be judged on. It sees the whole attempt once you finish.
- **What it remembers.** What a teacher would want to know tomorrow goes into [its notes](#the-coach) during the same answer: a wish about your training under Preferences, an aim under Goals, the rest where it belongs. The answer shows which files it wrote. Tell it to forget something and it removes the note. It keeps nothing else: of the chat itself it sees only the last messages.
- **Changing today's session.** Added 2026-12-18. Ask for it in your own words, such as "give me a Word Rush on kitchen things now" or "swap the ladder for translation", and the coach sets the rest of today's session: it picks cards from each game's set or writes new ones, as at night. It changes the plan only when your message asks for a change to today's training. A card it writes stays in that game's set. If the coach has opened your journal while answering, it can only pick existing cards. The answer never names a word you are about to be asked.
- **Where feedback about the app goes.** A remark about the app itself (a bug, an unfair grade, a bad item, a missing feature) waits for a coding session. The answer shows what was filed. A question files nothing.
- **Starting the work.** With a session hook set up (`WS_FEEDBACK_WEBHOOK`), each item for the app has a Start a session button, and "start on that now" in the chat does the same, unless the coach opened your journal or the collected texts while answering that message: then it starts nothing and the button is the way. Without one, a session reads the items with `ww feedback`. When a session closes an item, the chat shows what was done.
- **Which model works on it.** The session runs on the default its hook sets. To use another, name it in the message that starts the work: the coach passes it on only if it is among the models the last coding session reported (`ww models` lists them) and your message names it, by its id or by its name without the family and version, such as "opus" or "sol". It never picks one itself.
- **The Feedback page.** "What I filed" in the chat header lists the items for the app and the closed ones. You can remove or reopen any of them there. A standing note filed before 2026-12-12 is now a line under Preferences in the notes.
- **It answers on its own time.** Your message is saved at once and the answer arrives after about half a minute, so you can keep going with the drill. A dot on the button marks an answer you have not read. The clock of a timed drill does not stop while you write.
- **Without a model.** With a provider other than Anthropic, or with the Chat switch off in Settings → model features, nothing is sent and nobody answers. Each message is kept on the Feedback page as unsorted.
- **What is sent.** Your message, the last messages of the chat, the page, the coach's notes, its review and exercises for today, your latest attempts with what you typed and how they were scored, today's plan, the filed feedback, and whatever it looks up or opens to answer, your journal included. Messages and feedback stay in the database and are part of the exports. The notes and the journal do not, but an answer or a filed item can quote a note, a review or a journal entry, and those are kept.

## What is in Phase 1

| Area | Built |
|---|---|
| Word retrieval | A1 definition → word with the 15-second effort window, the sound-hint ladder, explicit give-up, a sentence after any hint or reveal, which can be skipped; A2 fluency sprints (typed); A4 synonym ladder; A7 tip-of-the-tongue log |
| Vocabulary | B1 inbox with enrichment and the Android share target; B2 productive review on FSRS with the grade mapping shown and overridable; B3 use-it with graduation to active |
| Work sessions | D1 notes from the web, the CLI or an HTTP endpoint; D2 resume drill with the on/off switch; the list of Claude Code sessions read from the transcripts |
| Scoring | Objective metrics in code, a rubric judge with stored model, rubric version, prompt hash and raw reply, per-criterion disputes |
| Adapting | Glicko-2 per skill and language, items aimed at 75% success, a weakness list, the daily plan with reasons |
| Tracking | Progress page, benchmark battery v1, model usage and cost, JSON export and database download. Schedule your own backups; see Backup and restore in the README |

## Added 2026-09-25

- **History.** Every attempt is listed on the History tab, by day, filterable by drill and language, with what you were given, what you answered, the score and the judge's reasons. Open Roster covered on a phone to see how much of each drill you have seen. On a computer the roster sits beside the list.
- **No repeats until the roster is used up.** Definition, fluency and synonym items you have seen do not come back while unseen ones remain; then the ones seen longest ago return first, never within 14 days (7 for fluency prompts) unless nothing else is left. Review cards keep their own spaced schedule. A fluency prompt you skip before starting goes back into the roster.
- **Phrases in the synonym ladder.** Added 2026-12-18. The highlighted part can be one word, a wordy phrase, a clause or a whole short sentence, and an alternative can be shorter or longer than what it replaces, as long as the rest of the sentence stays. Sixteen phrase sentences per language ship with the seed, and the coach can write its own.
- **Alternatives to learn from.** After each synonym ladder, a list of good and tempting-but-wrong alternatives with the nuance of each, and the best one for the sentence. Generated once per sentence and kept; past attempts have a button for it.
- **A new look.** Bottom tab bar on the phone, a home screen built around today's session, and drill screens with a visible hint ladder, a numeric grade and a score bar.

## Added 2026-09-26

- **Daily progress in both languages.** A review step set to Both counts completed English and Portuguese reviews together. Single-language steps still count only that language; unfinished attempts do not count.
- **Resume-note shortcut.** On desktop, Alt+Shift+N (Option+Shift+N on Mac) opens a note for the most recently active work session, using the Sessions list's filter and skipping archived sessions. It does nothing while typing in a field. With no work sessions, it opens the new-session form. Sessions also lists the shortcut and has a direct link.
- **CSV export.** Settings offers a ZIP containing one UTF-8 CSV per table included in the JSON export, including attempts, reviews, tip-of-the-tongue captures, vocabulary, check-ins and notes. Empty tables retain their headers; structured fields remain JSON text. Spreadsheet formula-like text is prefixed with an apostrophe; JSON and the database download retain the original text.
- **Score disputes.** Progress shows disputed / judged attempts by drill and criterion over the selected 7, 28 or 90 days. Only finished attempts with a successful rubric evaluation enter the denominator; each attempt counts once despite judge retries or repeated overrides. A criterion's denominator includes only attempts graded on that criterion. Whole-score overrides count for the drill, not for individual criteria.
- **Recall answers stay on the server.** Session lists send note age and quality score only. Opening a resume drill or writing a note sends no saved note text; a drill receives its answer after recall is submitted. Explicitly opening Notes still shows saved notes, as does resuming with drills switched off. Switching sessions or modes resets the form and recall result.
- **Transcript summaries enabled.** When a model provider and Claude Code transcripts are configured, a resume drill without a saved note can use a summary, written by that provider, of its Claude Code transcript tail. The default is the last 12 conversational turns, text only with no tool output, capped at 12,000 characters. Settings can change the turn count or switch this feature off. When no note or usable summary is available, the recall is saved as a note. Use initials when writing notes; transcript names are not automatically redacted.

## Conversation recall — C1, C2 and C3

**Added 2026-09-26:** the first Phase 2 drills, with typed input. Home → Recap captures a conversation; Train → Conversations opens the list, and Home shows a reminder when delayed recalls are due.

1. **Recap (C1).** Enter a person/group label or initials, the topic, and a short recap. The two-minute timer is a pacing aid, not a cutoff that discards your writing. The recap is saved before extraction calls the provider. Suggested atomic facts, decisions and open items are a draft: edit, add or remove points and check the vague re-entry cue, then confirm. If extraction is off or unavailable, enter the points manually. Capture retries reuse the same record.
2. **Delayed recall (C2).** Confirming a new thread, or changing its key points, makes it due the next day. When due, start from only the person and topic cue and recall the state, decisions and open items. Submit to reveal the confirmed reference and the judge's coverage/correctness feedback, including omissions. A successful grade schedules the next review with FSRS; the schedule and grade are logged with the attempt. A missing grade or an edited/archived reference does not advance scheduling.
3. **Re-entry (C3).** Start to see the vague cue and start the timer. Write a restating opener and the current state. The score combines accuracy, usefulness of the opener and time measured by the server. This optional practice does not change the delayed-recall schedule.

Every drill stores the reference points as they were at its start. Later edits do not rewrite old results. Unfinished page and History responses omit the reference and model evaluations. Repeated submission returns the saved result; it does not grade or schedule twice. Viewing a recap or exporting your data remains an explicit way to read saved content.

The three model features have separate switches in Settings. Completed captures and drills appear in History; Progress plots delayed-recall score against time since capture, with individual points linked to their attempts. JSON/CSV exports and database backups include threads, key points and reference snapshots. Archive hides a thread from practice without deleting its history; restoring it returns it to review before scheduling resumes. [Scoring and scheduling formulas](scoring.md#conversation-recall-scheduling) are documented alongside the existing drills.

## Added 2026-10-04

- **"Why this works" on demand.** Each exercise's explanation opens by itself only the first two times that exercise is shown, so it is there when you are about to try it. After that it stays hidden behind the ⓘ button in the drill's header (or a "Why this works" link on pages without one); the × closes it. It never shows during a running fluency sprint or inside a benchmark.

## Translate it — A8

**Paused since 2026-11-24.** Natural answers were often judged only close, and some seed targets are not what a speaker in Portugal would say: "vigiar" for keeping an eye on a bag, where "tomar conta" is usual. Until every item is re-checked, Translate it is not on the Games list and cannot be started, and its cards wait in Review with their schedule kept. Since 2026-12-18 the one exception is a card the coach wrote and set in Today's session: that card is served from Today, and nothing else of the game is. Missing in Portuguese still saves the word, for when it is back. The switch is `PAUSED` in `src/lib/content/paused.ts`.

Added 2026-10-09 for a common bilingual problem: the English word arrives first and the Portuguese one does not come. Train → Games → **Translate it**, with two entries: **English → Português** (the main one) and **Português → English**.

1. **A round** is eight items. Each shows a word or short expression in a sentence, in one language; type its equivalent in the other. Say it out loud first, then type it. Since 2026-11-04 English → Português no longer asks its 14 idioms, which were unnatural in Portugal or wrongly translated; a retired item is not asked in the game or in Review. Its everyday phrases, such as "carta de condução", stay.
2. **Answers** count without a leading article or "to", in the dictionary form or the form the sentence needs, with accents and one typo forgiven as in Definition → word. A different but equally good translation is accepted after a model check. Brazilian forms and anglicisms are named as such and do not count. Typing the false friend (for example "atualmente" for "actually") or the English word back is recorded and you try again.
3. **Hints** unlock after the effort window. The first is the Portuguese sentence with a gap, which puts you back in Portuguese; then the shape (words, letters and, when checked, syllables), the first sound, and the ending. After a hint or a reveal, write a short sentence of your own with the answer.
4. **Afterwards** you see the answer, other accepted renderings, the false friend if there is one, and a short note. A hint, a reveal, a tip-of-the-tongue mark or a false friend puts the item in Review, where it comes back spaced out, but only when the answer is one word. Review wants the exact answer, so expressions of several words stay in the game, where the model judges the meaning (since 2026-11-04).
5. **Missing in Portuguese.** When only the English word comes in real life, save it from Home, from Train → Your vocabulary, or with `ww pt "deadline" "what you were saying"`. The app prepares the Portuguese answer without showing it and opens a one-item round at once. The item is preferred in later rounds, and goes into Review too when its answer is one word.

The daily plan includes a few English → Portuguese items every day. Progress lists A8 weaknesses by category, such as false friends or phrasal verbs. Scores follow [the A8 row](scoring.md#per-exercise).

The seed has 328 English → Portuguese items in eleven categories (conversation, feelings, work, tech, life admin, household, tools, body and health, phrasal verbs, collocations and idioms, false friends) and 168 Portuguese → English items. They were generated and checked by a blind translator as described in the [seed README](../seed/README.md#a8-items).

## Definition → word in chosen languages

Added 2026-10-09. Train → Definition → word → **Choose languages** opens a setup screen. The English and Português links still play the usual single-language round.

1. **Read the definition in** English or Português.
2. **Find the word in** English, Português, or both. With both selected, you answer in the order you tapped them; the numbers on the buttons show it. After the first answer, "Now in …" asks for the same meaning in the next language, with the first word shown above the definition.
3. Each answer is its own Definition → word attempt in its language, with the effort window, hints in that language, the sentence step after a hint, and its own score and rating. It appears in History like any other attempt.
4. The setup screen remembers the last choice on that device.

**Matching cards.** 475 matched pairs cover 238 of the 260 English practice cards and 245 of the 260 Portuguese ones, so any combination works on them. The 37 left unmatched failed three attempts to find a word whose definition points only to it, such as "hair" or "alentejano"; they stay in single-language rounds. When the matching word was already a card in the other language, the two were linked; otherwise a new card was generated and validated like the originals ([seed README](../seed/README.md#a1-matching-cards)). Cards you save yourself from the tip-of-the-tongue log or the inbox have no match yet, so they appear only in single-language rounds, as do benchmark cards.

## Known limitations

- **The judge is not calibrated yet.** Rubric scores come from the configured grading model with reasoning. Nothing yet checks it against your own ratings or a fixed anchor set; that is Phase 2. Dispute any score that looks wrong; disputes are logged.
- **Portuguese items and hints are generated.** They were validated by a blind solver, but European Portuguese hints (syllables, stress) were not checked by a native speaker. Report bad items and they can be deactivated.
- **No voice.** Speaking drills and transcription are Phase 2.
- **Correlations with the check-in** are planned. Today the app stores check-ins and counts the days, but computes no correlations.
- **Letter-fluency clusters are approximate:** words sharing the first two letters or the last three.
- **Journal exercises are not drills yet.** A report's exercises are written for you to do on paper or aloud; nothing scores them, and its words reach practice only through the word inbox.
- **Learn takes one message at a time**, and a question the tutor asks with buttons can only be answered in T3 Code. Nested lists in a reply are shown flat.
- **Offline use:** the app shell is cached, but capture and scoring need the server.

## Games and follow-up practice

Added 2026-10-04. Train lists the standalone games: **Definition → word**, **Word Rush**, formerly Fluency sprint, **Synonym ladder**, and, since 2026-10-09, **Translate it**. Each has an illustration and a short description. The drill header shows the skill and language, and the marks show your position in a round. In Word Rush, press Enter or tap Add for each word. The home page still centres on today's training plan.

Other activities appear under Tools & practice, grouped into Your vocabulary, Your conversations, Your work sessions, and Assessments & progress. Their descriptions explain what to save first. Benchmark is a periodic assessment.

**Review** is scheduled vocabulary practice. It asks you to produce a word from its meaning or a sentence with a gap. Cards come from confirmed inbox words, resolved tip-of-the-tongue entries, and completed Definition → word rounds where you marked tip-of-the-tongue, used a hint or revealed the answer. A wrong guess alone does not create a card. Reviews return when due according to the existing spaced schedule, and a card answered today does not come back before tomorrow, even if you got it wrong.

**Use it** is sentence practice for words you confirmed in the inbox. Confirming a word moves it into learning and makes it available to this activity. This is separate from the sentence step inside Definition → word, which follows a hinted answer or reveal. That step completes the game attempt; it does not add the word to Use it. Successful uses on separate days advance an inbox word toward active vocabulary.

**Delayed recall** and **Re-entry drill** belong to saved conversations. A confirmed recap feeds them; the first delayed recall is due the next day. Re-entry asks for an opener to restart that conversation within 60 seconds. Their full flow is documented under [conversation recall](#conversation-recall--c1-c2-and-c3).

**Resume drill** belongs to Work sessions. Select Resume for a session to recall where you stopped and what comes next before the saved note is shown. With resume drills off, Resume opens the note directly. A usable transcript summary can supply the reference when no note exists, as described [above](#added-2026-09-26).

## Daily tool prompts

Added 2026-10-05. Home puts two prompts first in Quick capture.

- **Resume note.** Before a work break, choose a work session, tap Note, and save where you stopped and the next concrete action. When you return, open the session and choose Notes to read it directly. The Home link asks you to choose the session rather than assuming which task you mean. If there is no session for the task, create one from the Sessions page.
- **Tip of my tongue.** Capture the meaning you were reaching for. The word can remain unresolved; the log lets you return to it later.

Both prompts stay visible across visits and after use. Quick capture also holds New word, Recap and Missing in Portuguese. Check-in is below the plan. Bookmark the intended session's note page and the missing-word capture page for access while working elsewhere. These are in-app cues, not scheduled notifications.

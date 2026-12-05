# Language App

Learn a niche language or dialect from someone you know, or build an open library for it together.

- **Private circles.** A teacher and a student (or a few) who know each other in real life. They agree on a **shared goal**, like *“Talk with Aaji when we visit for Diwali, by 31 Dec”*. The app turns the goal into a **daily study plan** for the student, and tells the teacher **what to record next** so the student never runs out of words.
- **Open projects.** An open-source library for a language or dialect. Anyone can listen and learn without an account. Anyone who joins can add words. A **maintainer reviews** each addition before everyone sees it, and can promote **trusted contributors** whose additions go live straight away. Words are shared under **CC BY-SA 4.0**.
- **Every language belongs to the account that created it.** Two people teaching different dialects of Konkani each get their own space; nothing is mixed.
- **From private to open.** A teacher can share chosen words (with recordings) from their private circle with an open project. They arrive there as copies, waiting for review; the circle stays private.

**One link for everyone: https://davidcowburn111.github.io/language-app/**
On an Android phone it offers **Install on Android** (the app is served from the website itself); on an iPhone it shows how to add it to the home screen; on a computer it shows a QR code to scan with a phone. Anyone can also just use it in the browser. Invite links from a teacher open the same page with the invite code ready.

## How it works

**Teachers** work through a built-in library of English prompts: words, phrases and sentences in about 30 categories (greetings, family, food, numbers, directions, feelings, little words, animals, farming, faith, work…). For each one they say it in their language, record it, and optionally write it, romanize it and add notes. They can add their own words too.

**Word bank.** When creating a language, the teacher (or an open project's maintainer) chooses how many built-in prompts to start with: *None* (only their own words), *Starter* (about 150), *Everyday* (about 400), *Extended* (about 1,100) or *Comprehensive* (about 2,600), optionally only some categories. In **Settings → Word bank** they can change that, clear it, and bring back prompts they hid. Prompts with no equivalent in the language can be hidden with **There's no word for this: hide it** (on Teach or while recording, with Undo); hidden prompts drop out of "Record next", goals and study plans. Words already recorded always stay. Stored per language (`prompt_level`, `prompt_categories`, `skipped_prompts` in [`0002_word_bank.sql`](supabase/migrations/0002_word_bank.sql)); only teachers and maintainers can change it.

**Importing from books.** Teach → *Import from a book* turns a dictionary, textbook, phrasebook, scripture or word list into drafts. Claude reads the source (a PDF or photos of the pages) and writes an import file (`language-app-import` v1, [`src/domain/importFile.ts`](src/domain/importFile.ts)); the app reads it and shows what it found before anything is saved:
- Only what the source states is kept. Each item says how the source supports it: *glossed* (a dictionary entry, vocabulary list or translation line gives the meaning) and *aligned* (a side-by-side translation, e.g. verse by verse) are imported; *inferred* (worked out from context) is always left out.
- Words matching built-in prompts fill those prompts; the rest become the teacher's own words. Words already in the library are skipped, and a book word that differs from one already recorded is flagged and never overwritten (a family's dialect can differ from the book).
- Everything arrives as **drafts** credited to the source ("From “Title” (Author, year), p. 42."), in a **Needs your voice** list on Teach: record them one after another, or publish the written ones without a recording. The book supplies the words; a real speaker supplies the sound (no machine voices for the language). Contributors' imports still go to maintainers for review when published.
- Importing into an open project needs a confirmation that the source can be shared (public domain, openly licensed, the person's own, or with permission). The app never stores the book itself.

**Reading the source:** two ways, both ending in the same review.
- *Use your Claude plan (no extra cost):* the import screen's *Copy the instructions* gives a prompt to paste into Claude (claude.ai or the Claude app) with the PDF or photos attached, which uses the person's own Claude plan; then they paste the reply or choose the file. Long books come in parts, which can be imported together. In Claude Code, the [`import-book`](.claude/skills/import-book/SKILL.md) skill does the same from PDFs on disk and checks the result with `node scripts/import-tool.mjs check imports/*.json --pdf book.pdf` (which also confirms each quote is on its page). Claude Pro and Max plans can't be plugged into other apps, so this is how a plan is used.
- *Connect Claude (your own API key):* **Settings → Connect Claude** takes an API key from the Claude Console. The key is checked, then kept on that device only (never sent to the app's server or saved to the account; signing out removes it) and sent only to Anthropic's API, straight from the device ([`src/claude/`](src/claude)). On the import screen the person chooses a PDF or photos, adds the title, author and year, picks a model (most accurate / balanced / cheapest) and sees a cost estimate first. *Read now* sends 10 pages at a time (8 photos) with progress and a Stop button; a group too long for one reply is split and read again. *Half price* sends everything as a batch (usually done within an hour, at most a day); the import screen collects it when it's ready. Replies use an enforced JSON shape and the reading instructions are cached across groups. After reading, the actual cost is shown, and a copy of the file can be saved to import again without paying again. Anthropic bills the key's account.

**Asking native speakers** (Teach → *Ask a native speaker*, teachers and maintainers): the teacher picks words and gets a link to send to someone who speaks the language, such as a grandparent, a neighbour or a friend in another village, by WhatsApp, email, a QR code or any messenger. It captures the many voices and ways of saying things a language has.
- *Choosing the words:* drafts that still need a voice, words already in the library (to hear another voice), suggested words from the word bank, or typed one per line. Up to 100 per link, with a note for the speaker if a word needs explaining. The teacher chooses *record and write*, *record only* or *write only*, gives the link a name ("Aaji") and can edit the message that goes with it.
- *The speaker* needs no account and no app: the link opens a page with the teacher's message, asks their name and where they're from (optional), and asks them to agree to how their recordings will be used (private circle: the teacher and their students; open project: shared publicly under the project's licence, with their name). Then one word at a time: a big record button, optional writing and romanization, a note ("we say this only to elders"), or *I don't know this one* / *We don't say this*. Every answer is saved as soon as it's made, so they can close the page and come back on any device. They check their answers and press **Submit**.
- *One-time:* the link works until Submit, then closes for good (the teacher can reopen it if the speaker wants to change something, or close it early). Each link is a long random token; the database only lets that token read its own words and write its own answers, and limits how many recordings it can upload.
- *Back with the teacher:* Home and Teach show "🎉 Aaji sent their answers", and the Teach tab shows a count. The teacher listens and adds each answer (or *Add all*): a new word, the recording for a word that had none, or **another voice** for a word that already has one, so learners can hear the same word from several people (listed under the word in the Library, with name and place). Nothing reaches students until the teacher adds it; anything can be dismissed. *Send the same words to someone else* makes a new link with the same list.
- Stored in `speaker_links`, `speaker_answers` and `voices`, with recordings in the private `speaker-audio` bucket until they're added ([`0003_speaker_links.sql`](supabase/migrations/0003_speaker_links.sql)); the speaker's page is [`SpeakerScreen.tsx`](src/ui/screens/SpeakerScreen.tsx), the teacher's [`AskScreen.tsx`](src/ui/space/AskScreen.tsx), and the rules [`speakerLinks.ts`](src/domain/speakerLinks.ts).

**Students** get a plan: each study day, a few new words (listen, then say them), then spaced-repetition practice on new and earlier words, and quizzes. The plan is recomputed every day from the goal, the target date, which words are recorded, the student's study days and minutes per day, and how they've been doing. Missed days are spread over the days left; if the goal no longer fits, it says so and suggests a later date.

**Audio lessons** (Home or Practice → *Audio lesson*) are hands-free, for a walk or the car: 10, 20 or 30 minutes. The phone reads each prompt aloud (its own text-to-speech), pauses for the learner to say the answer out loud, then plays the teacher's recording to check against. A handful of new phrases per lesson come back after about 5 seconds, 25 seconds, 2 minutes and 10 minutes (graduated-interval recall, after Paul Pimsleur's 1967 memory schedule), with phrases already learned filling the gaps, sometimes as "what does this mean?" listening checks. Controls: pause, repeat, skip, *I missed that one* (it comes back a few phrases later), and *Show writing* (off by default: audio only). Progress goes into the same spaced repetition as Practice. If the device has no voice, the prompts are shown on screen instead.

**Roles** are per space: *teacher / student* in private circles, *maintainer / trusted contributor / contributor* in open projects. The database enforces them with row-level security ([`supabase/migrations/`](supabase/migrations)); [`supabase/tests/rls.sql`](supabase/tests/rls.sql) checks 128 rules against the live database. Table privileges are column by column ([`0004_table_grants.sql`](supabase/migrations/0004_table_grants.sql)): Supabase grants every column of new tables by default, so without this a teacher could, for example, change what a speaker said.

**Joining a private circle** needs an invite from a teacher: an 8-character code, a link, or a QR code to scan in person. Codes last 14 days and can be revoked.

## Publishing

The repo is public so GitHub Pages can host the website for free. Every push to `main` runs **Publish (Android app + website)**: tests, a signed APK, then the website with the APK inside it at `language-app.apk`. A copy of each APK is also kept as a GitHub release. Pushes to the development branch only run the tests and build the APK, without publishing. No personal data is in the repo: accounts, words and recordings live in Supabase. The repo does contain the app's public Supabase key (meant to be public, protected by the access rules) and the Android signing key (see below).

## Supabase (one-time setup in the dashboard)

Project: **language-app** (`unjpjrbbjfnqnquzfvyy`).

1. **Email links** (already set): **Authentication → URL Configuration** has **Site URL** `https://davidcowburn111.github.io/language-app/`, and **Redirect URLs** `https://davidcowburn111.github.io/language-app/**` and `languageapp://auth`. Confirmation and password-reset links opened on a phone with the Android app go straight back into the app, signed in; otherwise they open the website. (Without these, Supabase sends people to `http://localhost:3000`.)
2. **Sign-up without email confirmation** (already set): **Confirm email** is off, so people can use the app straight after creating an account. That's because Supabase's built-in email only reaches members of your Supabase organization, about 2 emails an hour. The catch: someone could sign up with an address they don't own, and **password-reset emails still only reach your organization**. For resets to work for everyone, set up custom SMTP in **Authentication → Emails → SMTP Settings** (for example [Resend's free plan](https://resend.com/docs/send-with-supabase-smtp)); you can then turn **Confirm email** back on.

Free Supabase projects pause after a week without activity. The **Keep the database awake** workflow pings the project twice a week.

## Android app

Install it from https://davidcowburn111.github.io/language-app/ on the phone: tap **Install on Android**, open the downloaded file and allow installing from the browser if Android asks. New versions install over the old one (download again from the same link).

**Updates install by themselves.** Each publish also puts the app's web code on the website as a live update (`app-update/latest.json` plus the files, with checksums). The installed app checks when it's opened, when it comes back to the screen, and every hour; it downloads only the files that changed and switches over when it was just opened or next goes to the background, never during a recording, a practice session, an audio lesson, a quiz or while editing. Only when the Android side itself changes (new permissions or native plugins, detected by `scripts/native-hash.mjs`) does the app show **A new version of the app is ready → Install**, because Android always asks before installing an app from outside the Play Store. The website updates itself the same way through its service worker. **Settings → Updates → Check for updates** checks straight away.

**Signing.** Android only installs an update signed with the same key as the installed version, so the key is kept in the repo (`android/app/language-app-release.p12`, password `language-app-sideload`) and every build uses it. Anyone with the repo could sign an APK with it. To use a private key instead, add repository secrets `ANDROID_KEYSTORE_BASE64` (base64 of a `.p12`) and `ANDROID_KEYSTORE_PASSWORD`; switching keys means uninstalling the old app once.

Microphone: the app asks for permission the first time someone records.

## Development

```bash
npm ci
npm run dev          # website against the real Supabase project
npm run dev:memory   # website with an in-browser fake server (no accounts needed)
npm run typecheck
npm test             # unit tests: study plan, spaced repetition, audio lesson schedule, quiz, roles, invites, prompt ids
npm run build:e2e && npm run e2e   # both flows in an emulated Pixel 7 with a fake microphone
npm run build        # website → dist/
npm run build:app    # Android web assets → android/
```

- `src/domain/`: the study-plan engine (`plan.ts`), spaced repetition (`srs.ts`), audio lesson schedule (`audioLesson.ts`), quizzes, roles, invite codes. Pure and unit-tested.
- `src/content/prompts.ts`: the prompt library. **Prompt ids are stable**: entries and goals point at them. Add prompts freely and fix wording, but never change or remove an id (a test checks against `tests/unit/prompt-ids.txt`).
- `src/content/goals.ts`: ready-made goals.
- `src/api/`: the data layer, `supabase.ts` (real) and `memory.ts` (in-browser fake for tests).
- `src/ui/`: screens (hash routing, so links work on GitHub Pages and inside the APK).
- `supabase/migrations/`: schema, access rules and functions. `supabase/tests/rls.sql` runs the access-rule checks in a transaction that's rolled back.
- `npm run icons` and `node scripts/make-android-assets.cjs` re-render the icons from `public/icons/icon.svg`.

### Cloud development environment

Claude Code cloud sessions for this repo use the **language-app** environment: network access to the Supabase project and package registries, and a setup script that runs `npm ci`. Database changes are applied through the Supabase Management API with a token saved as a network secret on that environment (never in the repo).

## Later

- Phase 2: suggested sentences built from the words a teacher has recorded (an Edge Function calling Claude; suggestions arrive as drafts for the teacher to approve).
- Reminders, offline practice, a session log with comments.

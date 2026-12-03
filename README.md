# Language App

Learn a niche language or dialect from someone you know, or build an open library for it together.

- **Private circles.** A teacher and a student (or a few) who know each other in real life. They agree on a **shared goal**, like *“Talk with Aaji when we visit for Diwali, by 31 Dec”*. The app turns the goal into a **daily study plan** for the student, and tells the teacher **what to record next** so the student never runs out of words.
- **Open projects.** An open-source library for a language or dialect. Anyone can listen and learn without an account. Anyone who joins can add words. A **maintainer reviews** each addition before everyone sees it, and can promote **trusted contributors** whose additions go live straight away. Words are shared under **CC BY-SA 4.0**.
- **Every language belongs to the account that created it.** Two people teaching different dialects of Konkani each get their own space; nothing is mixed.
- **From private to open.** A teacher can share chosen words (with recordings) from their private circle with an open project. They arrive there as copies, waiting for review; the circle stays private.

Website: `https://davidcowburn111.github.io/language-app/` (once the repo is public, see below) · Android app: the APK on the [latest release](../../releases/latest).

## How it works

**Teachers** work through a built-in library of about 350 everyday words, phrases and sentences (greetings, family, food, numbers, directions, feelings, festivals…). For each one they say it in their language, record it, and optionally write it, romanize it and add notes. They can add their own words too.

**Students** get a plan: each study day, a few new words (listen, then say them), then spaced-repetition practice on new and earlier words, and quizzes. The plan is recomputed every day from the goal, the target date, which words are recorded, the student's study days and minutes per day, and how they've been doing. Missed days are spread over the days left; if the goal no longer fits, it says so and suggests a later date.

**Roles** are per space: *teacher / student* in private circles, *maintainer / trusted contributor / contributor* in open projects. The database enforces them with row-level security ([`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql)); [`supabase/tests/rls.sql`](supabase/tests/rls.sql) checks 62 rules against the live database.

**Joining a private circle** needs an invite from a teacher: an 8-character code, a link, or a QR code to scan in person. Codes last 14 days and can be revoked.

## Sharing it with people: make the repo public

On GitHub's free plan, GitHub Pages (the website) only works for **public** repositories, and the APK download on the release page is only visible to people who can see the repo. While the repo is private:

- the **Deploy website** workflow is skipped (it shows as skipped, not failed);
- the APK is built for every push and attached to a release that only you can download (signed in to GitHub).

To share: **Settings → General → Danger zone → Change visibility → Public**, then **Settings → Pages → Source: GitHub Actions**, and push again (or run the workflow). No personal data is in the repo: accounts, words and recordings live in Supabase. The repo does contain the app's public Supabase key (meant to be public, protected by the access rules) and the Android signing key (see below).

## Supabase (one-time setup in the dashboard)

Project: **language-app** (`unjpjrbbjfnqnquzfvyy`).

1. **Email links** (already set): **Authentication → URL Configuration** has **Site URL** `https://davidcowburn111.github.io/language-app/`, and **Redirect URLs** `https://davidcowburn111.github.io/language-app/**` and `languageapp://auth`. Confirmation and password-reset links opened on a phone with the Android app go straight back into the app, signed in; otherwise they open the website. (Without these, Supabase sends people to `http://localhost:3000`.)
2. **Email sending for other people:** Supabase's built-in email only sends to members of your Supabase organization, a few emails per hour. Other people can't confirm new accounts or reset passwords until you either:
   - set up custom SMTP in **Authentication → Emails → SMTP Settings** (for example [Resend's free plan](https://resend.com/docs/send-with-supabase-smtp)), or
   - turn off **Confirm email** under **Authentication → Sign In / Providers**. That's simpler, but anyone could then sign up with an address they don't own.

Free Supabase projects pause after a week without activity. The **Keep the database awake** workflow pings the project twice a week; scheduled workflows only run from the default branch, so it starts once this code is on `main`.

## Android app

Every push to `main` (and the development branch) builds a signed APK and publishes it as the latest release. On the phone: download `language-app.apk`, open it and allow installing from the browser if Android asks. New versions install over the old one.

**Signing.** Android only installs an update signed with the same key as the installed version, so the key is kept in the repo (`android/app/language-app-release.p12`, password `language-app-sideload`) and every build uses it. Anyone with the repo could sign an APK with it. To use a private key instead, add repository secrets `ANDROID_KEYSTORE_BASE64` (base64 of a `.p12`) and `ANDROID_KEYSTORE_PASSWORD`; switching keys means uninstalling the old app once.

Microphone: the app asks for permission the first time someone records.

## Development

```bash
npm ci
npm run dev          # website against the real Supabase project
npm run dev:memory   # website with an in-browser fake server (no accounts needed)
npm run typecheck
npm test             # unit tests: study plan, spaced repetition, quiz, roles, invites, prompt ids
npm run build:e2e && npm run e2e   # both flows in an emulated Pixel 7 with a fake microphone
npm run build        # website → dist/
npm run build:app    # Android web assets → android/
```

- `src/domain/`: the study-plan engine (`plan.ts`), spaced repetition (`srs.ts`), quizzes, roles, invite codes. Pure and unit-tested.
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

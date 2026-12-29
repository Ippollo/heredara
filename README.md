# Heredara

Heredara is a voice-first journal. You record an entry (or type one), and it transcribes
and analyzes it. Over time you get insights about your own writing, a text Mentor you can
talk to about your journal, and an optional legacy portal where people you choose can
read your entries.

<!-- screenshot: Record screen -->
<!-- screenshot: Journal view with an analyzed entry -->
<!-- screenshot: Mentor chat -->

## Status

Heredara is a personal project, provided as is. It runs in production for its author, and
the code is shared so others can read it, learn from it or host their own copy. There is
no support commitment, and issues and pull requests may not get a reply. It is released
under the [MIT license](LICENSE).

## Features

- **Record or type.** Audio recordings are uploaded, then transcribed. Text entries skip
  transcription. A prompt picker offers writing prompts.
- **AI analysis.** Each entry gets a title, mood, tags and insights. The transcript is
  saved before the analysis runs, and if the analysis fails you can retry it.
- **Journal.** Browse, filter and search your entries, edit them, and play back the audio.
- **Insights.** A profile built from your entries: life themes, core values, key people
  and suggested prompts.
- **Mentor.** A text chat that knows your journal and can recall older entries.
- **Memory Scape (optional).** Image generation for an entry. It is off by default, behind
  a Remote Config flag that the server also checks.
- **Legacy portal (optional).** You add recipients in Settings > Legacy. Each gets a link
  and a key to read your entries and chat with a clone of your writing voice, without
  signing in. It works but is not being extended.
- **Export, app lock, account deletion.** Export your journal, lock the app with a
  passcode, and delete your account and all its data from Settings.
- **Per-user AI limits.** Daily caps on AI calls per user, adjustable without a deploy.

## Architecture

- **Frontend:** a React 19 single-page app built with Vite and Tailwind CSS 4, with
  custom history-based routing (no React Router) and lazy-loaded views.
- **Backend:** Firebase Auth (email/password and Google), Firestore, Cloud Storage, Cloud
  Functions and Remote Config.
- **AI:** all AI work goes through one callable Cloud Function, `processAIRequest`, which
  routes to handlers for transcription, analysis, Mentor chat, search and images. The
  functions call Gemini on Vertex AI as the function's service account. No AI API key is
  used, and none ships to the browser.
- **App Check:** `processAIRequest` requires a reCAPTCHA Enterprise App Check token and a
  signed-in user.
- **Other functions:** the legacy portal API, background triggers that keep the profile
  and the Mentor's memory up to date, and account deletion.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes the code layout in more detail, and
[docs/DATA-MODEL.md](docs/DATA-MODEL.md) the stored data.

## Privacy model

Heredara has **no client-side encryption**. Entries, audio and images are stored as
written, in the user's own Firestore and Storage paths, protected by sign-in and security
rules (deny by default, owner-only access). Firebase encrypts its disks, but whoever runs
the Firebase project can technically read the stored data.

The optional 4-digit passcode is only an app lock. It hides the app behind a lock screen,
and locks it again after 5 minutes idle. It encrypts nothing.

AI processing runs on Vertex AI with service-account auth, and the data is not used to train
models. Request caching is turned off on the hosted project. This is not zero data retention:
on standard Google Cloud terms, Google may keep requests its abuse checks flag for up to 90
days. The plain-language version is in [SECURITY.md](SECURITY.md).

## AI usage limits

Each user has daily caps on AI calls (transcription, analysis, Mentor messages, search,
insights, images, portal chat) and a monthly cap on images. The defaults are in
`functions/src/usageLimits.ts`, and the `ai_usage_limits` Remote Config parameter
overrides them. See [docs/ai-usage-limits.md](docs/ai-usage-limits.md) for the design and
[docs/SETUP.md](docs/SETUP.md) for how to set it.

## Quick start

To run your own copy you need your own Firebase project (Blaze plan) with Vertex AI
enabled. [docs/SETUP.md](docs/SETUP.md) walks through it step by step. Once the project
exists:

```bash
npm install --ignore-scripts
(cd functions && npm install --ignore-scripts)
cp .env.example .env.local              # fill in your Firebase web config
cp functions/.env.example functions/.env
npm run dev                             # http://localhost:5173
```

Only public, `VITE_`-prefixed values belong in `.env.local`. Never put an AI provider
key there: the build fails if a credential reaches the bundle.

## Scripts

Run from the repo root.

| Command                 | What it does                              |
| ----------------------- | ----------------------------------------- |
| `npm run dev`           | Vite dev server on http://localhost:5173  |
| `npm run build`         | Production build to `dist/`               |
| `npm run preview`       | Preview the production build locally      |
| `npm run typecheck`     | Type-check the app with `tsc --noEmit`    |
| `npm run lint`          | ESLint, with warnings treated as failures |
| `npm run format`        | Format the code with Prettier             |
| `npm run format:check`  | Check formatting without writing          |
| `npm run test`          | Vitest in watch mode                      |
| `npm run test -- --run` | Run the tests once                        |

In `functions/`, `npm run build` compiles the functions. Do not run `npm run deploy`
there, because it runs live prompt tests. Deploy from the repo root (see
[docs/SETUP.md](docs/SETUP.md)).

## Testing

Tests use Vitest with jsdom and live under `test/`, mirroring the source layout. They
cover hooks, services, utilities and the Cloud Functions handlers (with the Firebase
Admin SDK mocked), plus checks on the `index.html` Content-Security-Policy and the
`secretGuard` build plugin. They need no Firebase project or network access.

```bash
npm run test -- --run                   # everything, once
npm run test -- --run test/services     # one directory
npm run test -- --coverage              # coverage report in coverage/
```

CI (`.github/workflows/ci.yml`) runs the type check, lint, the functions type check, the
tests and the build, using placeholder Firebase values.

## Security

Read [SECURITY.md](SECURITY.md) for what is and is not protected. In July 2026 a Gemini
API key leaked through the client bundle and the Google Cloud project was suspended. The
write-up is in
[docs/incident-2026-07-20-key-exposure.md](docs/incident-2026-07-20-key-exposure.md).
The rules that came out of it still apply:

- No provider key in client code, and nothing secret in Vite's `define`.
- `vite-plugins/secretGuard.ts` fails `npm run build` if a credential reaches the bundle.
- AI runs on Vertex AI with service-account auth. The Gemini Developer API stays disabled.
- Server secrets live in Secret Manager, never in `functions/.env`.

## License

[MIT](LICENSE). Copyright (c) 2026 Chris Ippolito.

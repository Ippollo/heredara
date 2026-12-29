# AGENTS.md

Guidance for any AI coding agent working in this repository. `CLAUDE.md` and `GEMINI.md` are one-line pointers to this file.

**Heredara** is a journaling app that combines audio recording, AI analysis, a text-based mentor and a legacy portal to preserve personal stories. It is a React and Vite single-page app on Firebase (Auth, Firestore, Storage, Hosting), with Cloud Functions for all AI work.

## Security rules (from the 2026-07-20 key-exposure incident)

A Gemini API key leaked through the client bundle and got the GCP project suspended.
The incident is closed (2026-11-07); see
[docs/incident-2026-07-20-key-exposure.md](docs/incident-2026-07-20-key-exposure.md).
These rules stay in force:

- **No provider key in client code.** Nothing in `components/`, `hooks/`, `services/`
  or `contexts/` may reference an AI or third-party API key. AI and third-party calls go
  through the `processAIRequest` Cloud Function.
- **Nothing secret in `define`** in `vite.config.ts`, and no `loadEnv`. Client config
  uses `VITE_`-prefixed variables via `import.meta.env`. The `secretGuard` plugin fails
  `npm run build` if a credential reaches the bundle; don't weaken or bypass it.
- **AI runs on Vertex AI** with service-account auth, with request caching turned off. Don't
  call this "zero data retention": on standard Google Cloud terms, Google may keep requests
  its abuse checks flag for up to 90 days (`public/privacy.html` says so). The Gemini
  Developer API (`generativelanguage.googleapis.com`) is disabled on the project, and no
  Gemini API key exists. Don't create one without restricting it by referrer and API.
- **Server secrets** live in Secret Manager via `defineSecret`. The only one is
  `GEMINI_API_KEY`, which holds the placeholder `unused-vertex-mode`. (`ELEVENLABS_API_KEY`
  was deleted on 2026-11-15 with the voice features.) Never put keys in `functions/.env`,
  because `firebase deploy` uploads it as plain environment variables.
- **Feature flags fail closed.** A flag that gates a paid or risky feature defaults to
  off, and the server enforces it as well as the UI. (The voice cloning and mentor voice
  flags were removed with those features on 2026-11-15.) The AI allowlist switch
  `feature_ai_allowlist_enforced` defaults to on (enforced); only an explicit false
  turns it off.
- **Deploy from the repo root** with `npm run build` then `firebase deploy`. Never use
  `npm run deploy` inside `functions/`: it runs live prompt tests.

## Don't break these

- **Deploying updates the live app.** Ask the owner before running `firebase deploy`.
- **The live app holds real people's journals.** Ask the owner before running anything that changes or deletes stored user data.
- **Account deletion must stay complete.** Add any new per-user collection or Storage path to `deleteAllUserData` in `functions/accountDeletion.ts`.
- **Entry deletion too.** Add any new per-entry file to `entryFilePaths` in `functions/entryFileCleanup.ts`.
- **Crisis guidance comes first.** Keep the block from `functions/src/chatSafety.ts` in every chat prompt, before any journal text.
- **Never overwrite old encrypted entries.** They are shown as unreadable and left alone.
- **`aiUsage`, `mentorMemory` and `aiAccess` are server-only.** Clients may read them but never write them.
- **Every metered AI action needs a group** in `ACTION_GROUPS` (`functions/src/usageLimits.ts`), or it is refused.
- **Grant AI access before deploying** with the allowlist on: the owner and testers first, with `functions/scripts/grant-ai-access.ts`.
- **Keep `cleanupUserData` a v1 trigger.**
- **Wrap every lazy view import in `loadView`** (`services/loadView.ts`), so open tabs survive a deploy.
- **Leave `build.sourcemap` unset**, or source maps get deployed.
- **Don't extend the legacy portal** or clone chat. They are kept working only.
- **Don't log personal information.** Sentry reports leave it out, and the sign-up log holds the uid only.

## How to write code here

- **Test what matters.** Add tests for a new feature's critical paths and for business logic. Skip purely visual components. Coverage is a signal, not a target.
- **Avoid new `any` types.** Use `unknown` when a type can't be known. If `any` is needed, say why in a comment.
- **Comment on why, not what.**
- **Style with Tailwind CSS 4**, using its current class names (`shrink-0`, not `flex-shrink-0`).
- **Use React Context for shared state.** Don't add a state library.
- **Keep outside services behind `services/`.** Components don't call Firestore, Storage or the AI function directly.
- **Never leave the user stuck.** Show progress during AI calls. On an error, say in plain words what happened and what to do next, with a retry where one can help.
- **Confirm before deleting.** Anything a user can't undo needs a confirmation step.
- **Keep the main flows usable by keyboard and screen reader.**
- **Think before adding a dependency.** Check its size and upkeep, and load heavy ones lazily.

## Where things live

| Path                                 | What it holds                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `components/`, `contexts/`, `hooks/` | React UI by feature, global state, shared hooks                                             |
| `services/`                          | Firestore, AI calls, sign-in, app lock, export                                              |
| `functions/`                         | Cloud Functions: `index.ts` routes to `handlers/`; limits, access and prompts are in `src/` |
| `firestore.rules`, `storage.rules`   | Who can read and write what                                                                 |
| `vite-plugins/`                      | Build plugins, including `secretGuard`                                                      |
| `test/`                              | Vitest tests, mirroring the source layout                                                   |

## Which doc to read

| Task                                                 | Read                                               |
| ---------------------------------------------------- | -------------------------------------------------- |
| Change how something works, or find where it lives   | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)       |
| Read or change stored data                           | [docs/DATA-MODEL.md](docs/DATA-MODEL.md)           |
| Environment variables, secrets, Sentry, self-hosting | [docs/SETUP.md](docs/SETUP.md)                     |
| AI caps and cost records                             | [docs/ai-usage-limits.md](docs/ai-usage-limits.md) |
| Who gets AI, and the sign-up alert                   | [docs/ai-access.md](docs/ai-access.md)             |

## Commands

```bash
npm run dev                             # dev server on http://localhost:5173
npm run typecheck && npm run lint       # CI runs both
npm run test -- --run                   # all tests once
npm run format                          # Prettier
npm run build                           # production build to dist/
firebase emulators:start --only hosting # try the built site locally on port 5000
firebase functions:log -n 50            # recent function logs
```

In `functions/`, run `npm run lint` and `npm run typecheck` as well. The other scripts are in the [README](README.md#scripts).

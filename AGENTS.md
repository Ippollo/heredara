# AGENTS.md

Guidance for any AI coding agent working in this repository. `CLAUDE.md` and `GEMINI.md` are one-line pointers to this file.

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

## Project Overview

**Heredara** is a React-based journaling application that combines audio recording, AI-powered analysis, and a text-based mentor and legacy portal to preserve personal narratives and family stories. It features a full-stack architecture with a frontend React SPA, Firebase backend (Firestore, Storage, Auth, Functions), and Cloud Functions for AI processing.

## Common Development Commands

### Running the Application

```bash
npm run dev                    # Start Vite dev server (runs on http://localhost:5173)
npm run build                  # Production build to dist/
npm run preview                # Preview production build locally
```

### Testing

```bash
npm run test                   # Run Vitest suite with watch mode
npm run test -- --run          # Run tests once (CI mode)
npm run test -- --coverage     # Generate coverage report (HTML in coverage/)
npm run test -- test/services  # Run specific directory tests
```

### Code Quality

```bash
npm run typecheck              # Type-check the app with tsc --noEmit
npm run lint                   # ESLint the app (in functions/: npm run lint, npm run typecheck)
npm run format                 # Format all code with Prettier
npm run format:check           # Check formatting without writing
```

### Firebase & Deployment

```bash
firebase deploy                # Deploy functions, rules, and hosting
firebase emulate:hosting       # Test hosting locally on port 5000
firebase functions:log -n 50   # View recent Cloud Function logs
```

## Architecture Overview

### Frontend Structure

- **`components/`** - React UI components organized by feature
    - Main views: `HomeDashboard` (the Record screen, with `PromptPicker`), `JournalView`, `InsightsView`, `MentorChat`
    - Shared: `Recorder` (audio/text input), `EntryCard` (entry display), `EntryList`, `FilterBar`
    - Subdirectories: `settings/` (incl. the Legacy tab), `voice-profile/`, `mentor/`, `legacy/` (recipient setup `ConfigSection`, shown in Settings, plus the recipient portal and clone chat), `onboarding/`, `recorder-modes/`

- **`contexts/`** - React Context API for global state
    - `JournalContext.tsx` - Central hub: entries, voice settings, caches, AI processing state
    - `AuthContext.tsx` - Firebase authentication state
    - `ThemeContext.tsx` - UI appearance preferences

- **`hooks/`** - Custom React hooks
    - `useSecurity.ts` - App lock: 4-digit passcode (salt + validator hash in the profile), no encryption; "Forgot passcode?" on the lock screen re-authenticates (`reauthenticateCurrentUser` in `authService.ts`) and then clears it (`resetPasscodeAfterReauth`); `useIdleLock.ts` locks after 5 minutes idle, never during a recording or save
    - `useAudioRecorder.ts` - Media input handling
    - `useMentorChat.ts`, `useLegacyCloneChat.ts` - Text-based AI conversation features (Mentor, and the legacy portal clone chat via `legacyPublicApi`)
    - `useTimeBasedCache.ts` - localStorage cache with TTL

- **`services/`** - Business logic and external integrations
    - `dbService.ts` - Firestore CRUD and media storage (entries stored plain; old encrypted documents are shown as unreadable and never overwritten)
    - `geminiService.ts` - Google Gemini AI integration (lazy-loaded)
    - `appLock.ts` - Passcode salt and validator (the lock check); `activityTracker.ts` - recordings and saves in progress, for the auto-lock
    - `firebaseConfig.ts` - Firebase initialization with all services
    - `authService.ts` - email/password and Google sign-in, reset, re-authentication. An email sign-up is sent a verification link (not awaited). Nothing is blocked for an unconfirmed address; `ConfirmEmailBanner` on Home offers a resend and rechecks on focus. `?signup=1` opens Create Account at the signed-out gate (`App.tsx`)
    - `legacyService.ts`
    - `accountService.ts` - Delete Account: calls the `deleteAccount` callable, then clears this device (localStorage keys with the uid, recording backups, Firestore offline cache) and reloads signed out
    - `exportService.ts`, `pdfService.ts` - Journal export functionality

### Backend Architecture

- **Firebase Firestore** - Primary data store
    - Collections: `/users/{userId}` (profile and settings fields), `/users/{userId}/entries/`, `/user_profiles/{userId}` (coreProfile only)
    - Security rules enforce user-only access
    - Offline persistence enabled for resilience

- **Firebase Storage** - Media hosting (audio and images under `users/{userId}/`, stored as uploaded)

- **Cloud Functions** (`functions/index.ts`)
    - Single `processAIRequest()` callable function routes to modular handlers
    - Handlers: `entryHandlers.ts` (`transcribeEntry`, `analyzeTranscript`, `analyzeEntry`), `imageHandlers.ts` (Memory Scape, Gemini image models), `analysisHandlers.ts` (Biographer), `mentorHandlers.ts` (chat), `searchHandlers.ts` (semantic search)
    - 540-second timeout, 4GB memory for long audio processing
    - Crisis guidance for the Mentor and the legacy clone chat, and the fixed message for a blocked or empty reply, live in `functions/src/chatSafety.ts`. Keep the block in every chat prompt, before any journal text
    - Requires App Check token for security
    - Usage limits (`functions/src/usageLimits.ts`, design in `docs/ai-usage-limits.md`): each action maps to a group in `ACTION_GROUPS` and is checked and counted in one transaction on `users/{uid}/aiUsage` before its handler runs (refunded if it throws). Caps are per UTC day (images also monthly); the Remote Config JSON `ai_usage_limits` overrides them, and 0 turns a group off
    - At a cap the call fails with `resource-exhausted` (details: group, cap, period, `resetsAt`); a failed check refuses the call. `getUsage` returns counts and caps and is not counted. The `onEntryChange` rebuild skips silently at its `profileRebuild` cap
    - AI is invite-only (`functions/src/aiAccess.ts`, `docs/ai-access.md`): only users with `users/{uid}/aiAccess/status` `granted: true` get any AI, while the Remote Config switch `feature_ai_allowlist_enforced` is on (default; anything but an explicit false, or a Remote Config failure, means on). A waitlisted metered call fails with `permission-denied` (details `{ reason: 'ai-waitlist' }`) before it is counted; `getUsage` and `getAiAccess` (`{ allowed, enforced }`, uncounted) stay open. `onEntryChange` skips memory and rebuild silently; portal chat answers 403 when the owner is waitlisted. Grant with `functions/scripts/grant-ai-access.ts`, and grant the owner and testers before deploying
    - Other functions: `legacyPortalApi` (public portal API, `legacyPublicApi.ts`), `onLegacyConfigChange` (keeps `legacyPortalIndex` in sync, `legacyPortalIndexSync.ts`), `onEntryChange` (background core-profile refresh, and the entry's Mentor memory embedding in `users/{uid}/mentorMemory`), `onEntryDeleted` (removes a deleted entry's audio, images and thumbnails from Storage, `entryFileCleanup.ts`; a new per-entry file must be added to its `entryFilePaths`), and in `accountDeletion.ts`: `deleteAccount` (callable, see Account deletion below) and `cleanupUserData` (v1 Auth onDelete trigger; keep it v1). `logNewSignUp` (`signUpLog.ts`, v1 Auth onCreate trigger) logs `[SignUp] New account` with the uid only; a Google Cloud log alert matches that text and emails the operator (`docs/ai-access.md`)

### Key Data Flow Patterns

**Entry Creation Pipeline:**

1. User records audio/text in `Recorder` component
2. `JournalContext.processNewEntry()` (`services/entryProcessor.ts`) saves the temporary entry; for a recording this first save uploads the audio to `users/{uid}/audio/{entryId}`
3. A recording is processed in two `processAIRequest` actions, after the upload has finished: `transcribeEntry` (only the entry id is sent; the function builds the Storage path from the token uid, passes Vertex a `gs://` URI, and returns plain text), then `analyzeTranscript` (the transcript text in, title/summary/mood/tags/insights out). The transcript is shown and saved between the two. If the analysis fails the transcript stays, and Try again (`retryFailedEntry`) only re-runs the analysis. When entries are waiting (such as those recorded before AI access was granted), `EntryBacklogBanner` on Home processes them all in one run (`services/entryBacklog.ts`, `hooks/useEntryBacklog.ts`), oldest first, and stops at a usage limit; `entryRetryTracker.ts` keeps a card and the run from processing one entry twice. No audio is ever sent in a request
4. A text entry is analyzed in one step with `analyzeEntry` (which still accepts inline audio from app versions released before the split)
5. Final entry saved with AI metadata; the `onEntryChange` Cloud Function trigger then refreshes the core profile (skips entries still processing or failed; rebuilds only if there is no profile, the usable entry count moved by 2 or more, or the profile is over 24 hours old). The client does not rebuild it automatically: Insights re-reads the stored profile when opened, and its refresh button is a manual rebuild

**Privacy model (no client-side encryption):**

- Entries, audio and images are stored plain in the user's own Firestore/Storage paths, protected by sign-in and security rules
- The optional passcode only locks the UI (validator check, no key derivation); it encrypts nothing
- Earlier versions encrypted entries client-side; that was removed in 2026-11

**State Management:**

- `JournalContext` holds: entries list, voice settings, processing state, multiple caches
- Time-based caches in localStorage for biographer responses, life themes, gallery images
- Session-level React state for expensive computations to avoid re-fetching

### Code Organization Patterns

**Component Patterns:**

- Entry display via `EntryCard.tsx` (large, feature-rich: audio playback, image gallery, edit/delete, memory scape)
- View routing via `AppRoutes.tsx` (custom history-based routing, no React Router)
- Lazy-loaded view components with Suspense fallback to reduce bundle size. Wrap each import in `loadView` (`services/loadView.ts`): a deploy removes the old build files, so a tab opened before it reloads once to get the new version, after any recording, save or entry processing has finished
- Modal/overlay components: `SettingsModal`, `AuthModal`, `VoiceProfileModal`, `OnboardingTour`

**Service Layer:**

- Each service exports functions, not classes; keeps bundle small
- Lazy imports for heavy modules (e.g., `geminiService`)
- Centralized error handling via `loggingService` (Sentry integration)

**Hooks Pattern:**

- Custom hooks abstract media input, the app lock, caching, and AI features
- Hooks integrate closely with `JournalContext` for shared state

## Testing Setup

- **Framework:** Vitest with jsdom
- **Test files:** `/test/` directory mirrors src structure
- **Setup file:** `test/setup.ts` provides polyfills (Web Crypto, MediaRecorder, localStorage)
- **Coverage:** Focused on hooks, services, and utilities (not full component coverage)
- **Running tests:**
    - `npm run test` watches for changes
    - `npm run test -- --run` for CI/CD
    - `npm run test -- --coverage` generates HTML report

## Environment Configuration

- `.env.local` (untracked) - client config: `VITE_FIREBASE_API_KEY`, `_AUTH_DOMAIN`, `_PROJECT_ID`, `_STORAGE_BUCKET`, `_APP_ID` (all `VITE_FIREBASE_`-prefixed), `VITE_RECAPTCHA_SITE_KEY`, optional `VITE_SENTRY_DSN`. Read in `services/firebaseConfig.ts` (throws a clear error if one is missing) and filled into the `index.html` CSP (`%VITE_FIREBASE_PROJECT_ID%`, `%VITE_FIREBASE_STORAGE_BUCKET%`, and the sign-in domain by `vite-plugins/authDomainCsp.ts`) and the dev proxy by Vite. `_AUTH_DOMAIN` should be a sign-in-only subdomain, not the app's domain: Android can open the app's domain in the installed app and strand a Google sign-in (`docs/SETUP.md` section 10). Public values only; never secrets. CI uses placeholders (`.github/workflows/ci.yml`)
- `.env.example` - template for the above
- `functions/.env` (untracked) - non-secret function config only, deployed as plain env vars: `VERTEX_AI_ENABLED`, `PROTECTED_UIDS` (comma-separated; empty protects nothing), `ALLOWED_ORIGINS` (extra legacy-portal origins; the project's `web.app` and `firebaseapp.com` origins come from `GCLOUD_PROJECT`). Template: `functions/.env.example`
- `GEMINI_API_KEY` - Cloud Function secret (Secret Manager), see Security rules
- The Firebase web config (apiKey, projectId, etc.) is frontend-safe, but lives in env, not in code. `secretGuard` allowlists the `VITE_FIREBASE_API_KEY` value (an `AIza` browser key) by exact value from the resolved env, nothing else
- `.env.sentry-build-plugin` (untracked, optional) - `SENTRY_AUTH_TOKEN` (a Sentry org token) and `SENTRY_PROJECT`, read only by the build: `vite.config.ts` adds `sentryVitePlugin` (`@sentry/bundler-plugins`) when this file or a `SENTRY_AUTH_TOKEN` env var exists, which uploads hidden source maps under a release named for the git commit and deletes them from `dist/`. Leave `build.sourcemap` unset, or the maps stay in `dist/` and get deployed. Never put the token in a `VITE_` variable or `define`; `secretGuard` fails the build on a Sentry token in the bundle. The `index.html` CSP allows only Sentry's US ingest host
- Self-hosting steps: `docs/SETUP.md`

## Build and Deployment

- **Bundler:** Vite 8 with React 19
- **Styling:** Tailwind CSS 4 (via Vite plugin)
- **Output:** `/dist/` directory (SPA with index.html fallback)
- **Code Splitting:** Manual chunks for firebase and icons to optimize load times
- **Deployment:** Firebase Hosting + Cloud Functions
    - `firebase deploy` deploys everything (hosting, functions, Firestore/Storage rules)
    - Rewrite rules: `/api/legacy/*` → `legacyPortalApi` function; all others → `/index.html`, except `/assets/**`, where a missing file is a 404

## Key Dependencies and Libraries

- **React 19** - UI framework with Fast Refresh
- **Vite 8** - Build tool and dev server
- **Tailwind CSS 4** - Styling with JIT compilation
- **Firebase 12** - Auth, Firestore, Storage, Functions, Remote Config
- **@google/genai** - Gemini AI client, used only in `functions/` (supports both API key and Vertex AI); not a client dependency
- **Framer Motion** - Smooth animations and transitions
- **Lucide React** - Icon library
- **Testing Library** + **Vitest** - Testing framework and utilities

## Important Architectural Decisions

1. **Monolithic Frontend + Serverless Backend:** React SPA for UI; Cloud Functions for compute-heavy AI tasks (transcription, image generation, analysis)
2. **App Lock, Not Encryption:** The passcode only locks the app; data is protected by Firebase Auth and security rules, not by client-side encryption
3. **Lazy Loading & Code Splitting:** Heavy modules (AI services, view components) loaded only when needed
4. **No Traditional Router:** Custom history-based view routing keeps bundle minimal
5. **Legacy Portal Tucked Away:** The portal and clone chat work but are not extended. Legacy is not in the main navigation; owners set up recipients in Settings > Legacy, and the old training scenarios are a fixed "Legacy" category in the prompt picker (answered as normal entries). **Legacy Portal Separation:** Unauthenticated public API (`legacyPublicApi.ts`) allows recipients to access shared journals without Firebase auth
6. **Remote-Configurable AI:** Model selection and feature flags via Firebase Remote Config for A/B testing and gradual rollouts
7. **Modular Cloud Functions:** Single `processAIRequest()` callable routes to feature-specific handlers for maintainability

## Firestore Schema Reference

```
/users/{userId}/entries/{entryId}
  ├── transcription, title, mood, tags, insights (string, string, enum, array, array)
  ├── createdAt, duration, inputType (timestamp, number, enum)
  ├── (old docs may still hold a location object; it is no longer written or read)
  ├── (old docs may still hold refinedTranscription; it is no longer written or read, and saves leave it in place)
  ├── metadata (object with hasSnapshot, hasGeneratedImage flags)
  └── thumbSnapshot, thumbArt (booleans: a ~400px Gallery thumbnail is stored at users/{uid}/images/{id}_{type}_thumb; set only when that image's save or the Gallery backfill uploaded it)

/users/{userId}/identityImages/{id}  (the profile photo for image generation; see selectProfilePhoto in dbService)
  └── expression, storagePath, createdAt (old docs may hold several photos tagged joyful/neutral/thoughtful/serious; the newest neutral one is used, else the newest, and the rest stay untouched)

/users/{userId}/aiUsage/{YYYY-MM-DD}  (server only, functions/src/usageLimits.ts: AI usage counters per UTC day; clients can read, not write)
  ├── transcribe, analyze, mentor, search, insight, image, portalChat, profileRebuild (numbers), updatedAt, expireAt (90 days after the day, for an optional TTL policy)
  └── m-{YYYY-MM} doc: the monthly counts (image)
  └── cost map (server only, functions/src/usageCost.ts): cost.{feature}.{modelKey}.{metric} counters (calls, inputTokens, outputTokens, thinkingTokens, inputAudioTokens, images, ...) of what each model call used. Numbers only, no content. Read by functions/scripts/ai-cost-report.ts; the limit code ignores it

/users/{userId}/aiAccess/status  (server only, functions/src/aiAccess.ts: the AI allowlist grant; clients can read, not write; written by functions/scripts/grant-ai-access.ts)
  └── granted (boolean; only true counts), grantedAt, note (optional), revokedAt (set on revoke)

/users/{userId}/mentorMemory/{entryId}  (server only, functions/handlers/mentorMemory.ts: Mentor recall of older entries)
  ├── embedding (256 numbers, not indexed), textHash, model, dims, updatedAt (no entry text)
  └── _state doc: when the backfill of existing entries last completed

/users/{userId}  (profile document; settings are fields on it)
  ├── voiceSettings (authorName, firstName, lastName; old docs may still hold removed voice fields, which are ignored)
  ├── (old docs may still hold processingSettings.alwaysRefine and legacyConfig.transcriptPreference; both are ignored)
  ├── writingVoiceProfile, legacyConfig (objects)
  ├── profilePhotoRemovedAt (number; identity photos created before it are ignored)
  ├── security (salt, validator hash for passcode)
  └── onboardingCompleted (boolean)

/user_profiles/{userId}
  └── coreProfile (object; see `CoreProfile` in types.ts)
        ├── lifeThemes, coreValues, keyPeople, pillars, suggestedPrompts, connections, values (arrays)
        ├── writingStyle, emotionalBaseline, sentimentTrend (strings)
        └── entryCount, lastAnalyzedAt, version (numbers)
```

## Security and Privacy

- **Firestore Security Rules:** Default deny-all; users can only access their own data (and can read but not write `aiUsage`, `mentorMemory` and `aiAccess`, which only the server writes)
- **Storage Rules:** Users can only read and write their own media paths
- **App Check:** ReCAPTCHA Enterprise protects Cloud Functions
- **App Lock:** Optional 4-digit passcode that hides the app behind a lock screen; it does not encrypt data
- **Account deletion:** Settings → Privacy & Data → Delete Account is the only data-deletion action (there is no local-only "delete data"). The user types DELETE and re-authenticates; the `deleteAccount` callable (App Check, signed in, `auth_time` under 5 minutes, uid only from the token) runs `deleteAllUserData(uid)` in `functions/accountDeletion.ts`, then deletes the Auth user. Order: Legacy portal access first (`legacyPortalIndex` docs with `ownerUid == uid`, `legacyAccessLinks` with `ownerUid == uid` or `uid == uid`, `legacy_access_logs` for the owner's indexed keys), then `recursiveDelete` of `users/{uid}` and `user_profiles/{uid}` (all subcollections), then Storage `users/{uid}/`. The `cleanupUserData` Auth trigger runs the same routine (console deletions, and a second pass). Both refuse the hard-coded `PROTECTED_UIDS`. `buildAndSaveCoreProfile` skips its save when the Auth user no longer exists, so a profile rebuild that was running can't recreate data. Any new per-user collection or Storage path must be added to `deleteAllUserData`.
- **No Logging of Sensitive Data:** Sentry integration excludes PII

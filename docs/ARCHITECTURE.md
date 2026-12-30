# Architecture

How Heredara is built: a React single-page app, Firebase for accounts, data and hosting, and Cloud Functions for all AI work. The rules for changing it are in [AGENTS.md](../AGENTS.md), the stored data is in [DATA-MODEL.md](DATA-MODEL.md), and configuration is in [SETUP.md](SETUP.md).

## Design decisions

1. **Single-page app plus serverless backend.** React handles the UI. Cloud Functions do the heavy AI work (transcription, image generation, analysis).
2. **App lock, not encryption.** The passcode only locks the app. Data is protected by Firebase Auth and security rules, not by client-side encryption.
3. **Lazy loading and code splitting.** Heavy modules (AI services, view components) load only when needed.
4. **No router library.** Custom history-based view routing keeps the bundle small.
5. **The legacy portal is tucked away.** The portal and clone chat work but are not extended. Legacy is not in the main navigation. Owners set up recipients in Settings > Legacy, and the old training scenarios are a fixed "Legacy" category in the prompt picker, answered as normal entries. Recipients reach shared journals through a separate public API (`functions/legacyPublicApi.ts`) that needs no Firebase sign-in.
6. **AI is configured remotely.** Models and feature flags come from Firebase Remote Config, for A/B tests and gradual rollouts.
7. **One AI function, many handlers.** `processAIRequest` routes to a handler per feature.

## Data flow

```
Recorder → entryProcessor → dbService → Firestore / Storage
                  ↓
   geminiService → processAIRequest (Cloud Function)
                  ↓
   handler → aiService (Vertex AI) → structured response
                  ↓
   JournalContext updates the UI
```

### Creating an entry

1. The user records audio or writes text in `Recorder`.
2. `processNewEntry()` in `JournalContext` (the work is in `services/entryProcessor.ts`) saves a temporary entry. For a recording, this first save uploads the audio to `users/{uid}/audio/{entryId}`.
3. A recording is then processed in two `processAIRequest` actions, after the upload has finished:
    - `transcribeEntry`: only the entry id is sent. The function builds the Storage path from the token uid, passes Vertex a `gs://` URI, and returns plain text.
    - `analyzeTranscript`: the transcript text goes in; title, summary, mood, tags and insights come out.

    The transcript is shown and saved between the two. If the analysis fails, the transcript stays, and Try again (`retryFailedEntry`) only re-runs the analysis. No audio is ever sent in a request.

4. A text entry is analyzed in one step with `analyzeEntry`, which still accepts inline audio from app versions released before the split.
5. The final entry is saved with its AI metadata. The `onEntryChange` trigger then refreshes the core profile (see below).

**Waiting entries.** When entries are waiting, such as those recorded before AI access was granted, `EntryBacklogBanner` on Home processes them all in one run (`services/entryBacklog.ts`, `hooks/useEntryBacklog.ts`). It goes oldest first and stops at a usage limit. `entryRetryTracker.ts` keeps a card and the run from processing one entry twice.

**Core profile refresh.** `onEntryChange` skips entries that are still processing or failed. It rebuilds only if there is no profile, the usable entry count moved by 2 or more, or the profile is over 24 hours old. The client does not rebuild it automatically: Insights re-reads the stored profile when opened, and its refresh button is a manual rebuild.

## Frontend

### Components (`components/`)

React UI, organized by feature.

```
App.tsx
├── AuthModal (sign-in)
├── LockScreen (app lock)
├── HomeDashboard (the Record screen)
│   ├── PromptPicker
│   └── Recorder (audio and text input)
├── JournalView
│   └── EntryList → EntryCard
├── MentorChat (text chat)
│   ├── MentorHeader
│   ├── MentorMessageList
│   ├── MentorInputArea
│   └── PinnedInsightsDrawer
├── InsightsView
└── SettingsModal
    ├── AccountTab
    ├── AppearanceTab
    ├── PrivacyDataTab
    ├── LegacyTab
    │   └── ConfigSection (recipient setup)
    └── AboutTab
```

| Subfolder         | What it holds                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `entry-card/`     | Parts of `EntryCard`                                                                          |
| `legacy/`         | Recipient setup (`ConfigSection`, shown in Settings), the recipient portal and the clone chat |
| `mentor/`         | Mentor chat parts                                                                             |
| `onboarding/`     | First-run tour parts                                                                          |
| `recorder-modes/` | Audio and text recorder UI                                                                    |
| `settings/`       | Settings tabs, including Legacy                                                               |
| `voice-profile/`  | Writing voice wizard                                                                          |

- `EntryCard.tsx` is large and does a lot: audio playback, image gallery, edit and delete, Memory Scape.
- `FilterBar` is shared by the entry views. Modals and overlays are `SettingsModal`, `AuthModal`, `VoiceProfileModal` and `OnboardingTour`.
- `AppRoutes.tsx` does the view routing. Views are lazy-loaded with a Suspense fallback, and each import is wrapped in `loadView` (`services/loadView.ts`). A deploy removes the old build files, so a tab opened before it reloads once to get the new version, after any recording, save or entry processing has finished.

### State (`contexts/`)

- `JournalContext.tsx` is the hub: the entries list, voice settings, AI processing state and several caches.
- `AuthContext.tsx` holds the sign-in state, and `ThemeContext.tsx` the appearance preferences.
- Biographer responses, life themes and gallery images are cached in localStorage for a set time. Expensive results are also kept in React state for the session, to avoid fetching them again.

### Hooks (`hooks/`)

Hooks wrap media input, the app lock, caching and AI features, and work closely with `JournalContext`. See also [hooks/README.md](../hooks/README.md).

- `useSecurity.ts`: the app lock. A 4-digit passcode (salt and validator hash in the profile), no encryption. "Forgot passcode?" on the lock screen re-authenticates (`reauthenticateCurrentUser` in `authService.ts`) and then clears it (`resetPasscodeAfterReauth`).
- `useIdleLock.ts`: locks after 5 minutes idle, never during a recording or save.
- `useAudioRecorder.ts`: media input.
- `useMentorChat.ts`, `useLegacyCloneChat.ts`: the text chats. The clone chat goes through `legacyPublicApi`.
- `useMicrophones.ts`: the connected microphones, for the menu on the Record screen. Browsers hide the names until the first recording, so the menu appears after it.
- `useTimeBasedCache.ts`: localStorage cache with an expiry time.

### Services (`services/`)

Each service exports functions, not classes, to keep the bundle small. Heavy modules such as `geminiService` are imported lazily. Errors go through `loggingService` (Sentry), which leaves out personal information.

- `dbService.ts`: Firestore reads and writes, and media storage. Entries are stored plain. Old encrypted documents are shown as unreadable and never overwritten.
- `geminiService.ts`: the client side of the AI calls to Cloud Functions.
- `appLock.ts`: passcode salt and validator (the lock check).
- `activityTracker.ts`: recordings and saves in progress, for the auto-lock.
- `firebaseConfig.ts`: starts Auth, Firestore, Storage, Functions, App Check and Remote Config. Firestore works offline.
- `authService.ts`: email/password and Google sign-in, reset and re-authentication. An email sign-up is sent a verification link (not awaited). Nothing is blocked for an unconfirmed address; `ConfirmEmailBanner` on Home offers a resend and rechecks on focus. `?signup=1` opens Create Account at the signed-out gate (`App.tsx`).
- `accountService.ts`: Delete Account. Calls the `deleteAccount` callable, then clears this device (localStorage keys with the uid, recording backups, Firestore offline cache) and reloads signed out.
- `legacyService.ts`: the client side of the legacy portal.
- `exportService.ts`, `pdfService.ts`: journal export.

## Cloud Functions (`functions/`)

### `processAIRequest`

The one callable function for AI (`functions/index.ts`). It needs an App Check token and a signed-in user, and has a 540-second timeout and 4 GB of memory for long recordings.

| Action                    | Handler file       | Purpose                                                          |
| ------------------------- | ------------------ | ---------------------------------------------------------------- |
| `transcribeEntry`         | `entryHandlers`    | Stored recording to plain transcript                             |
| `analyzeTranscript`       | `entryHandlers`    | Transcript to title, summary, mood, tags and insights            |
| `analyzeEntry`            | `entryHandlers`    | Analyze a text entry in one step                                 |
| `biographerAnalysis`      | `analysisHandlers` | Gap analysis and prompt generation                               |
| `extractLifeThemes`       | `analysisHandlers` | Life themes                                                      |
| `refreshCoreProfile`      | `analysisHandlers` | Manual core profile rebuild                                      |
| `analyzeWritingStyle`     | `analysisHandlers` | Writing voice profile                                            |
| `mentorChat`              | `mentorHandlers`   | Mentor chat                                                      |
| `semanticSearch`          | `searchHandlers`   | Search by meaning                                                |
| `generateMemoryScape`     | `imageHandlers`    | Memory Scape images (Gemini image models)                        |
| `getUsage`, `getAiAccess` | none               | Usage counts and caps, and AI access. No model call, not counted |

**Chat safety.** Crisis guidance for the Mentor and the legacy clone chat, and the fixed message for a blocked or empty reply, are in `functions/src/chatSafety.ts`.

**Who gets AI.** AI is invite-only while the Remote Config switch `feature_ai_allowlist_enforced` is on. The checks, the grant script and the sign-up alert are in [ai-access.md](ai-access.md).

**Usage limits** (`functions/src/usageLimits.ts`, design in [ai-usage-limits.md](ai-usage-limits.md)). Each action maps to a group in `ACTION_GROUPS` and is checked and counted in one transaction on `users/{uid}/aiUsage` before its handler runs, then refunded if the handler throws.

- Caps are per UTC day, and images also have a monthly cap. The Remote Config JSON `ai_usage_limits` overrides them, and 0 turns a group off.
- At a cap the call fails with `resource-exhausted` (details: group, cap, period, `resetsAt`). A failed check refuses the call.
- `getUsage` returns counts and caps. The `onEntryChange` rebuild skips silently at its `profileRebuild` cap.

### Other functions

| Function               | File                       | What it does                                                                                                                                                                     |
| ---------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `legacyPortalApi`      | `legacyPublicApi.ts`       | The public legacy portal API                                                                                                                                                     |
| `onLegacyConfigChange` | `legacyPortalIndexSync.ts` | Keeps `legacyPortalIndex` in sync                                                                                                                                                |
| `onEntryChange`        | `index.ts`                 | Refreshes the core profile, and the entry's Mentor memory in `users/{uid}/mentorMemory`                                                                                          |
| `onEntryDeleted`       | `entryFileCleanup.ts`      | Removes a deleted entry's audio, images and thumbnails from Storage                                                                                                              |
| `deleteAccount`        | `accountDeletion.ts`       | Callable that deletes an account (next section)                                                                                                                                  |
| `cleanupUserData`      | `accountDeletion.ts`       | v1 Auth `onDelete` trigger that runs the same deletion                                                                                                                           |
| `logNewSignUp`         | `signUpLog.ts`             | v1 Auth `onCreate` trigger that logs `[SignUp] New account` with the uid only. A Google Cloud log alert matches that text and emails the operator ([ai-access.md](ai-access.md)) |

### Account deletion

Settings → Privacy & Data → Delete Account is the only action that deletes data. There is no local-only "delete data".

1. The user types DELETE and re-authenticates.
2. The `deleteAccount` callable requires App Check, a signed-in user and an `auth_time` under 5 minutes old, and takes the uid only from the token.
3. It runs `deleteAllUserData(uid)` in `functions/accountDeletion.ts`, in this order:
    1. Legacy portal access: `legacyPortalIndex` docs with `ownerUid == uid`, `legacyAccessLinks` with `ownerUid == uid` or `uid == uid`, and `legacy_access_logs` for the owner's indexed keys.
    2. `recursiveDelete` of `users/{uid}` and `user_profiles/{uid}`, with all subcollections.
    3. Storage under `users/{uid}/`.
4. It deletes the Auth user.

The `cleanupUserData` trigger runs the same routine, for deletions made in the Firebase console and as a second pass. Both refuse the accounts in `PROTECTED_UIDS`, which is set in `functions/.env`. `buildAndSaveCoreProfile` skips its save when the Auth user no longer exists, so a profile rebuild that was running can't recreate data.

## Privacy and access

- Entries, audio and images are stored plain in the user's own Firestore and Storage paths, protected by sign-in and security rules.
- The optional passcode only locks the UI (a validator check, no key derivation). It encrypts nothing.
- Earlier versions encrypted entries client-side. That was removed in 2026-11.
- App Check uses reCAPTCHA Enterprise to protect the Cloud Functions.

Who can read and write what is in [DATA-MODEL.md](DATA-MODEL.md). The plain-language version for users is [SECURITY.md](../SECURITY.md).

## Build and hosting

- Vite builds the app to `dist/`, a single-page app that falls back to `index.html`. Firebase and the icons are split into their own chunks.
- Firebase Hosting sends `/api/legacy` to `legacyPortalApi`, and everything else to `/index.html`, except `/assets/**`, where a missing file is a 404.
- `firebase deploy` deploys hosting, functions, and the Firestore and Storage rules.
- `@google/genai` is used only in `functions/`. It supports both an API key and Vertex AI, and is not a client dependency.

## Tests

Vitest with jsdom. Files under `test/` mirror the source layout, and `test/setup.ts` provides polyfills (Web Crypto, MediaRecorder, localStorage). The focus is hooks, services and utilities, not full component coverage. Commands are in the [README](../README.md#testing).

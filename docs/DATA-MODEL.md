# Data model

This doc lists Heredara's Firestore documents and fields, and who can read and write them.

Collections: `/users/{userId}` (profile and settings fields), `/users/{userId}/entries/`,
`/user_profiles/{userId}` (coreProfile only).

Also stored, but not detailed here: `/users/{userId}/pinnedInsights/` (pinned Mentor insights,
`services/pinnedInsightsService.ts`), and the server-only legacy portal collections
`legacyPortalIndex`, `legacyAccessLinks` and `legacy_access_logs`.

Firebase Storage is the media hosting: audio and images under `users/{userId}/`, stored as
uploaded.

## Who can read and write

- **Firestore** (`firestore.rules`): default deny-all. Users can only access their own
  data. They can read but not write `aiUsage`, `mentorMemory` and `aiAccess`, which only
  the server writes.
- **Storage** (`storage.rules`): users can only read and write their own media paths.

## `/users/{userId}/entries/{entryId}`

| Field                              | Type                               |
| ---------------------------------- | ---------------------------------- |
| `transcription`, `title`           | string                             |
| `mood`                             | string                             |
| `tags`, `insights`                 | array                              |
| `createdAt`                        | timestamp                          |
| `duration`                         | number                             |
| `inputType`                        | enum                               |
| `hasSnapshot`, `hasGeneratedImage` | booleans: the entry has that image |
| `thumbSnapshot`, `thumbArt`        | booleans                           |

- `thumbSnapshot`, `thumbArt`: a ~400px Gallery thumbnail is stored at
  `users/{uid}/images/{id}_{type}_thumb`. A flag is set only when that image's save or the
  Gallery backfill uploaded it.
- Old docs may still hold a `location` object. It is no longer written or read.
- Old docs may still hold `refinedTranscription`. It is no longer written or read, and
  saves leave it in place.

## `/users/{userId}/identityImages/{id}`

The profile photo for image generation. See `selectProfilePhoto` in `dbService`.

- Fields: `expression`, `storagePath`, `createdAt`.
- Old docs may hold several photos tagged joyful/neutral/thoughtful/serious. The newest
  neutral one is used, else the newest, and the rest stay untouched.

## `/users/{userId}/aiUsage/{YYYY-MM-DD}`

AI usage counters per UTC day. Server only (`functions/src/usageLimits.ts`): clients can
read, not write.

| Field                                                                                           | Type / meaning                                    |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `transcribe`, `analyze`, `mentor`, `search`, `insight`, `image`, `portalChat`, `profileRebuild` | numbers                                           |
| `updatedAt`                                                                                     |                                                   |
| `expireAt`                                                                                      | 90 days after the day, for an optional TTL policy |
| `cost`                                                                                          | map, see below                                    |

The `cost` map is server only (`functions/src/usageCost.ts`). It holds
`cost.{feature}.{modelKey}.{metric}` counters (`calls`, `inputTokens`, `outputTokens`,
`thinkingTokens`, `inputAudioTokens`, `images`, ...) of what each model call used. Numbers
only, no content. `functions/scripts/ai-cost-report.ts` reads it; the limit code ignores it.

## `/users/{userId}/aiUsage/m-{YYYY-MM}`

The monthly counts (`image`).

## `/users/{userId}/aiAccess/status`

The AI allowlist grant. Server only (`functions/src/aiAccess.ts`): clients can read, not
write. Written by `functions/scripts/grant-ai-access.ts`.

| Field       | Type / meaning              |
| ----------- | --------------------------- |
| `granted`   | boolean; only `true` counts |
| `grantedAt` |                             |
| `note`      | optional                    |
| `revokedAt` | set on revoke               |

## `/users/{userId}/mentorMemory/{entryId}`

Mentor recall of older entries. Server only (`functions/handlers/mentorMemory.ts`).

- `embedding`: 256 numbers, not indexed.
- `textHash`, `model`, `dims`, `updatedAt`.
- No entry text.

## `/users/{userId}/mentorMemory/_state`

When the backfill of existing entries last completed.

## `/users/{userId}`

The profile document. Settings are fields on it.

| Field                                 | Type / meaning                                        |
| ------------------------------------- | ----------------------------------------------------- |
| `voiceSettings`                       | `authorName`, `firstName`, `lastName`                 |
| `writingVoiceProfile`, `legacyConfig` | objects                                               |
| `profilePhotoRemovedAt`               | number; identity photos created before it are ignored |
| `security`                            | `salt`, validator hash for passcode                   |
| `onboardingCompleted`                 | boolean                                               |

- Old docs may still hold removed voice fields in `voiceSettings`, which are ignored.
- Old docs may still hold `processingSettings.alwaysRefine` and
  `legacyConfig.transcriptPreference`. Both are ignored.

## `/user_profiles/{userId}`

Holds `coreProfile` (object; see `CoreProfile` in `types.ts`):

| `coreProfile` field                                                                             | Type    |
| ----------------------------------------------------------------------------------------------- | ------- |
| `lifeThemes`, `coreValues`, `keyPeople`, `pillars`, `suggestedPrompts`, `connections`, `values` | arrays  |
| `writingStyle`, `emotionalBaseline`, `sentimentTrend`                                           | strings |
| `entryCount`, `lastAnalyzedAt`, `version`                                                       | numbers |

# Data model

This doc lists Heredara's Firestore documents and fields, and who can read and write them.

Collections: `/users/{userId}` (profile and settings fields), `/users/{userId}/entries/`,
`/user_profiles/{userId}` (coreProfile only), and the server-only legacy portal collections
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

## `/users/{userId}/pinnedInsights/{pinId}`

Insights pinned in the Mentor (`services/pinnedInsightsService.ts`).

| Field       | Type / meaning                                              |
| ----------- | ----------------------------------------------------------- |
| `text`      | string: the pinned message                                  |
| `pinnedAt`  | number                                                      |
| `messageId` | string: the chat message it came from; absent on older pins |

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

## `/legacyPortalIndex/{accessKey}`

Finds a portal from the key in its URL. Clients can't read or write it; the
`onLegacyConfigChange` trigger keeps it in line with the owner's `legacyConfig`
(`functions/legacyPortalIndexSync.ts`). It is only a lookup: the portal API checks the
owner's live config before opening anything.

| Field         | Type / meaning                              |
| ------------- | ------------------------------------------- |
| `ownerUid`    | string: whose portal it is                  |
| `recipientId` | string: the recipient in the owner's config |
| `updatedAt`   | ISO date string                             |

## `/legacyAccessLinks/{uid}_{accessKey}`

Lets a signed-in recipient reopen a portal without typing the legacy key. Clients can't read
or write it; the portal API's `link` action does (`functions/legacyPublicApi.ts`).

| Field                                              | Type / meaning                                                  |
| -------------------------------------------------- | --------------------------------------------------------------- |
| `uid`                                              | string: the recipient's account                                 |
| `accessKey`, `ownerUid`, `recipientId`             | strings: which portal, as in the index                          |
| `keyFingerprint`                                   | string: ties the link to the legacy key it was created with     |
| `recipientName`, `authorName`, `dedicationMessage` | copies from when it was linked, used if a live value is missing |
| `linkedAt`                                         | timestamp                                                       |

## `/legacy_access_logs/{autoId}`

One document per logged portal request. Clients can't read or write it
(`logAccess` in `functions/legacyPublicApi.ts`).

| Field       | Type / meaning                                                             |
| ----------- | -------------------------------------------------------------------------- |
| `accessKey` | string                                                                     |
| `ip`        | string: the visitor's address as Hosting forwards it; can be forged        |
| `edge`      | string: the connecting address; can't be forged                            |
| `action`    | string, such as `link` or `checkAccess`                                    |
| `success`   | boolean                                                                    |
| `timestamp` | timestamp                                                                  |
| `expireAt`  | 90 days later; deletes the log only if a TTL policy is on (see `SETUP.md`) |

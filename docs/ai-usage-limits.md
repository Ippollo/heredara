# Per-user AI usage tracking and limits

**Status: implemented.** The limiter is in `functions/src/usageLimits.ts`, wired into the `processAIRequest` switch, the legacy portal chat and the background profile rebuild. The caps in section 2 are the defaults as built. A cap override in Remote Config (`ai_usage_limits`) is read through a 5-minute server-side cache, so a change takes up to 5 minutes to apply. This document keeps the design reasoning; the sections below were written as the design and are still accurate unless noted.

**AI access comes first.** During the alpha, AI is invite-only: a user not on the allowlist is refused before any cap is counted (see [ai-access.md](ai-access.md) for the doc path, the `feature_ai_allowlist_enforced` switch, the grant script and the rollout order).

## Decisions

The eight decisions below were approved on 2026-12-02. Every daily cap was **halved** from the first draft. The monthly image cap stays at 100. Decision 7 is settled at 100 MB for audio and 15 MB for images. Decision 8 is adopted: Journal search moves to Flash.

1. **The caps.** Use the table in section 2. They're set well above a heavy day of normal use, and the operator can raise any of them in Remote Config without a deploy.
2. **No exemption for the owner's account.** It gets the same caps as everyone else. If a cap gets in the way, raise it in Remote Config. An exemption list is one more thing to move out of the code before open-sourcing (like `PROTECTED_UIDS`).
3. **The day resets at midnight UTC,** which is 7 pm Eastern in winter and 8 pm in summer. Settings shows the reset in the user's local time. Resetting at local midnight is possible, but it adds time-zone handling for little gain.
4. **At the cap, a recording is still saved.** The audio is always uploaded and the entry kept; only transcription waits. The entry shows "Daily limit reached. Try again tomorrow" using the existing Try again flow, so no recording is ever lost.
5. **Legacy portal chat counts against the owner,** at 50 messages per day across all recipients, on top of the existing 20 per minute per key.
6. **The usage readout goes in the Account tab of Settings.** A future paid plan would live there too.
7. **Add an upload size limit to Storage rules,** as a separate small card. It was sized from the longest realistic recording.
8. **Optional: move Journal search from the Pro model to Flash.** It's a ranking task, and Pro is the costliest thing a quick search can trigger.

## 1. What costs money today

The models come from `functions/src/config.ts` (Remote Config can override them). Costs are rough: they use Gemini 2.5-era list prices as stand-ins (Flash at about $0.30 per million text tokens in, $1 per million audio tokens in, $2.50 per million out; Pro at about $1.25-2 in and $10 out; Imagen Fast at about $0.02 an image). Check the Vertex pricing page or Billing > Reports for real figures. Thinking defaults to HIGH (`ai_thinking_level`), which adds output tokens.

| Action                                                             | Model                                                                               | Rough cost per call                                                                                                                                                                             | Who can trigger it                                                                                                                                                         |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transcribeEntry`                                                  | Flash (`ai_model_single_entry`)                                                     | ~$0.03 per 10 min of audio, ~$0.20 per hour. With no size limit, the worst case is ~$1-1.50 for a huge file                                                                                     | Any signed-in user, any number of times for the same entry                                                                                                                 |
| `analyzeTranscript`                                                | Flash                                                                               | ~$0.01 (up to ~$0.05 at the 400k-character cut-off)                                                                                                                                             | Signed-in user; Try again repeats it                                                                                                                                       |
| `analyzeEntry` (text; still accepts inline audio from old clients) | Flash                                                                               | ~$0.01                                                                                                                                                                                          | Signed-in user                                                                                                                                                             |
| `mentorChat`                                                       | Flash (`ai_model_chat`)                                                             | ~$0.01 a turn today. **The client sends the system prompt and the history with no size limit**, so a single turn could carry ~1M tokens (~$0.30+). It also still transcribes inline `audioData` | Signed-in user                                                                                                                                                             |
| `semanticSearch`                                                   | **Pro** (`ai_model_multi_entry`)                                                    | ~$0.05-0.10; grows with the number of entries                                                                                                                                                   | Signed-in user; entry list comes from the client with no size limit                                                                                                        |
| `biographerAnalysis` (prompt set)                                  | **Pro**                                                                             | ~$0.05-0.15; grows with the number of entries                                                                                                                                                   | Signed-in user; entries from the client, no size limit                                                                                                                     |
| `extractLifeThemes`                                                | **Pro**                                                                             | ~$0.05-0.15                                                                                                                                                                                     | Signed-in user; entries from the client, no size limit                                                                                                                     |
| `refreshCoreProfile` (manual refresh in Insights)                  | **Pro**                                                                             | ~$0.06-0.12 (uses at most 50 entries)                                                                                                                                                           | Signed-in user                                                                                                                                                             |
| `analyzeWritingStyle`                                              | Flash                                                                               | <$0.01 (5 entries)                                                                                                                                                                              | Signed-in user                                                                                                                                                             |
| `generateMemoryScape` (image)                                      | Pro writes the prompt, Flash Image when a profile photo is used, then Imagen 4 Fast | ~$0.04-0.08 per image                                                                                                                                                                           | Signed-in user, only while `feature_memory_scape_enabled` is on (the server checks it and it defaults to off)                                                              |
| `onEntryChange` profile rebuild                                    | **Pro**                                                                             | ~$0.06-0.12                                                                                                                                                                                     | Automatic. Debounced to once per 5 min, so a user writing entries in a burst could cause ~288 rebuilds a day                                                               |
| `onEntryChange` and Mentor-turn embeddings (`mentorMemory.ts`)     | `gemini-embedding-001`                                                              | ~$0.0001 each; backfill batches of 50                                                                                                                                                           | Automatic; negligible                                                                                                                                                      |
| Legacy portal `chat` (`legacyPublicApi.ts`)                        | Flash                                                                               | ~$0.005-0.02 per message                                                                                                                                                                        | **Anyone holding a portal's access key and legacy key, with no sign-in**, at 20 a minute per key per instance. There is no daily cap and no `maxInstances`. The owner pays |
| Function runtime                                                   | `processAIRequest`: 4 GiB, up to 540 s, `maxInstances: 10`                          | Up to ~$0.05 for a maximum-length call                                                                                                                                                          | n/a                                                                                                                                                                        |

What's already protected: `processAIRequest` requires both App Check and sign-in, and images are behind a server-checked flag that fails closed. Nothing limits how much a user can call.

## 2. Proposed caps

Each cap is per user, per UTC day, with a monthly cap where noted. Actions are grouped by cost, so the counters stay few.

| Group            | Actions                                                                        | Daily cap                  | Monthly cap | Why                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------ | -------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| `transcribe`     | transcribeEntry                                                                | 10                         | n/a         | Covers several recordings a day plus retries. Per-call size is bounded by the new Storage rule (decision 7) |
| `analyze`        | analyzeTranscript, analyzeEntry                                                | 20                         | n/a         | Two per entry, plus retries and re-analyze                                                                  |
| `mentor`         | mentorChat                                                                     | 75                         | n/a         | Long conversations; each turn is cheap once the prompt is built on the server and bounded (section 6)       |
| `search`         | semanticSearch                                                                 | 25                         | n/a         | Pro model; cheap if moved to Flash (decision 8)                                                             |
| `insight`        | biographerAnalysis, extractLifeThemes, refreshCoreProfile, analyzeWritingStyle | 10 (combined)              | n/a         | Pro model; normally a few a day                                                                             |
| `image`          | generateMemoryScape                                                            | 5                          | 100         | The most expensive action per call                                                                          |
| `portalChat`     | Legacy portal chat (counted against the owner)                                 | 50 (across all recipients) | n/a         | Public endpoint                                                                                             |
| `profileRebuild` | onEntryChange rebuild (automatic)                                              | 6                          | n/a         | When this cap is reached, the rebuild is skipped silently. The user never sees an error                     |
| embeddings       | n/a                                                                            | not capped                 | n/a         | Negligible; already batched                                                                                 |

A user who hits every cap every day would cost roughly $1.50-2.50 a day with the stand-in prices. Today the worst case is effectively unbounded.

Also bound the input sizes, which is cheap and stops the large single calls:

- Mentor chat: history to the last 40 turns, 8,000 characters each, the same limits the portal already uses.
- Entry arrays sent by the client (search, biographer, life themes, profile refresh): at most 500 entries, with each text field shortened.

## 3. Where the caps live

- **Defaults in code** go in `functions/src/usageLimits.ts`: the table above.
- **The override** is a Remote Config parameter, `ai_usage_limits`, holding JSON, for example `{"image":{"day":20}}`. It's merged over the defaults and read with the existing `getRemoteConfigValue` (5-minute cache).
- **Behavior on failure:**
    - If Remote Config fails to load or the JSON is invalid, the code defaults apply and a warning is logged. Limits never switch off.
    - If the usage check itself fails (a Firestore error), the call is **refused** with "Try again in a moment". That fails closed.
    - A cap of `0` turns that group off.
- **Self-hosters** edit the defaults or set the Remote Config parameter; the setup guide (open-source card) documents it.
- **Owner:** no exemption (decision 2).

## 4. Data model

- **Path:** `users/{uid}/aiUsage/{YYYY-MM-DD}` holds `{ transcribe, analyze, mentor, search, insight, image, portalChat, profileRebuild, updatedAt }`. `users/{uid}/aiUsage/m-{YYYY-MM}` holds `{ image }`.
    - `deleteAllUserData` already runs `recursiveDelete(users/{uid})`, so account deletion covers this with no change to deletion code. Add a test that asserts it.
- **Cost record:** the same day document also holds a `cost` map, `cost.{feature}.{modelKey}.{metric}`, written by `functions/src/usageCost.ts`: calls, input/output/thinking/cached tokens, input tokens by modality (audio is priced differently), images and embeddings. Numbers only, never content. The feature is the action name, or `profileRebuild`, `mentorMemory` or `portalChat`. The limit counters and `getUsage` ignore it. List prices are in `functions/src/aiPrices.ts`; `functions/scripts/ai-cost-report.ts` turns the records into cost per user (compare its total with Cloud Billing, filtered to Vertex AI).
- **Check and count:** one transaction before the model call. It reads the day document (plus the month document for images). If the cap is reached, it throws `HttpsError('resource-exhausted', …)`. Otherwise it increments with `FieldValue.increment(1)`.
    - It's done as one wrapper in the `processAIRequest` switch, keyed by action, so no handler can skip it. A unit test fails if an action has no group.
- **Refund:** if the handler throws before or during the model call, decrement by 1 (best effort, outside the transaction). A user isn't charged a slot for our failures.
- **Firestore rules: needs a change.** `match /users/{userId}/{document=**}` currently lets the owner write **anything** under their user doc, which would include their own counters. Narrow it like this:

    ```
    match /{collection}/{document=**} {
      allow read: if isOwner(userId);
      allow write: if isOwner(userId) && !(collection in ['aiUsage', 'mentorMemory']);
    }
    ```

    The same rule also stops clients writing `mentorMemory`, which CLAUDE.md calls server-only but the rules currently allow.

- **Old day documents:** optionally add an `expireAt` field (90 days) and a Firestore TTL policy (a console step for the owner; see SETUP.md).

## 5. Legacy portal clone chat

- Before each portal `chat`, run the same check and count against the **owner's** `portalChat` counter.
- At the cap, return 429 with "This portal has reached today's chat limit. Please try again tomorrow."
- Keep the in-memory 20 per minute per key and per IP.
- Add `maxInstances` (for example 5) to `legacyPortalApi`. Its rate limiter is in memory per instance, so today each new instance resets it.

## 6. Mentor system prompt on the server

- **Today:** `components/MentorChat.tsx` (`getSystemInstruction`) builds the prompt from the core profile, the writing voice profile, and (with no profile) the last 30 entries. `handleMentorChat` uses whatever the client sends.
- **The change:** move that builder to `functions/handlers/mentorContext.ts`. Under the uid from the token, it reads:
    - `user_profiles/{uid}.coreProfile`
    - `users/{uid}.writingVoiceProfile`
    - the 30 newest entries, only when there is no profile.

    The handler **ignores** any `systemInstruction` in the request. It also bounds the history (section 2) and drops the `audioData` branch, since no current client sends audio.

- **Compatibility during the deploy:** an old client that still sends `systemInstruction` gets it ignored and works normally. The new client stops sending it. So the deploy order doesn't matter, and one `firebase deploy` is fine.
- **Cost:** two document reads per turn (30 more only for a user without a profile).
- **The portal clone chat** already builds its prompt on the server (`buildCloneSystemInstruction`) and bounds its history. It needs no change beyond section 5.

## 7. What the user sees

- **At a cap,** the error is "You've reached today's limit for Mentor messages (75). It resets at 7:00 PM." The time is shown in local time; the server sends the reset time as a timestamp.
    - `callCloudFunction` already passes the message through. The Mentor's catch currently replaces every error with "I'm having trouble right now", so it should show this message instead.
    - Recordings: the entry is kept with Try again (decision 4).
    - Image, search and insight errors use the in-app messages from phase 3.
- **The Settings readout** goes in the Account tab: a small "AI usage today" list (used / cap per group, plus images this month) and "Resets at 7:00 PM". It comes from a new `getUsage` action, which calls no model and isn't counted.

## 8. Build plan

| Card / branch                             | Label                               | Scope                                                                                                                                                                                                   | Depends on                                                                                                                                                    |
| ----------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. `feat/ai-usage-limits`: server limiter | Opus                                | `usageLimits.ts` (defaults, Remote Config merge, transaction, refund), the wrapper in the `processAIRequest` switch, the background `profileRebuild` cap, the Firestore rules change, `getUsage`, tests | none                                                                                                                                                          |
| B. `feat/mentor-server-prompt`            | Sonnet                              | Section 6, plus the input-size limits on client-sent entry arrays                                                                                                                                       | Can run alongside A (touches `mentorHandlers.ts`, `MentorChat.tsx`, `useMentorChat.ts`; A touches `index.ts`). Merge A first if both touch `geminiService.ts` |
| C. `feat/usage-ui`                        | Sonnet                              | Cap messages in the Mentor, Recorder retry, images and search; the Account tab readout                                                                                                                  | A                                                                                                                                                             |
| D. `feat/portal-chat-cap`                 | Sonnet                              | Section 5                                                                                                                                                                                               | A                                                                                                                                                             |
| E. Storage upload size limit              | Sonnet, plus the chosen size limits | `storage.rules` size and content-type limits for `users/{uid}/audio` and `images`                                                                                                                       | Decision 7                                                                                                                                                    |

**Tests**

- Limiter unit tests against the mocked admin Firestore already used in `test/functions/*`: under the cap, at the cap, the month cap, refund, a Remote Config override, invalid JSON, a failed transaction refusing the call, every switch action having a group, and `getUsage`.
- Mentor context builder tests: profile vs no profile, voice block, client `systemInstruction` ignored, history bounded.
- Portal: the cap is counted against the owner, and returns 429 at the cap.
- There are no Firestore rules tests in the repo; check the rules by hand (below).

**Smoke test after deploy**

- Record an entry, chat with the Mentor, make an image, and check the numbers in Settings > Account.
- In Remote Config, set `ai_usage_limits` to `{"mentor":{"day":1}}`, send two Mentor messages, and check the limit message. Then remove the override.
- In the browser console, try a client write to `users/{uid}/aiUsage/x` and check it's denied.

**Risks**

- A Remote Config typo: caught by falling back to the defaults and logging.
- UTC reset confusion: Settings shows the local reset time.
- The cap blocking the owner: caps are generous and can be raised without a deploy.
- An extra transaction per call adds ~50-100 ms, which is small next to the model call.
- Old deployed clients during the deploy window: they're limited the same way, and nothing breaks.

## Other findings, outside this card

- Storage rules allow any size and any type under `users/{uid}/`, so storage cost is unbounded as well (card E).
- `analyzeEntry` still accepts inline audio "for app versions released before the split". Once no old clients remain, it could be removed.

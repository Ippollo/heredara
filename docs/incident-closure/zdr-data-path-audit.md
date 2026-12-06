# Task 2: ZDR data-path audit

First written 2026-10-21. **Revised 2026-10-22** after the B1/B2 fixes and an independent
review, which found a wrong checklist control (C5), missed ElevenLabs and logging paths,
and stale citations. Line numbers are as of the revision.

This is code reading only: no deploys and no live calls. Google's terms were read from the
live docs on 2026-10-21 (sources at the end).

## Verdict

**With the fixes on this branch, every server path sends user content to Gemini through
Vertex AI.** Whether that actually counts as Zero Data Retention depends on the console
checklist below; C1 and C2 decide it. None of this has run live yet.

What changed since the first version:

- **B1 (fixed).** The `onEntryChange` background Core Profile rebuild built an API-key
  client and sent the last 50 entries to the Gemini **Developer API**, which keeps prompts
  for 55 days. It now uses the shared client (`functions/index.ts:216`).
- **B2 (fixed).** The legacy portal clone chat did the same with shared entries, the Core
  Profile and the recipient's messages. It now uses the shared client
  (`functions/legacyPublicApi.ts:648`).
- **Vertex no longer depends on an untracked file.** `VERTEX_AI_ENABLED=true` lived only in
  the gitignored `functions/.env`, so a deploy from any other checkout would have silently
  used the Developer API. **Vertex is now the default:** only an explicit
  `VERTEX_AI_ENABLED=false` selects the Developer API. If Vertex is on but no project ID is
  set, the client throws instead of falling back (`functions/aiService.ts:25-107`).
- **The Vertex client ignores stray environment API keys.** Given `vertexai: true` and an
  explicit project, `@google/genai` drops any `GOOGLE_API_KEY` or `GEMINI_API_KEY` from the
  environment. Our client always passes both.

## Path map

"Shared client" means `aiService.getConfiguredGenAIClient()`. `processAIRequest` builds
it once and hands it to every handler; `onEntryChange` and the legacy portal call it
directly. It uses Vertex AI (location `global`) and authenticates as the function's
service account.

### Server → Google AI

| Feature (action)                                             | Call site                                                     | User content sent                                                       | Client                                                                                                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry transcription + analysis (`analyzeEntry`)              | `handlers/entryHandlers.ts:184`                               | Audio or text, image, location, recent titles, writing-voice profile    | Shared (Vertex)                                                                                                                                       |
| Refine transcript (`refineTranscript`)                       | `entryHandlers.ts:287`                                        | Transcript text                                                         | Shared (Vertex)                                                                                                                                       |
| Biographer, life themes, Core Profile refresh, writing style | `handlers/analysisHandlers.ts:113, 269, 347, 431`             | Many entries at once                                                    | Shared (Vertex)                                                                                                                                       |
| Background Core Profile (`onEntryChange`)                    | `functions/index.ts:216, 270`                                 | Last 50 entries                                                         | Shared (Vertex), fixed B1                                                                                                                             |
| Mentor text chat (`mentorChat`)                              | `handlers/mentorHandlers.ts:45, 85`                           | Chat history, a system prompt with journal context, optional audio      | Shared (Vertex)                                                                                                                                       |
| Ancestral scenario                                           | `mentorHandlers.ts:217`                                       | Profile and entry context                                               | Shared (Vertex)                                                                                                                                       |
| Memory Scape / image edit                                    | `handlers/imageHandlers.ts:38, 157, 173, 206` (Imagen at 206) | Entry text, identity photo, entry image                                 | Shared (Vertex). Imagen caching is undocumented (C4), and Imagen may not be served on the `global` endpoint the shared client uses; test after deploy |
| Semantic search                                              | `handlers/searchHandlers.ts:60`                               | Query plus summaries of every entry (`generateContent`, not embeddings) | Shared (Vertex)                                                                                                                                       |
| TTS voice previews (`generateSpeech`)                        | `handlers/ttsHandlers.ts:46`                                  | Fixed, allowlisted preview phrase                                       | Shared (Vertex). Low sensitivity; never run on Vertex, so test after deploy                                                                           |
| Legacy portal clone chat                                     | `functions/legacyPublicApi.ts:648, 664`                       | Shared entries, Core Profile, recipient's messages                      | Shared (Vertex), fixed B2                                                                                                                             |

### Browser → Google AI directly

- **Mentor voice** (Live API WebSocket to `generativelanguage.googleapis.com`,
  `hooks/useMentorVoice.ts`). This is the Developer API, so not ZDR by design. It's **off**:
    - The client hides it unless `feature_mentor_voice_enabled` is true (Task 1).
    - The server refuses tokens in Vertex mode, which is now the default
      (`handlers/liveHandlers.ts:46`).

No other browser code calls an AI provider. A grep of `components/`, `hooks/`, `services/`
and `contexts/` for `fetch(`, `new GoogleGenAI` and provider hosts found nothing else.

### Server → ElevenLabs (not ZDR)

The handlers are `handlers/voiceCloneHandlers.ts:87` (`/voices/add`) and `:137`
(`/text-to-speech/...`). What would be sent:

- voice samples (biometric), when a clone is created;
- **mentor replies**, spoken in the user's cloned voice (`hooks/useMentorVoice.ts`);
- **legacy portal clone replies**, which are generated from shared entries and the Core
  Profile (`hooks/useLegacyCloneChat.ts:85` → `generateClonedSpeech`).

Requests don't set ElevenLabs' zero-retention option. My understanding, not verified, is
that it's an enterprise feature. The owner should judge the vendor terms.

**Control, now real:** until 2026-10-22, `feature_voice_clone_enabled` only hid the UI, so
any signed-in caller could call these actions directly. Both handlers now refuse unless
Remote Config says `true` (`voiceCloneHandlers.ts:27-32, 53, 118`). The server-side default
is `false` (`functions/lib/config.ts:30`), so it fails closed if Remote Config can't be
read. An empty `ELEVENLABS_API_KEY` secret also blocks them.

### Logs and telemetry (not AI vendors, but user content leaving the encrypted store)

**Trimmed on 2026-10-22.** These now log only sizes and counts:

- `aiService.ts:479`: the Core Profile parse failure used to log the **whole model output**,
  including evidence quotes from up to 50 entries.
- `mentorHandlers.ts:50`: the first 50 characters of each mentor voice transcription.
- `imageHandlers.ts:168`: the first 100 characters of each Memory Scape prompt.
- `index.ts:282`: the full `lifeThemes` array on each background rebuild.

**Remaining:**

- **Cloud Logging (30-day default retention):**
    - `analysisHandlers.ts:469` logs writing-style labels (formality, tone, vocabulary).
      Low sensitivity.
    - Server errors are logged and passed back to the client verbatim. `functions/index.ts`
      wraps them as "Failed to process request:" plus the error message. A JSON parse
      error can carry a short snippet of model output.
- **Firebase Analytics:**
    - Writing-voice labels (formality, tone, vocabulary):
      `components/voice-profile/WritingVoiceWizard.tsx:125, 159` and
      `services/geminiService.ts:681` (`ai_writing_style_complete`).
    - The entry's mood: `services/geminiService.ts:348` (`ai_memoryscape_start`,
      `entry_mood`).
    - `error_message`: `services/geminiService.ts:184-187`. This can carry the server
      error snippet above.
    - Other events carry only names, sizes and flags.
- **Sentry:** active only if `VITE_SENTRY_DSN` is set at build time (C7). The
  `logError`/`logWarning`/`logInfo` helpers have no call sites, but Sentry still captures
  automatically:
    - unhandled errors and promise rejections (default integrations);
    - React render errors, through `@sentry/react`'s `ErrorBoundary`
      (`components/GlobalErrorBoundary.tsx:8`);
    - `console.*` output, as breadcrumbs.

    Error messages can include the server error snippet above.

## Console checklist for the owner (Vertex project `<project-id>`)

Each item is either **confirmed** or **flagged** with what you saw.

- [ ] **C1. Implicit caching is off.** This is the main ZDR control. Caching is **on by
      default**: prompts and outputs are kept for up to 24 hours, possibly on disk ("durable
      caching"), and with the `global` endpoint possibly in any region. Check it:
    ```bash
    curl -H "Authorization: Bearer $(gcloud auth application-default print-access-token)" https://us-central1-aiplatform.googleapis.com/v1/projects/<project-id>/cacheConfig
    ```
    ZDR needs `"disableCache": true`. `"retentionType": "DURABLE"` is the default, and
    `"EPHEMERAL"` (in-memory only) is not ZDR either. To turn caching off (needs
    `roles/aiplatform.admin`; applies to all regions):
    ```bash
    curl -X PATCH -H "Authorization: Bearer $(gcloud auth application-default print-access-token)" -H "Content-Type: application/json" https://us-central1-aiplatform.googleapis.com/v1/projects/<project-id>/cacheConfig -d '{"name":"projects/<project-id>/cacheConfig","disableCache":true}'
    ```
- [ ] **C2. Abuse-monitoring prompt logging.** Under the standard GCP Terms, Google may log
      prompts its classifiers flag, for up to 90 days. Accounts with a Google Cloud Master
      Agreement are exempt by default. A personal project on standard terms is probably
      **not** exempt. Confirm which terms the billing account is under. If it isn't exempt,
      full ZDR needs Google's involvement. Judgment call for the owner.
- [ ] **C3. No Advanced AI / Frontier model consent** in Model Garden for this project. Those
      models add up to 30 days of prompt and response logging. The app uses none.
- [ ] **C4. Imagen and TTS coverage.** Google's ZDR page doesn't say whether Imagen or TTS
      requests are cached or logged differently. Accept that gap, or ask Google.
- [ ] **C5. `feature_voice_clone_enabled` is false** in Remote Config. With the server check
      above, this now actually blocks ElevenLabs calls. The server caches Remote Config
      for 5 minutes per instance (`functions/lib/config.ts:14`), so switching the flag off
      takes up to 5 minutes to take effect. Also leave the `ELEVENLABS_API_KEY` secret as a
      placeholder.
- [ ] **C6. `feature_mentor_voice_enabled` is absent or false** in Remote Config. This keeps
      the Live API (Developer API) path hidden.
- [ ] **C7. `VITE_SENTRY_DSN`:** decide whether the production bundle reports to Sentry. If it
      does, review Sentry's retention and breadcrumb settings.
- [ ] **C8. Request-response logging to BigQuery is off** for the models in use. It's off by
      default; check under Vertex AI → model settings.
- [ ] **C9. `functions/.env` has no API keys.** It currently holds a `GOOGLE_API_KEY`, which
      `firebase deploy` would ship as a plain environment variable. The Vertex
      client ignores it, but it shouldn't be deployed.

Not applicable, because the code doesn't use them: Grounding with Google Search or Maps,
the Interactions API, Live API session resumption, explicit context caching, batch, and
the Sandbox/agent products.

## Other findings, outside Task 2's scope (both fixed)

- **A credential-returning helper was left in the code.** `aiService.generateEphemeralToken()`
  returned the function service account's OAuth access token. **Deleted** in `6736772`.
- **The server fetched client-supplied URLs.** `analyzeEntry` downloaded `audioInput.audioUrl`
  with no host check. **Removed** in `6c1dfae`; the client always sends audio inline.

## Sources

- Google, "Gemini Enterprise Agent Platform and zero data retention" (formerly the Vertex AI
  data-governance page), last updated 2026-10-20:
  https://docs.cloud.google.com/vertex-ai/generative-ai/docs/data-governance
- Google, abuse monitoring, last updated 2026-10-20:
  https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/abuse-monitoring.
  The 90-day and Master Agreement details came from a summary of this page, not its exact
  wording. Re-read it before relying on them.
- Gemini API Additional Terms (effective 2026-03-23): https://ai.google.dev/gemini-api/terms
- Gemini API usage policies (55-day abuse-monitoring retention), last updated 2026-06-09:
  https://ai.google.dev/gemini-api/docs/usage-policies

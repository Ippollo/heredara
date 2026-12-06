# Incident: API key exposure & GCP project suspension

**Date opened:** 2026-07-20
**Project:** Heredara App (the GCP project)
**Status:** **CLOSED 2026-11-07.** Fixes deployed 2026-11-06; everything verified live.
**Blocks:** nothing

---

## Closure summary (2026-11-07)

All remediation is merged to `main` (`7467b7b`) and deployed (2026-11-06 12:28 UTC).
Audit reports from the closure work are in [incident-closure/](incident-closure/).

Verified against the live project:

- **Leaked keys are dead.** Google rejects the old Gemini key (`API_KEY_INVALID`) and
  ElevenLabs returns 401. Every `GEMINI_API_KEY` secret version from before the incident
  is disabled; current versions of both secrets hold a placeholder.
- **The live bundle is clean.** app.heredara.com serves the new build, and its only
  key-shaped string is the public Firebase browser key.
- **AI runs only on Vertex AI.** The Gemini Developer API is disabled on the project, no
  Gemini API key exists, implicit caching is off (`disableCache: true`), no model has
  request-response logging, no Model Garden terms have been accepted, and Data Access
  audit logs are on for `aiplatform.googleapis.com`.
- **Server checks hold.** `processAIRequest` requires App Check plus sign-in. Voice
  cloning is refused server-side (seen live 2026-11-07). The portal's signed-in access
  works, and disabling a portal cuts off linked recipients.
- **Credentials cleaned up.** Firebase browser key trimmed (no Gemini, Cloud SQL Admin
  or Firebase AI Logic APIs); unused Maps key deleted; service-account JSON keys
  deleted; Hugging Face token revoked; `functions/.env` holds no keys; GitHub push
  protection is on for the owner's account.
- **Accepted risk (ZDR C2):** the project is on standard Google Cloud terms, so
  abuse-monitoring may log flagged prompts for up to 90 days. The owner accepted this
  on 2026-11-07.
- **Not done, by choice:** the optional follow-up to Google.

Scanners are still trying the old leaked keys and the Firebase browser key against the
Gemini API. Every attempt fails (400/403), and the API is now disabled.

## Follow-ups (post-incident, not blocking)

Legacy portal bugs found in the E3 smoke test. They predate the incident and aren't
exploitable:

- **Audio doesn't play.** `getMedia` returns `data:audio/...` URLs, but the CSP
  `media-src` in `index.html` doesn't allow `data:`.
- **Clone chat fails for returning signed-in recipients.** The client sends an empty
  `legacyKey` (`LegacyPortal.tsx`), and the `chat` action requires one. It should
  accept the verified ID token, like `entriesForLinkedUser`.
- **No sign-out** in the portal.
- **`checkAccess` refusals aren't logged.** A disabled-portal refusal returns 200
  `hasAccess: false` and writes nothing to `legacy_access_logs`.
- From the portal audit:
    - fix the per-IP rate limit source (P3);
    - fix the portal index sync against the Firestore rules (P4a);
    - restrict CORS from `*` to the app's origins.

> **All of the above are fixed, merged to `main` and deployed** (`fix/legacy-portal-bugs`
> and `fix/legacy-portal-followups`). The follow-ups also fix unencrypted portal audio
> and images under the CSP, and revoke linked accounts when a recipient's legacy key
> changes. Details and the post-deploy steps are in the 2026-11-12 update in
> [legacy-portal-audit.md](incident-closure/legacy-portal-audit.md).

Dependencies (from the dependency triage and the 2026-11-05 re-review):

- ~~Bump vitest to at least 4.1.12.~~
- ~~Remove `google-auth-library` **and** upgrade `firebase-admin` to 14, together.~~
- ~~Remove `firebase-functions-test`.~~
- ~~Then general updates: React 19.3, Tailwind 4.3, `@google/genai`, Sentry; majors one
  at a time.~~
- Preview models (`gemini-3-flash-preview`, `gemini-3.1-pro-preview`, the TTS preview)
  can be retired without notice. `gemini-2.5-flash` already was. Move to stable models
  when available.

> **2026-11-14: dependency updates merged to `main` and deployed.** `npm audit` went
> from 11 to 4 in the root and from 29 to 0 in `functions/`. The 4 left are the
> `@grpc/grpc-js` advisory inside `firebase` (Node build only, never in the browser
> bundle); it waits on Firebase.
>
> - Majors: `firebase-admin` 14 (all `admin.*` calls moved to the modular imports),
>   `firebase` 13, `@google/genai` 3, Vite 8 with `@vitejs/plugin-react` 6,
>   TypeScript 7, `lucide-react` 1, `framer-motion` 14, `uuid` 14, `jsdom` 29.
> - Removed: `firebase-functions-test`, `google-auth-library`, `@ax-llm/ax` (with the
>   dead `functions/signatures.ts`), `cors`, `@types/uuid`.
> - `secretGuard` changed for Vite 8: credential names are checked with comments
>   blanked out by Vite's parser, because Oxc no longer strips doc comments before the
>   plugin runs. A fake key still fails the build in client source, a doc comment,
>   `define`, `public/` and a web worker.
> - The root `tsconfig.json` sets `"strict": false` explicitly, because TypeScript 7
>   turns strict on by default. Type checking is unchanged.
> - Correction to the earlier dependency triage: npm's
>   "allow-scripts" warning does not skip install scripts on this machine. The build is
>   proven not to need them with `npm ci --ignore-scripts`.
> - Skipped: `dotenv` 18, `@sentry/react` 11, `vitest` 5, `@testing-library/jest-dom` 7.
>   `@types/node` stays on 22 to match the Functions runtime.
> - Still open: the preview models above. `gemini-3.8-flash` and `gemini-2.5-flash-tts`
>   are GA replacements for the Flash and TTS keys. `gemini-4-argon` replaces
>   `gemini-3.1-pro-preview`, but the handlers only send the thinking level when the
>   model name contains `gemini-3`, so that needs a code change first.
> - Not exercised in production after the deploy: the portal's signed-in recipient chat,
>   the index-sync trigger on a settings change, and the Live token flow (behind the
>   mentor-voice flag).

Found in the 2026-11-14 smoke test (both predate the dependency work):

- **Fixed, deployed and repaired: editing an entry hid its image in the main app.**
  `getAllEntries` dropped `hasSnapshot` / `hasGeneratedImage` for encrypted entries, and
  `saveEntry` then wrote them back as `null` on any save without a new image, so
  `getEntryImage` stopped loading an image that was still in Storage. `fix/entry-image-flags`
  (merged and deployed 2026-11-14) writes the flags only when a save uploads an image and
  carries them through `getAllEntries`. The three affected entries (2019-01-11,
  2020-04-07, 2026-06-09) had `hasGeneratedImage` set back to true the same day; a
  re-check found no other image file with an unset flag. The 2018-12-13 entry keeps the
  image regenerated on 2026-11-14; its original was not restored.
- **The legacy portal's Gallery tab is a placeholder** (`LegacyJournalView.tsx`). Build
  it or hide the tab. Deferred for now.

Other:

- Remaining log and analytics content (ZDR audit, "Logs and telemetry").
- Sanitize HTML in `components/EditableText.tsx` (`innerHTML` on edit; self-XSS only).
- ElevenLabs data-retention terms, before voice cloning is ever turned on.
- The 25 pre-existing failing tests and the `authService.test.ts` import crash.

<details><summary>Previous "Resume here" (superseded)</summary>

## ▶ Resume here

Project reinstated 2026-08-02. Investigation (step 1) is done — see
[Investigation](#investigation--completed-2026-08-02) for full results, all clean.
Two more code fixes landed the same day (auth guard, dead-credential cleanup) — see
[Done](#done) and [2026-08-02 follow-up review](#2026-08-02-follow-up-review).
All code remediation is committed on branch
**`security/api-key-exposure-remediation`**, not merged to `main` and not
deployed. Nothing has been run against a live project yet.

Remaining, in order:

1. ~~Investigate before anything else~~ — done, see below. Nothing unauthorized
   found.
2. ~~Delete anything unauthorized~~ — nothing found to delete.
3. **Decide the Vertex AI vs. Developer API question** — see
   [2026-08-02 follow-up review](#2026-08-02-follow-up-review). This gates
   whether mentor voice works after deploy; punted on 2026-08-02 as too big to
   resolve in-thread.
4. **Set the ElevenLabs secret and check the Remote Config flag** — see
   [Blocking](#blocking--must-complete-before-any-other-app-work). Easy to miss;
   the secret was renamed.
5. **Merge the branch and deploy.** `firebase deploy` now runs the functions build
   via the new `predeploy` hook, so the compiled `lib/` can't go stale again.
6. **Regenerate keys, restricted this time.** Referrer + API restrictions. Do not
   copy the old key's (nonexistent) restrictions.
7. **Test what has never run:** cloned-voice TTS, voice clone creation, and above
   all the Live API session token flow in mentor voice. `authTokens` is marked
   experimental in the SDK and is the least certain piece of this work.
8. **Add the regression guard** (last item under Blocking), then close this doc
   out and remove the `CLAUDE.md` stop banner.

Consider sending Google a short follow-up with what the audit logs showed — the
appeal offered this. The reinstatement log itself (`action: REINSTATE,
detectionType: NO_ABUSE`) is clean evidence worth citing.

---

</details>

## What happened

Google Cloud suspended the project for "abusive activity consistent with hijacked
resources." Suspension confirmed directly in the Cloud Console (not just via the
notification email).

Two separate paths were leaking the Gemini API key to the public:

1. **Build-time inlining into the client bundle.** `vite.config.ts` used `define`
   to substitute `process.env.API_KEY` with the literal key value. `define` is a
   text substitution, so the key was written as plaintext into `dist/` and served
   to every visitor of app.heredara.com. Three components called Gemini directly
   from the browser with it:
    - `components/VoiceProfileModal.tsx`
    - `components/onboarding/useVoicePreviewCache.ts`
    - `components/onboarding/OnboardingVoiceStep.tsx`

2. **`getEphemeralToken` returns the raw key.** Despite the name, the handler in
   `functions/handlers/searchHandlers.ts` returns the long-lived `GEMINI_API_KEY`
   secret verbatim to any authenticated caller. Consumed by `hooks/useMentorChat.ts`
   and `hooks/useMentorVoice.ts`.

`ELEVEN_LABS_API_KEY` was exposed by the same `define` mechanism as (1).

**Not** a source: the GitHub repo is private, no `.env` or service-account file was
ever committed, and the Firebase `apiKey` in `services/firebaseConfig.ts` is the
browser key that is safe to expose by design.

## Remediation status

### Done

- [x] Old Gemini keys deleted (all of them)
- [x] ElevenLabs key deleted
- [x] Gemini TTS moved server-side: new `generateSpeech` action in
      `functions/handlers/ttsHandlers.ts`, routed through `processAIRequest`, with a
      voice allowlist and text-length cap. All three call sites now use
      `generateSpeech()` from `services/geminiService.ts`.
- [x] `process.env.API_KEY` define removed from `vite.config.ts`
- [x] **`getEphemeralToken` removed entirely.** Replaced by two paths:
    - Mentor text chat (`hooks/useMentorChat.ts`) now calls the existing
      server-side `mentorChat` action. No credential reaches the browser at all.
      Token-by-token streaming was traded away for this; the reply arrives as one
      block behind the existing typing indicator.
    - Mentor voice (`hooks/useMentorVoice.ts`) now calls a new
      `createLiveSessionToken` action (`functions/handlers/liveHandlers.ts`) which
      issues a real ephemeral auth token via `genAI.authTokens.create()`:
      single-use, 30-minute cap, 2-minute window to open the session, and locked
      to the Remote Config live-audio model. The client uses it with
      `httpOptions: { apiVersion: 'v1alpha' }`, which ephemeral tokens require.
      Fails loudly if `VERTEX_AI_ENABLED` is set, since auth tokens are a
      Developer API feature and silently falling back to the raw key is the bug
      being fixed.
- [x] **ElevenLabs moved server-side.** New
      `functions/handlers/voiceCloneHandlers.ts` proxies both voice cloning and
      cloned-voice TTS behind `createVoiceClone` / `generateClonedSpeech` actions,
      reading a new `ELEVENLABS_API_KEY` Cloud Function secret.
      `services/elevenLabsService.ts` keeps its original public signatures
      (`generateSpeech` still returns an `ArrayBuffer`), so the three consumers
      were nearly untouched. `isElevenLabsConfigured` changed from a const to a
      function and is now driven by the `feature_voice_clone_enabled` Remote
      Config flag instead of key presence — which also gives us a kill switch.
      Upstream ElevenLabs error bodies are logged server-side but not echoed to
      clients, since they can carry account information.
- [x] **`define` is now empty of secrets, and `loadEnv` is gone from
      `vite.config.ts`.** It had been called with `''` as the third argument,
      which loads every variable regardless of the `VITE_` prefix — the thing that
      made inlining a secret so easy. Verified by building and grepping `dist/`:
      no ElevenLabs key, no `xi-api-key`, and the only `AIza` match is the Firebase
      browser key, which is public by design.
- [x] **Added a functions `predeploy` build hook to `firebase.json`.** There was
      none, `main` points at `lib/index.js`, and `functions/lib/` is committed —
      so `firebase deploy` would have shipped the stale compiled
      `getEphemeralToken` and none of these fixes. Rebuilt `lib/` and confirmed
      the old handler is gone from the output.
- [x] **(2026-08-02) `processAIRequest` now requires `request.auth`, not just
      `request.app`.** App Check proves the call came from our app build, not that
      anyone is signed in — `mentorChat`, `createVoiceClone`,
      `generateClonedSpeech`, `generateSpeech`, `semanticSearch`, and
      `createLiveSessionToken` had no user-auth requirement at all, so an
      unauthenticated caller with a valid App Check token could still run up cost
      against Gemini/ElevenLabs post-rotation. Not how the original key leaked,
      but the same class of problem (metered provider calls reachable without
      real authorization). Added a single check in `functions/index.ts` right
      after the App Check check, ahead of the action `switch`, so it covers every
      current and future action uniformly.
- [x] **(2026-08-02) Root `.env` cleaned out.** Contained three live-looking,
      unused credentials: `API_KEY` and `ELEVEN_LABS_API_KEY` (both dead — grepped
      the repo, nothing reads `process.env.API_KEY` or the old ElevenLabs var
      anymore) and `HF_TOKEN`, a Hugging Face token that was never referenced
      anywhere in the codebase and was never part of the original investigation.
      File never was committed to git (`.env` and `*.local` are gitignored;
      confirmed via `git log --all` for the path — clean history). Still,
      **rotate/revoke the Hugging Face token at huggingface.co/settings/tokens**
      if it's not otherwise needed — it fell outside this incident's scope
      entirely and its exposure history is unknown.

> Committed on `security/api-key-exposure-remediation` (`859c2cb`) as of
> 2026-07-20. Not merged to `main`, not deployed.
>
> **None of it has been run against a live project** — the suspension blocks
> deployment and testing. Everything typechecks and the test suite is at its
> pre-existing baseline (25 failed / 78 passed, identical on a clean tree), but
> the Live API token flow in particular is unexercised. Test voice chat first
> after reinstatement.

#### Files changed

New:

| File                                       | Purpose                           |
| ------------------------------------------ | --------------------------------- |
| `functions/handlers/ttsHandlers.ts`        | Gemini TTS voice previews         |
| `functions/handlers/liveHandlers.ts`       | Ephemeral Live API session tokens |
| `functions/handlers/voiceCloneHandlers.ts` | ElevenLabs clone + cloned TTS     |
| `docs/incident-2026-07-20-key-exposure.md` | This doc                          |

Modified — server: `functions/index.ts` (routing, `ELEVENLABS_API_KEY` secret),
`functions/handlers/index.ts`, `functions/handlers/searchHandlers.ts` (leaky
handler removed), `functions/types.ts`, `firebase.json` (predeploy hook).

Modified — client: `services/geminiService.ts` (new wrappers, `callCloudFunction`
exported), `services/elevenLabsService.ts` (rewritten as a facade),
`hooks/useMentorChat.ts`, `hooks/useMentorVoice.ts`, `hooks/useLegacyCloneChat.ts`,
`components/VoiceProfileModal.tsx`,
`components/onboarding/OnboardingVoiceStep.tsx`,
`components/onboarding/useVoicePreviewCache.ts`, `vite.config.ts`.

Modified — docs: `CLAUDE.md` (stop banner).

Also regenerated: `functions/lib/` (committed build output).

#### Behavior changes to be aware of

- **Mentor text chat no longer streams token-by-token.** Deliberate trade to get
  the credential off the client without building a streaming callable. The typing
  indicator still shows; the reply lands in one piece.
- **Voice cloning availability is now a Remote Config flag**
  (`feature_voice_clone_enabled`), not key presence, and fails closed before
  Remote Config fetches.
- **`isElevenLabsConfigured` is a function now**, not a const.

### 2026-08-02 follow-up review

A code-level security review (no deploy, no live calls — the project was still
suspended when it started) plus a post-reinstatement investigation, prompted by
wanting a second look before trusting the remediation. Findings not already
covered above:

- **OPEN DECISION — Vertex AI vs. Developer API mode.** `functions/.env` locally
  has `VERTEX_AI_ENABLED=true`. Under that mode, `liveHandlers.ts` throws on
  purpose rather than falling back to a raw key (ephemeral `authTokens` are a
  Developer API-only feature) — so **mentor voice chat will not work** if this
  value reaches whatever actually powers the deployed functions. Also,
  `functions/index.ts`'s Vertex branch passes
  `apiKey: process.env.GOOGLE_GENAI_API_KEY`, but nothing in `.env` defines that
  exact name (`.env` has `GOOGLE_API_KEY`, no `_GENAI_`) — moot either way, since
  `aiService.getGenAIClient`'s Vertex branch never reads `config.apiKey` at all
  (it uses ADC). Raised with the user 2026-08-02; explicitly deferred as too big
  to resolve in that conversation. **Needs a decision before step 7 (testing the
  Live API flow) in the Resume-here list** — pick Developer API mode (mentor
  voice works, lose Vertex's Zero Data Retention) or accept mentor voice staying
  disabled under Vertex until Google adds ephemeral-token support there.
- **Dependency vulnerabilities (`npm audit`).** Root: 10 findings (3 critical, 4
  high, 3 moderate) — `protobufjs`, `websocket-driver`, `ws`, `uuid`, all
  transitive. `functions/`: 23 findings, same families plus `google-gax` /
  `@google-cloud/firestore` chains. These are build/SDK-tooling dependencies, not
  obviously reachable from user input in this app, so lower priority than the
  items above — but `npm audit fix` (non-force) is available for some of them and
  is worth running before the next deploy. Not run as part of this review since
  it touches the lockfile beyond the three requested items.
- **No XSS sinks found.** Grepped `components/` for `dangerouslySetInnerHTML`,
  `eval(`, `new Function(` — no matches.
- **Legacy Portal (`functions/legacyPublicApi.ts`) noted but not audited.** It's
  an intentionally unauthenticated `onRequest` endpoint (no App Check, no
  Firebase Auth) protected by an `accessKey`/`legacyKey` pair, IP rate limiting,
  and access logging. Two things worth a closer look sometime, neither part of
  this incident: `legacyKey` comparison (`!==`) isn't constant-time, and the
  `entriesForLinkedUser`/`getMedia` actions trust a client-supplied `uid` once a
  `legacyAccessLinks/{uid}_{accessKey}` doc exists, without re-verifying a
  Firebase ID token. Pre-existing design, unrelated to the key exposure — flagged
  for a future pass, not fixed here.

### Investigation — completed 2026-08-02

Run via authenticated `gcloud`/`gh` CLI the day the project came back. Per
Google's [compromised credentials guidance](https://docs.cloud.google.com/docs/security/compromised-credentials).
Only the API-key portions apply to us; we issued no service account keys, OAuth
client secrets, or gcloud credentials in connection with this exposure.

- [x] **Logs Explorer.** `abuseevent.googleapis.com/abuse_events` has exactly one
      entry: `action: REINSTATE, detectionType: NO_ABUSE` on 2026-07-21 — Google's
      own system found no new abuse on review. `cloudaudit.googleapis.com/activity`
      for the last 60 days shows only the project owner's own actions
      (the four `ApiKeys.DeleteKey` calls from the original remediation, plus a
      `cloudbilling` enable from 2026-06-27) — no unfamiliar principal anywhere.
      Note: `generativelanguage.googleapis.com` Data Access logs returned nothing —
      Data Access audit logging isn't enabled for that API on this project, so we
      have no request-level record of the abusive traffic itself, only the
      account-level evidence above. **Consider enabling Data Access audit logs for
      `generativelanguage.googleapis.com`** so a future incident has real traffic
      evidence instead of just the abuse-detection summary.
- [x] **Security Command Center → Findings.** `gcloud scc findings list` requires
      an org/folder parent this project doesn't have (personal project, no
      organization) — not available on this account tier. Not a gap we can close;
      noting it as inconclusive rather than clean.
- [x] **Unauthorized resources.** Zero Compute Engine instances, zero disks, in any
      state. Storage buckets are all recognizable (Cloud Functions build buckets,
      Firebase Storage, Cloud Build, our own `heirloom-firestore-backups`) — none
      unexplained. Confirms Google's own note: an API key alone didn't grant
      resource creation.
- [x] **IAM & Admin → Service Accounts.** Only the three expected service accounts
      (App Engine default, `firebase-adminsdk`, Compute default). IAM policy
      bindings are all standard Google service agents plus
      the project owner's account as owner — nothing else. User-managed
      (exportable) keys exist only on `firebase-adminsdk-fbsvc`, both created
      2025-12-10/13 — well before the incident, consistent with normal local-dev
      setup, not attacker-issued. They never expire, which is worth rotating as
      routine hygiene but isn't incident fallout.
- [x] **GitHub secret scanning.** Checked via `gh api repos/.../<repo>` with admin
      access — `security_and_analysis` is null, meaning **it is not currently
      enabled**. Still open; enable it in Settings → Code security (requires repo
      owner action, not done as part of this review).

### Blocking — must complete before any other app work

- [ ] **Set the `ELEVENLABS_API_KEY` secret** before deploying, or voice cloning
      returns "not configured":
      `firebase functions:secrets:set ELEVENLABS_API_KEY`
      Note the rename — the old client-side env var was `ELEVEN_LABS_API_KEY`
      (with the underscore); the Cloud Function secret is `ELEVENLABS_API_KEY`.
      ~~`ELEVEN_LABS_API_KEY` can be deleted from `.env`~~ — done 2026-08-02, see
      below.
- [ ] **Confirm `feature_voice_clone_enabled` is true in Remote Config.** Voice
      cloning availability now keys off this flag rather than key presence, and
      `isElevenLabsConfigured()` fails closed if Remote Config has not fetched.
- [ ] **Redeploy.** The bundle currently served at app.heredara.com still contains
      the old key strings. They are inert now that the keys are deleted, but the
      build must be replaced before new keys are issued.
- [ ] **Regenerate keys** (blocked on appeal resolution).
- [ ] **Restrict the new keys** in Cloud Console → APIs & Services → Credentials:
      HTTP referrer restrictions (`app.heredara.com/*`, localhost for dev) and API
      restrictions limited to only the APIs actually needed. An unrestricted key is
      what made theft immediately exploitable.

      > Google's guidance says to recreate a key "matching the original's
      > restrictions." Do **not** do that here — the original had none, and that is
      > precisely the defect. The replacement must be more restricted than what it
      > replaces.

- [ ] **Add a guard** so this cannot regress — a build-time check or lint rule that
      fails if a secret-looking value reaches `define`, and a review note that no
      AI provider key may be referenced from `components/` or `hooks/`.

## Appeal text (submitted)

Archived here as the record of what we told Google. The Cloud Console appeal form
was a single free-text field, not the four separate prompts the notification email
implied.

Note the commitments in it — steps 4–8 and the offer to report back on the audit
logs. If reinstated, following through matters; the appeal is the reason the
[Resume here](#-resume-here-when-the-appeal-comes-back) ordering puts
investigation before key regeneration.

---

> Your assessment is correct, and we have identified the exact exposure in our own
> code.
>
> CAUSE
>
> Our Gemini API key was published in our public client-side JavaScript bundle. Our
> Vite build configuration used the `define` option to substitute the key into
> browser code at build time. Because `define` performs literal text substitution,
> the key was written in plaintext into our deployed bundle and served to every
> visitor of app.heredara.com, where it could be read from the page source. Three
> components used it to call the Generative Language API directly from the browser
> for text-to-speech voice previews.
>
> We also found a second path: a Cloud Function endpoint named `getEphemeralToken`
> was returning the long-lived API key verbatim to authenticated clients, rather
> than issuing a short-lived token as its name implied.
>
> We have no indication that our Google Cloud account, our IAM configuration, or
> our service accounts were accessed. Our source repository is private and no
> service account credentials were ever committed to it. The exposure was limited
> to API keys published through our own application code.
>
> This was not intentional and we received no benefit from the activity. Heredara
> is a personal journaling application; we use the Gemini API for transcription,
> entry analysis, and voice previews on behalf of signed-in users. We have no
> legitimate use for the traffic volume that triggered this suspension.
>
> REMEDIATION ALREADY COMPLETED
>
> 1. Deleted all affected API keys (Gemini and ElevenLabs) immediately upon
>    discovery. No active keys remain on the project.
> 2. Removed the build configuration that inlined the key into the client bundle.
> 3. Moved the three browser-side Gemini calls to a server-side Cloud Function,
>    where the key is held as a Cloud Function secret and never sent to the client.
>    The new endpoint validates inputs against an allowlist and caps request size.
>
> WHAT WE HAVE NOT YET BEEN ABLE TO DO
>
> We want to be straightforward about this rather than claim work we have not done.
> Your Next Steps ask us to review activity on the account and delete any
> unauthorized resources. While the project is suspended, every Cloud Console page
> redirects to this appeal form, so we cannot reach Logs Explorer, Security Command
> Center, IAM, or any resource listing. We have therefore been unable to review the
> audit logs, quantify the unauthorized traffic, or confirm whether any
> unauthorized resources exist.
>
> If reinstated, our first actions — before issuing any new key — will be to review
> the audit logs in Logs Explorer, check Security Command Center findings, and
> inspect Compute Engine, App Engine, Cloud Storage, and IAM service accounts for
> anything we did not create, removing anything unauthorized. We are glad to report
> back on what we find.
>
> REMEDIATION PLANNED BEFORE WE RESTORE SERVICE
>
> 4. Replacing the `getEphemeralToken` endpoint so no long-lived credential is ever
>    returned to a client.
> 5. Moving our remaining third-party API calls server-side on the same pattern.
> 6. Redeploying so the publicly served bundle contains no key material.
> 7. Issuing new keys only after the above is complete, with HTTP referrer
>    restrictions and per-API restrictions applied, so that a leaked key cannot be
>    used from outside our own domain. The original key had no restrictions, which
>    is what made it exploitable once exposed.
> 8. Adding a build-time check that fails the build if credential-shaped values are
>    injected into client code, so this cannot regress.
>
> We understand why this was flagged and we are treating it as our error. We would
> appreciate reinstatement so that we can complete the review you have asked for
> and redeploy the corrected application.

---

## Notes

- Google recommends separating credentials from source code via Secret Manager.
  We already do this correctly: `functions/index.ts` uses
  `defineSecret('GEMINI_API_KEY')`, which is Secret Manager-backed. The server-side
  architecture was never the problem — the defect was client-side code reaching
  around it. No change needed here.
- The original notification email is a plausible phishing template as well as a
  plausible genuine notice. Suspension was confirmed independently in the Cloud
  Console. Always navigate to console.cloud.google.com directly rather than
  following links in the email.
- Pre-existing test failures: 25 failed / 78 passed on `npm run test -- --run`.
  Verified identical on a clean tree — unrelated to this work.

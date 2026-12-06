# Task 5: Legacy portal audit (code-only, read-only)

2026-10-21. Read `functions/legacyPublicApi.ts`, `firestore.rules`, and the client code
that creates portals (`components/legacy/ConfigSection.tsx`, `services/dbService.ts`,
`services/legacyService.ts`). **No requests were sent to the live endpoint**, and nothing
was patched.

> **Update 2026-10-22: code fixes made on this branch, not yet deployed.** They were
> revised after independent review.
>
> - **P1:** `link`, `checkAccess`, `entriesForLinkedUser` and `getMedia` now take the uid
>   from a verified Firebase ID token (`Authorization: Bearer`), never from the request
>   body. Revoked tokens are rejected too, via `verifyIdToken(token, true)`.
> - **P5 (fixed):** linked access now re-checks that the owner's portal is still enabled
>   for that link, in `checkAccess`, `entriesForLinkedUser` and `getMedia`.
> - **P2:** `crypto.timingSafeEqual`.
> - **P3:** the per-IP limit is still spoofable. Fixing it needs the real proxy chain,
>   which can't be confirmed without live requests.
>     - The metered `chat` action now also has a per-`accessKey` limit. It is applied only
>       after the keys validate, so someone with just the URL can't use it to lock the real
>       recipient out. The first version of this fix applied it before validation, which
>       created exactly that lockout.
>     - The limiter's memory is now a real hard cap (oldest entries are evicted).
> - **P6 (fixed):** `chat` caps history at 40 turns and each message at 8,000
>   characters, and only accepts the roles `user` and `model`.
> - **P4: still open, and it decides whether the fix is complete.** Check the published
>   Firestore rules in the console.
>
> None of this has run against a live project. After deploy, run the portal checks listed in this audit.

> **Update 2026-11-12: follow-up fixes on `fix/legacy-portal-followups`, not merged or
> deployed.** Reviewed independently (pass with concerns; the concerns were then fixed,
> except those listed under "Still open").
>
> - **P3 (rate limit):** `X-Forwarded-For` is now read from the right. The last hop
>   (appended by Google's front end, unforgeable) gets a loose cap of 120/min; the hop
>   before it (the visitor, as Hosting forwards it) gets the strict 20/min. IPv6 is keyed
>   by /64. `legacy_access_logs` now records both hops (`ip` and `edge`).
> - **P4a (index sync):** the client-side sync is removed and the rules stay deny-all.
>   A Firestore trigger, `onLegacyConfigChange`, maintains `legacyPortalIndex` from
>   `users/{uid}.legacyConfig`. It never overwrites or deletes another owner's entry.
> - **CORS:** only `app.heredara.com` and the project's `web.app` / `firebaseapp.com`
>   origins. Any other `Origin` gets 403. The Vite dev proxy drops `Origin`.
> - **Key change revokes links:** a link stores a SHA-256 fingerprint of the legacy key it
>   was made with and is refused when the live key differs. **Links made before this
>   have no fingerprint and are refused**, so the existing linked accounts must enter
>   the key once more.
> - **Unencrypted media under the CSP:** audio is a signed URL, and `media-src` now
>   allows `storage.googleapis.com` for this project's bucket path only. Images are
>   returned inline as `data:` URLs (8 MB cap), with no CSP change.
>
> **After deploy:**
>
> 1. Run the backfill once (it only creates missing entries), from `functions/`:
>    `npx ts-node scripts/migrateLegacyPortalIndex.ts`.
> 2. Confirm the proxy chain the rate limiter assumes. Open a portal through
>    app.heredara.com, enter a key, then look at the newest `legacy_access_logs`
>    document: `ip` should be your own public address and `edge` a Google address. If
>    `ip` is not your address, the strict limit is keyed on the wrong hop; say so
>    before relying on it.
> 3. Repeat the portal checks above, plus: play audio and open an image on an entry that is not
>    encrypted.
>
> **Still open (accepted for now):**
>
> - ~~The `X-Forwarded-For` shape through Hosting is assumed, not observed (step 2).~~
>   **Confirmed 2026-11-14** after deploy: through app.heredara.com, `ip` was the
>   visitor's own address and `edge` a Google proxy address.
> - Someone who knows a recipient's address can call the function URL directly with
>   that address forged as the visitor hop and use up that recipient's 20/min. It
>   costs the recipient a minute of 429s and exposes nothing.
> - The limiter is still in memory per instance.
> - Hosting preview channels and the local Hosting emulator are not on the CORS
>   allowlist, so the portal API refuses them.
> - Changing a key back to an earlier value makes links made under that value valid
>   again.

## Summary

| #   | Issue                                                                             | Verdict                                                                                                                                    | Severity                                     |
| --- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| P1  | `entriesForLinkedUser` / `getMedia` / `checkAccess` trust a client-supplied `uid` | **Exploitable, with preconditions**: needs the portal URL plus the linked recipient's Firebase UID. No legacy key and no sign-in required. | High: returns decrypted entries and media    |
| P2  | Non-constant-time `legacyKey` comparison                                          | **Not exploitable**                                                                                                                        | Informational                                |
| P3  | (new) IP rate limit uses the client-controlled `X-Forwarded-For` value            | **Exploitable**, but it does not lead to data                                                                                              | Medium: cost/DoS only                        |
| P4  | (new) Whether the deployed Firestore rules match the repo                         | **Can't tell from the code**                                                                                                               | Decides whether P1 becomes worse (see below) |

**Escalation (plan rule):** P1 is a way to read a user's journal without one of the two
keys the portal is supposed to require. Per the plan, work stopped here for your decision
on an interim mitigation, before Tasks 6 and 7.

## P1: client-supplied `uid` is trusted after linking

**What the code does.** The `link` action requires both keys
(`legacyPublicApi.ts:593`). It then writes `legacyAccessLinks/{uid}_{accessKey}` for
whatever `uid` the caller sends, and never verifies a Firebase ID token
(`:583`, `:603-625`). After that, three actions accept just `accessKey` plus `uid`:

- `entriesForLinkedUser` (`:685-741`) checks only that the link document exists (`:695-703`).
  If no `legacyKey` is sent, it **looks up the recipient's legacy key from the owner's
  config** (`:708-726`), unwraps the master key, and returns the last 50 entries,
  **decrypted** (`getEntriesForLegacy`, `:239-330`).
- `getMedia` (`:743-904`) works the same way and returns decrypted audio and images as
  data URLs, or signed URLs (`:794-847`, `:883-897`).
- `checkAccess` (`:645-683`) returns `ownerUid`, names, the dedication message and the
  voice ID.

**What an attacker needs.**

1. The portal's `accessKey`. It is the URL path itself:
   `${origin}/legacy/${accessKey}` (`ConfigSection.tsx:638, 666`). Anyone the link is
   forwarded to, or anyone who sees it in browser history, has it.
2. The **Firebase UID** that was linked. It is random (28 characters) but is not treated
   as a secret: it appears in Storage paths, logs, and the link document. Also, anyone who
   ever held both keys could have linked a UID they made up (for example `"x"`), which turns
   the pair (`accessKey`, `"x"`) into a permanent credential.

**What they don't need:** the legacy key, a sign-in, or App Check. The second factor is
checked once, at link time, and is never needed again.

**What they can't do (based on the repo's rules):** create their own link document. The
`firestore.rules` default-deny (`:6-8`) covers `legacyAccessLinks`, so only the server's
`link` action can write one. See P4.

**Why it's ranked "exploitable with preconditions" rather than open:** both keys are
`uuidv4()` from the `uuid` package (`ConfigSection.tsx:35, 686-687`), about 122 bits each,
so nobody can guess their way in. The exposure is to anyone who gets hold of the portal URL
and a linked UID.

**Possible interim mitigations, for your decision (none applied):**

- Require a Firebase ID token on `link`, `checkAccess`, `entriesForLinkedUser` and
  `getMedia`. Verify it with `admin.auth().verifyIdToken`, and use the token's `uid`
  instead of `req.body.uid`. This is the real fix and is small: four call sites plus the
  client sending `Authorization`.
- Or, short-term: require `legacyKey` on those actions too. This removes the
  server-side key lookup at `:708-726` and `:794-802`.
- Or: disable the portal (`portalEnabled: false` / remove `legacyPortalIndex` docs) until
  W4 Shareability.

## P2: non-constant-time `legacyKey` comparison

`legacyPublicApi.ts:221`: `portal.recipient.legacyKey !== legacyKey`.

**Not exploitable.** A timing attack would have to measure a difference of nanoseconds
between string comparisons. That signal sits under several milliseconds of network
jitter, plus two Firestore reads per request (`:159`, `:166`), and the key has about
122 random bits. Switching to `crypto.timingSafeEqual` is free hygiene, but nothing
depends on it.

## P3: the rate limit can be bypassed (new finding)

`legacyPublicApi.ts:428-431` takes the **first** `X-Forwarded-For` value. That value
comes from the client; Google's front end appends the real address _after_ whatever the
client sent. So sending a random `X-Forwarded-For` on each request skips the 20-per-minute
limit (`:104-123`). The limiter is also in memory per instance, so it resets on cold start
and isn't shared across instances.

**Exploitable, but it does not lead to data.** Key guessing stays infeasible (P1), and the
expensive action (`chat` → Gemini) still requires valid keys (`:524-530`). What it allows
is unthrottled requests to a 4 GiB function: cost and log noise. The fix is to use the
right-most hop added by Google, or `req.ip`, and/or a shared counter.

## P4: deployed rules vs. repo rules (can't tell from the code)

The repo's `firestore.rules` denies all client access to `legacyPortalIndex` and
`legacyAccessLinks`. But the client writes `legacyPortalIndex` directly
(`services/dbService.ts:475-517`) and swallows the error (`:514-516`). Either:

- **(a)** the deployed rules match the repo. Then the index sync has been failing
  silently, and portals created after `functions/scripts/migrateLegacyPortalIndex.ts` ran
  have no index document and can't be opened. Or
- **(b)** the deployed rules are different and allow client writes there. If they also
  allow client writes to `legacyAccessLinks`, **P1 becomes much worse**. Any signed-in
  user could create `{theirUid}_{anything}` with `ownerUid` set to a victim, and
  `entriesForLinkedUser` would decrypt the victim's entries. It needs only the victim's
  UID and recipient ID, with **no portal keys at all**, because the action never checks
  that the `accessKey` belongs to `ownerUid`.

**After the fix** (from the independent review): if case (b) holds, a forged link
document still works, though the attack now also needs the victim's portal URL. Linked
access checks that the `accessKey` maps to that owner's live portal, and a forged document
can point at it. **There is also a read-side angle the first version missed.** The client
queries `legacyPortalIndex` (`services/dbService.ts:481-483`). If the published rules
allow that read, every portal's `accessKey` can be listed, which removes the "needs the
portal URL" precondition entirely.

**Check (read-only, yours):** Firebase console → Firestore → Rules. Compare the published
rules with `firestore.rules`. If they allow any client read or write of
`legacyAccessLinks` or `legacyPortalIndex`, treat it as urgent. The deploy publishes the
repo's deny-all rules, which close it.

## Other notes (not exploitable, recorded for W4)

- `link` writes `{ role: 'recipient' }` onto `users/{uid}` (`:628-629`).
    - Before the fix, the `uid` came from the request body. Anyone holding both portal keys
      (no sign-in needed) could set that field on any user document.
    - The fix takes the `uid` from the verified token, so it now only touches the caller's
      own document.
    - Nothing in the client reads `role`.
- **Missed in the first version (P5, fixed):** linked access ignored `portalEnabled`, so
  disabling a portal never cut off recipients who had already linked.
- **Missed in the first version (P6, fixed):** `chat` accepted an unbounded, unvalidated
  `history`, so a key holder could make each Gemini request arbitrarily expensive.
- The server stores each recipient's `legacyKey` in plaintext in the owner's
  `users/{uid}.legacyConfig` and uses it to unwrap the master key (`:708-726`). So for
  portal-shared entries, the "end-to-end" encryption is a server-held key, not E2E.
  This is a design point for W4, not a bug.
- The portal clone chat sends content through the Gemini Developer API, not Vertex
  (`:547-548`). That is covered as B2 in `zdr-data-path-audit.md`.

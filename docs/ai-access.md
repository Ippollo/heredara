# AI access: invite-only allowlist (alpha)

**Status: server side implemented** (`functions/src/aiAccess.ts`). Only allowlisted users can use any AI. Everyone can still sign up and record: recordings save, but no model runs for them.

## Rules

- Waitlisted users get no AI at all: no trial, no transcription.
- An operator grants access per user, by email or uid, after the user has signed up (`functions/scripts/grant-ai-access.ts`).

## Where it is checked

| Path                                                        | Waitlisted user                                                                                                                                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `processAIRequest`, every metered action                    | Refused **before** the usage counter, so no cap slot is used. `permission-denied`, message "AI features are invite-only during the alpha. You're on the waitlist.", details `{ reason: 'ai-waitlist' }` |
| `processAIRequest` `getUsage`, `getAiAccess` (uncounted)    | Allowed. `getAiAccess` returns `{ success: true, data: { allowed, enforced } }` for the UI                                                                                                              |
| `onEntryChange`                                             | Skips both the Mentor memory sync and the core-profile rebuild, silently (logged at info)                                                                                                               |
| Legacy portal `chat` (checked against the portal **owner**) | 403 `{ success: false, error: "Chat isn't available for this portal yet." }`, before the chat cap is counted; no model call                                                                             |

Every check fails closed: a failed doc read means no access.

## Storage

`users/{uid}/aiAccess/status`: `{ granted: true, grantedAt: <server timestamp>, note?: string }`. A revoke sets `granted: false` and `revokedAt`, keeping the doc. Only `granted === true` counts.

Firestore rules: the owner can read it, no client can write it (`aiAccess` is in the server-only list with `aiUsage` and `mentorMemory`). It sits under `users/{uid}`, so `deleteAllUserData`'s `recursiveDelete` removes it with the account; no extra deletion code.

## The switch

Remote Config boolean `feature_ai_allowlist_enforced`, default `true` in `DEFAULT_CONFIG` (`functions/src/config.ts`). It fails closed: only an explicit false (`false` or the string `"false"`) turns enforcement off. A missing parameter, any other value, or a Remote Config failure means enforced. The value goes through the 5-minute server cache, so a change takes up to 5 minutes. With it off, everyone has AI again and `getAiAccess` returns `{ allowed: true, enforced: false }`.

## Operator script

Run from `functions/` after `gcloud auth application-default login` (tsx is fetched by npx):

```bash
npx tsx scripts/grant-ai-access.ts --project <id> grant <email|uid> [--note "..."]
npx tsx scripts/grant-ai-access.ts --project <id> --revoke <email|uid>
npx tsx scripts/grant-ai-access.ts --project <id> --list
npx tsx scripts/grant-ai-access.ts --project <id> --waitlist
```

An email is resolved with `getAuth().getUserByEmail`; a uid is checked with `getUser`, so the user must have signed up. `--list` prints uid and email of every granted user (it reads the `aiAccess` collection group and filters in the script, so no collection-group index is needed). A grant or revoke applies on the user's next AI call.

`--waitlist` shows who is waiting: every Auth account without `granted: true`, oldest sign-up first, after a count. Each line has the uid, email and sign-up date (UTC), plus any of `revoked` (had access, then lost it), `unverified` (email not verified) and `disabled`. It only reads.

## Rollout order

1. **Before deploying**, grant the owner and every current tester (the script writes Firestore directly; it works before the functions deploy). Check with `--list`.
2. Deploy rules and functions (from the repo root: `npm run build`, then `firebase deploy`).
3. Ship the client that handles `permission-denied` / `ai-waitlist` and calls `getAiAccess`.

If step 1 is skipped, everyone, the owner included, loses AI the moment the functions deploy. To back out without a deploy, set `feature_ai_allowlist_enforced` to `false` in Remote Config.

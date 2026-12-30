# Self-hosting setup

This guide takes you from nothing to your own deployed copy of Heredara. You need
Node.js 22, the [Firebase CLI](https://firebase.google.com/docs/cli) (`npm install -g
firebase-tools`, then `firebase login`) and a Google account that can enable billing.

Read the security rules in [AGENTS.md](../AGENTS.md) first. The short version: no AI key
ever goes in client code or in `functions/.env`, and the AI runs on Vertex AI with
service-account auth.

## 1. Create a Firebase project

1. In the [Firebase console](https://console.firebase.google.com), create a project.
2. Upgrade it to the **Blaze** (pay as you go) plan. Cloud Functions and Vertex AI need it.
   Set a budget alert in Google Cloud Billing: AI calls cost money (see
   [ai-usage-limits.md](ai-usage-limits.md) for the caps that limit this).
3. Add a **Web app** (Project settings > General > Your apps). Keep the config snippet
   (`apiKey`, `projectId`, `storageBucket`, `appId`): step 7 uses it.
4. Point the CLI at the project. `.firebaserc` is untracked (it holds your project id).
   The repo ships `.firebaserc.example` as a template; either copy it to `.firebaserc`
   and edit the id, or let the CLI write the file:

    ```bash
    firebase use --add          # pick your project, alias it "default"
    ```

Functions run in `us-central1` (the default region, and where the AI client points).
Pick a Firestore location that works with it, for example `nam5` or `us-central1`.
Firestore-triggered functions must be near the database, and a location can't be changed
later.

## 2. Enable Auth, Firestore and Storage

- **Authentication** > Sign-in method: enable **Email/Password** and **Google**. Under
  Settings > Authorized domains, add every domain you will serve the app from (your
  `<project-id>.firebaseapp.com` and `.web.app` domains are there already; add a custom
  domain in step 10).
- **Firestore Database**: create it in production mode. The rules and indexes in the repo
  (`firestore.rules`, `firestore.indexes.json`) are deployed in step 11.
- **Storage**: create the default bucket. Its name goes into
  `VITE_FIREBASE_STORAGE_BUCKET` (for new projects it ends in `.firebasestorage.app`).
  `storage.rules` is deployed in step 11. It limits uploads to 100 MB for audio and 15 MB
  for images.

## 3. Set up App Check with reCAPTCHA Enterprise

`processAIRequest` requires an App Check token, so the app will not work without this.

1. In the Google Cloud console for the same project, enable the **reCAPTCHA Enterprise
   API** and create a **website** key. Add the domains you serve from, and `localhost`
   for development.
2. In the Firebase console, App Check > Apps: register your web app with the
   **reCAPTCHA Enterprise** provider and paste that key.
3. The key (the public site key, not a secret) goes into `VITE_RECAPTCHA_SITE_KEY` in
   step 7.
4. For local development, App Check will reject requests from `localhost` unless you
   register a debug token: set `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` in the browser
   console before the app loads, copy the token it logs, and add it under App Check >
   Apps > Manage debug tokens.

The functions enforce App Check in code (`enforceAppCheck: true`), so you don't need to
turn on enforcement in the console for them.

## 4. Enable Vertex AI

1. In the Google Cloud console, enable the **Vertex AI API** for the project.
2. The functions call Gemini as the function's runtime service account. For 2nd-gen
   functions that is the default compute service account
   (`<project-number>-compute@developer.gserviceaccount.com`). In IAM, check that it has
   **Vertex AI User** (`roles/aiplatform.user`), and that it can read Remote Config and
   use Firestore and Storage. The Editor role the account gets by default covers the
   last three, but not necessarily Vertex AI under a stricter organization policy.
3. **Keep the Gemini Developer API disabled.** Under APIs & Services, make sure
   "Generative Language API" (`generativelanguage.googleapis.com`) is not enabled, and
   don't create a Gemini API key. If you ever must create a Google API key, restrict it by
   referrer and by API. The code runs on Vertex unless `VERTEX_AI_ENABLED=false`.

## 5. Create the `GEMINI_API_KEY` secret

The functions declare a Secret Manager secret named `GEMINI_API_KEY` (`defineSecret`), and
`firebase deploy` fails if it doesn't exist. In Vertex mode its value is never used, so
store a placeholder:

```bash
firebase functions:secrets:set GEMINI_API_KEY
# When prompted for the value, enter:  unused-vertex-mode
```

The placeholder keeps the declaration satisfied without any real key existing anywhere.
This is deliberate: the 2026 incident was a leaked key, and a key that doesn't exist
can't leak. Never put a real key here to "make it work".

## 6. Configure the functions (`functions/.env`)

Copy the example and edit it:

```bash
cp functions/.env.example functions/.env
```

| Variable            | Meaning                                                                                                                                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VERTEX_AI_ENABLED` | `true` to use Vertex AI. Anything other than `false` means on.                                                                                                                                                                                                    |
| `PROTECTED_UIDS`    | Comma-separated Firebase Auth user ids that account deletion must never delete. Empty protects nothing. You can only know your uid after you sign up; add it then and redeploy.                                                                                   |
| `ALLOWED_ORIGINS`   | Comma-separated extra browser origins allowed to call the public legacy portal API, such as `https://app.example.com`. `https://<project-id>.web.app` and `https://<project-id>.firebaseapp.com` are always allowed (the project id comes from `GCLOUD_PROJECT`). |

`functions/.env` is gitignored, and `firebase deploy` uploads it as plain environment
variables. It is for non-secret configuration only.

## 7. Configure the client (`.env.local`)

```bash
cp .env.example .env.local
```

Fill in the values from the web app config (step 1) and App Check (step 3):

| Variable                       | Value                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| `VITE_FIREBASE_API_KEY`        | `apiKey` from the web app config                                                              |
| `VITE_FIREBASE_PROJECT_ID`     | Your project id                                                                               |
| `VITE_FIREBASE_STORAGE_BUCKET` | `storageBucket` from the web app config                                                       |
| `VITE_FIREBASE_APP_ID`         | `appId` from the web app config                                                               |
| `VITE_FIREBASE_AUTH_DOMAIN`    | Production sign-in domain (see section 10), or leave empty for `<project-id>.firebaseapp.com` |
| `VITE_RECAPTCHA_SITE_KEY`      | The reCAPTCHA Enterprise site key                                                             |
| `VITE_SENTRY_DSN`              | Optional Sentry DSN                                                                           |

These are public values by design. Vite inlines them into the bundle, and also into the
Content-Security-Policy in `index.html` (the Cloud Functions URL, the Storage bucket and
the sign-in domain). The `%VITE_FIREBASE_PROJECT_ID%` and `%VITE_FIREBASE_STORAGE_BUCKET%`
placeholders are filled by Vite, and the sign-in domain by `vite-plugins/authDomainCsp.ts`.
The app reads them in `services/firebaseConfig.ts`, which throws a clear error at start-up if
a required one is missing. `.env.local` is gitignored. The Firebase web config lives in env,
not in code. CI builds with placeholder values (`.github/workflows/ci.yml`).

The Firebase `apiKey` starts with `AIza`, like a Google API key. It is a browser
identifier, not a secret, and `secretGuard` allows exactly the value you put in
`VITE_FIREBASE_API_KEY` and nothing else that looks like a key. Don't put any other key
in a `VITE_` variable: variable names containing words such as `KEY`, `SECRET` or
`TOKEN` are rejected by the build (the Firebase and reCAPTCHA names above are the only
exceptions).

### Optional: Sentry error reports and source maps

With `VITE_SENTRY_DSN` set, the app sends errors to Sentry. The Content-Security-Policy
in `index.html` allows Sentry's US ingest host (`https://*.ingest.us.sentry.io`); for an
organization in Sentry's EU region, change it to `https://*.ingest.de.sentry.io`.

To make production stack traces readable, let `npm run build` upload source maps. Create
an organization auth token in Sentry (Settings > Organization Tokens) and put it in a
`.env.sentry-build-plugin` file in the repo root, which git ignores:

```
SENTRY_AUTH_TOKEN=sntrys_...
SENTRY_PROJECT=<your-project-slug>
```

The build then generates hidden source maps, uploads them with a release named after the
current git commit, tells the SDK that release, and deletes the `.map` files from `dist/`
so none are deployed. `vite.config.ts` does this by adding `sentryVitePlugin`
(`@sentry/bundler-plugins`). Leave `build.sourcemap` unset, or the maps stay in `dist/` and
get deployed. Never put the token in a `VITE_` variable or `define`. The token is read only
by the build process and never reaches the bundle (`secretGuard` fails the build if a Sentry
token appears in it). Without the file or a `SENTRY_AUTH_TOKEN` environment variable, the
build skips all of this.

## 8. Set up Remote Config

The functions read model names and flags from the Remote Config template's default
values (Firebase console > Remote Config), with a 5-minute cache. A change takes up to 5
minutes to reach running functions, and the browser re-fetches at most once an hour. If
a parameter is missing or Remote Config can't be read, the code defaults apply, so you
only need to create the ones you want to change.

Defaults (`DEFAULT_CONFIG` in `functions/src/config.ts`):

| Parameter                      | Default                       | Used for                                                           |
| ------------------------------ | ----------------------------- | ------------------------------------------------------------------ |
| `ai_model_transcription`       | `gemini-3.8-flash`            | Listed in the defaults; transcription uses `ai_model_single_entry` |
| `ai_model_single_entry`        | `gemini-3.8-flash`            | Transcription, entry analysis, journal search                      |
| `ai_model_multi_entry`         | `gemini-4-argon`              | Insights and the core profile                                      |
| `ai_model_creative`            | `gemini-4-argon`              | Writing the image prompt for Memory Scape                          |
| `ai_model_chat`                | `gemini-3.8-flash`            | Mentor and portal chat                                             |
| `ai_model_image_generation`    | `gemini-3.1-flash-lite-image` | Memory Scape image generation                                      |
| `ai_model_image_edit`          | `gemini-3.1-flash-lite-image` | Memory Scape when a profile photo is used                          |
| `ai_timeout_seconds`           | `540`                         | Listed in the defaults; not read by the functions today            |
| `feature_memory_scape_enabled` | `false`                       | Image generation. Off by default; the server enforces it too       |
| `ai_thinking_level`            | `HIGH`                        | Global thinking level (`minimal`, `low`, `medium`, `high`)         |

Optional parameters that are not in the defaults:

- `ai_thinking_level_<task>` overrides the thinking level for one task. The tasks are
  `biographer`, `themes`, `archivist`, `singleEntry`, `creative`, `chat` and `search`.
  Without it, `creative` (the Memory Scape image description) and `chat` (the Mentor) use
  `low`, and `archivist` (the profile behind Insights) uses `medium`; the rest use
  `ai_thinking_level`.
- `ai_model_embedding` overrides the Mentor's embedding model (default
  `gemini-embedding-001`).
- `ai_usage_limits` is JSON that overrides the per-user AI caps, for example
  `{"image":{"day":20}}`. It is merged over the defaults in `functions/src/usageLimits.ts`
  (per UTC day, images also per month: `transcribe` 10, `analyze` 20, `mentor` 75,
  `search` 25, `insight` 10, `image` 5 a day and 100 a month, `portalChat` 50,
  `profileRebuild` 6). A cap of `0` turns that group off, and invalid JSON falls back to
  the defaults. See [ai-usage-limits.md](ai-usage-limits.md).

The model names above are the author's current choices. Use model ids that exist in your
Vertex AI region.

## 9. Optional: a Firestore TTL policy for usage counters

The usage counters (`users/{uid}/aiUsage/...`) carry an `expireAt` timestamp 90 days
after their period ends. To have Firestore delete old ones automatically, create a TTL
policy on the collection group `aiUsage`, field `expireAt` (Firestore > Time-to-live, or
`gcloud firestore fields ttls update expireAt --collection-group=aiUsage --enable-ttl`).
Without it, nothing breaks; the old documents just stay.

Legacy portal access logs (`legacy_access_logs`, which hold visitor IPs) carry the same
`expireAt` field, 90 days after the write. Create a second TTL policy on the collection
group `legacy_access_logs`, field `expireAt`, to delete them
(`gcloud firestore fields ttls update expireAt --collection-group=legacy_access_logs --enable-ttl`).
Logs written before `expireAt` existed have none; `functions/scripts/backfillAccessLogExpiry.ts`
gives them one (dry run by default, `--apply` to write).

## 10. Optional: a custom domain and auth email branding

- **Custom domain:** Hosting > Add custom domain (for example `app.example.com`). Then add
  it to Authentication > Authorized domains and to the reCAPTCHA key's domain list, and
  add its origin to `ALLOWED_ORIGINS` in `functions/.env`.
- **Sign-in domain:** use a separate subdomain such as `auth.example.com`, not the app's
  own domain. On Android, an address on the app's domain can open in the installed app, so
  a Google sign-in started in another window can end there with "missing initial state".
    1. Hosting > Add custom domain: add it to the same site, and wait for "Connected".
    2. Authentication > Settings > Authorized domains: add it.
    3. Google Cloud console > Google Auth Platform > Clients > the web client: add
       `https://auth.example.com/__/auth/handler` to the authorized redirect URIs. Keep the
       existing ones, which open tabs and older builds still use.
    4. If the browser API key is restricted by website (APIs & Services > Credentials), add
       `https://auth.example.com/*`.
    5. Set `VITE_FIREBASE_AUTH_DOMAIN=auth.example.com`, build and deploy hosting. Do this
       last: Google sign-in fails if the domain isn't ready.
- **Auth emails:** Authentication > Templates lets you change the sender name, the
  reply-to address and the message text, and set a custom sender domain.
- **Auth email links on your domain:** to make password reset and verification links
  open on your custom domain, the action URL must be `https://<your-domain>/__/auth/action`
  (Firebase's own handler, which Hosting serves on any connected domain; no code needed).
  Changing it in Templates > Customize action URL may fail with
  `EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`. If it does, open a case with Firebase Support,
  giving your project number and the URL. They apply it by hand, usually within a few
  days. The URL applies to every Auth email template.

## 11. Deploy

Deploy from the **repo root**:

```bash
npm install --ignore-scripts
(cd functions && npm install --ignore-scripts)
npm run build
firebase deploy
```

This deploys Hosting, Functions, and the Firestore and Storage rules and indexes.

**Never run `npm run deploy` inside `functions/`.** It runs the live prompt tests
(`npm run test:prompts`) before deploying, which call the AI models for real.

## 12. Smoke test

After the deploy, open the site and check:

- [ ] The page loads and the browser console shows no Content-Security-Policy errors.
- [ ] You can create an account with email/password, and sign in with Google.
- [ ] Add your uid to `PROTECTED_UIDS` if you want it protected, then redeploy the
      functions (`firebase deploy --only functions`).
- [ ] Record a short entry: it uploads, is transcribed, and gets a title, mood and tags.
- [ ] Type a text entry: it is analyzed.
- [ ] Open the Mentor and send a message.
- [ ] Settings > Account shows your AI usage and the reset time.
- [ ] In Remote Config, set `ai_usage_limits` to `{"mentor":{"day":1}}`, send two Mentor
      messages, and check the limit message. Then remove the override.
- [ ] In the browser console, a client write to `users/<your uid>/aiUsage/x` is denied.
- [ ] `firebase functions:log -n 50` shows no errors.
- [ ] Optional: add a legacy recipient in Settings > Legacy and open their portal link.

## Local development

```bash
npm run dev            # http://localhost:5173
```

The dev server proxies `/api/legacy` to your project's deployed `legacyPortalApi`
function, using `VITE_FIREBASE_PROJECT_ID`. AI calls go to the deployed functions too,
so local development needs the deployed project and an App Check debug token (step 3).

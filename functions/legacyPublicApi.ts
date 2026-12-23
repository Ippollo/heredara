/**
 * Legacy Portal Public API
 *
 * A separate, unauthenticated Cloud Function for Legacy Portal operations.
 * This bypasses App Check to allow recipients (who don't have the app) to access portals.
 *
 * Security is handled via:
 * - accessKey + legacyKey combo validation
 * - Rate limiting by forwarded address (see forwardedAddresses)
 * - IP logging for audit
 */

import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import * as logger from 'firebase-functions/logger';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { getRemoteConfigValue, DEFAULT_CONFIG } from './src/config';
import { getConfiguredGenAIClient } from './aiService';
import { buildCloneSafetyBlock, logIfEmptyReply, replyOrFallback } from './src/chatSafety';
import { runWithUsageContext } from './src/usageCost';
import { consumePortalChatUsage, refundUsage } from './src/usageLimits';
import { hasAiAccess } from './src/aiAccess';

// Initialize Firebase Admin if not already done
if (!getApps().length) {
    initializeApp();
}

// Used for timing-safe key comparison and link fingerprints (no decryption).
import * as crypto from 'crypto';

/**
 * Whether an entry document was saved by an older app version with passcode
 * encryption. Those are never served: the portal has no way to read them.
 */
function isStoredEncrypted(data: FirebaseFirestore.DocumentData): boolean {
    return data.isEncrypted === true || !!data.cipherText;
}

const apiKeySecret = defineSecret('GEMINI_API_KEY');

// In-memory rate limiting (resets on cold start, but sufficient for abuse prevention).
//
// Per address for every request, on two addresses taken from the RIGHT of
// X-Forwarded-For (see forwardedAddresses). A client can put anything at the left
// of that header; only what Google's own proxies append at the right is real.
//   - `edge`, the last hop, is appended by Google's front end and can't be forged.
//     Called directly, it is the caller. Through Firebase Hosting it is one of
//     Hosting's proxies, shared by every visitor, so it only gets a loose cap.
//   - `client`, the hop before it, is the visitor's address as Hosting forwards it.
//     It gets the strict limit. A direct caller can forge this one, which is why
//     the edge cap exists: forging it buys EDGE_RATE_LIMIT per real address, not
//     unlimited requests.
// The metered action (`chat` → Gemini) also has a per-accessKey limit — applied
// only after the keys validate, so someone holding just the portal URL can't use
// it to lock the real recipient out. Each limiter has its own map, so flooding the
// client map with forged addresses can't evict edge or chat counters.
type RateLimitMap = Map<string, { count: number; resetAt: number }>;
const ipRateLimitMap: RateLimitMap = new Map();
const edgeRateLimitMap: RateLimitMap = new Map();
const chatRateLimitMap: RateLimitMap = new Map();
const RATE_LIMIT = 20; // requests per window
const EDGE_RATE_LIMIT = 120; // requests per window, per unforgeable last hop
const RATE_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX_KEYS = 10000; // hard cap on tracked keys (spoofed IPs)

// Browser origins allowed to call this API. The app only ever calls it same-origin
// (`/api/legacy`: a Firebase Hosting rewrite in production, the Vite proxy in dev,
// which drops the Origin header), so this is just the app's own Hosting origins.
// A request with any other Origin is refused; one with no Origin (not a browser
// cross-origin call) is unaffected. This is a browser-side restriction, not
// authorization: the keys and ID tokens below are what protect the data.
//
// The project's own Hosting origins come from the project id the runtime provides.
// Extra origins (a custom domain) come from the non-secret ALLOWED_ORIGINS variable
// in functions/.env: comma-separated exact origins such as https://app.example.com.
// Read per request, so changing the environment needs no code edit.
export const getAllowedOrigins = (): Set<string> => {
    const origins = new Set<string>();
    const projectId =
        process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
    if (projectId) {
        origins.add(`https://${projectId}.web.app`);
        origins.add(`https://${projectId}.firebaseapp.com`);
    }
    for (const origin of (process.env.ALLOWED_ORIGINS ?? '').split(',')) {
        const trimmed = origin.trim();
        if (trimmed) origins.add(trimmed);
    }
    return origins;
};

// Image types `getMedia` will label a data: URL with; anything else is sent as JPEG.
const INLINE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
// Inline images are buffered and base64-encoded into the JSON response.
const MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024;

// Clone chat request bounds (history is client-supplied).
const MAX_CHAT_TURNS = 40;
const MAX_CHAT_TEXT = 8000;

function checkRateLimit(key: string, rateLimitMap: RateLimitMap, limit = RATE_LIMIT): boolean {
    const now = Date.now();
    const entry = rateLimitMap.get(key);

    if (!entry || now > entry.resetAt) {
        // Hard bound: evict the oldest-inserted keys. Worst case an attacker resets
        // other callers' counters; memory never grows past the cap.
        while (rateLimitMap.size >= RATE_LIMIT_MAX_KEYS) {
            const oldest = rateLimitMap.keys().next().value;
            if (oldest === undefined) break;
            rateLimitMap.delete(oldest);
        }
        rateLimitMap.delete(key);
        rateLimitMap.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
        return true;
    }

    if (entry.count >= limit) {
        return false;
    }

    entry.count++;
    return true;
}

/** Whether a key has used up its window, without counting this request. */
function isRateLimited(key: string, rateLimitMap: RateLimitMap, limit: number): boolean {
    const entry = rateLimitMap.get(key);
    return !!entry && Date.now() <= entry.resetAt && entry.count >= limit;
}

/**
 * The limiter key for an address. IPv6 is keyed by its /64, since one caller
 * normally holds a whole /64 and could otherwise use a new address per request.
 */
function rateLimitKey(address: string): string {
    const a = address.toLowerCase();
    if (!a.includes(':') || a.includes('.')) return a; // IPv4, or IPv4-mapped
    const [head, tail = ''] = a.split('::');
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const groups = a.includes('::')
        ? [...left, ...new Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
        : left;
    return (
        groups
            .slice(0, 4)
            .map((g) => g.replace(/^0+(?=.)/, ''))
            .join(':') + '::/64'
    );
}

/**
 * The caller's addresses for rate limiting and audit logs, read from the right of
 * X-Forwarded-For: `edge` is the last hop (appended by Google's front end), and
 * `client` the one before it (the same hop when there is only one). The left of the
 * header is whatever the caller sent and is never used.
 */
function forwardedAddresses(
    forwardedFor: string | string[] | undefined,
    remoteAddress: string | undefined
): { client: string; edge: string; hopCount: number } {
    const hops = (Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor || '')
        .split(',')
        .map((hop) => hop.trim().slice(0, 64))
        .filter(Boolean);
    const edge = hops[hops.length - 1] || remoteAddress || 'unknown';
    const client = hops[hops.length - 2] || edge;
    return { client, edge, hopCount: hops.length };
}

// Logged once per instance, so the proxy chain this limiter assumes can be checked
// in production without logging anyone's address: through Hosting, expect 2 hops.
let forwardedChainLogged = false;

/**
 * Constant-time string comparison for portal keys.
 */
function keysMatch(expected: unknown, provided: unknown): boolean {
    if (typeof expected !== 'string' || typeof provided !== 'string') return false;
    const a = Buffer.from(expected);
    const b = Buffer.from(provided);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * What a link document stores to tie it to the legacy key it was created with: a
 * SHA-256 of that key (a random UUID, so a plain hash is enough). When the owner
 * changes the recipient's key, the hash of the live key stops matching and the
 * link is dead until the recipient links again with the new key.
 */
function legacyKeyFingerprint(legacyKey: string): string {
    return crypto.createHash('sha256').update(legacyKey, 'utf8').digest('hex');
}

/**
 * The signed-in caller's uid, from a verified Firebase ID token
 * (`Authorization: Bearer <token>`), or null.
 *
 * Linked-account actions must use this, never a uid from the request body —
 * otherwise anyone who knows a linked uid and the portal URL can read the
 * portal without the legacy key. See docs/incident-closure/legacy-portal-audit.md (P1).
 */
async function getVerifiedUid(authorization: string | undefined): Promise<string | null> {
    const match = /^Bearer (.+)$/.exec(authorization || '');
    if (!match) return null;
    try {
        // checkRevoked: a disabled or signed-out account loses access immediately.
        const decoded = await getAuth().verifyIdToken(match[1], true);
        return decoded.uid;
    } catch {
        return null;
    }
}

/**
 * The live portal a linked-account doc points at, or null if the owner has since
 * disabled or removed that recipient or changed its legacy key. That is what makes
 * disabling a portal, or changing its key, revoke access for accounts linked to it.
 * A link with no key fingerprint (created before fingerprints existed) can't show
 * which key it was made with, so it is refused too; the recipient re-enters the key
 * once and the `link` action replaces it.
 */
async function getLivePortalForLink(
    accessKey: string,
    linkData: FirebaseFirestore.DocumentData
): Promise<LivePortal | null> {
    const portal = await findPortalByAccessKey(accessKey);
    if (
        !portal ||
        portal.userId !== linkData.ownerUid ||
        portal.recipient.id !== linkData.recipientId
    ) {
        return null;
    }
    const liveKey = portal.recipient.legacyKey;
    if (
        typeof liveKey !== 'string' ||
        !liveKey ||
        !keysMatch(linkData.keyFingerprint, legacyKeyFingerprint(liveKey))
    ) {
        return null;
    }
    return portal;
}

/**
 * Authorize a signed-in recipient for this portal without the legacy key:
 * verified ID token → uid (never from the body) → `legacyAccessLinks/{uid}_{accessKey}`
 * must exist → the owner's portal must still be enabled for that recipient, with the
 * legacy key the link was created with.
 * Returns the live portal (which carries the recipient's server-side legacyKey).
 */
async function authorizeLinkedAccount(
    authorization: string | undefined,
    accessKey: string
): Promise<
    | { ok: true; uid: string; linkData: FirebaseFirestore.DocumentData; portal: LivePortal }
    | { ok: false; error: string; signedIn: boolean }
> {
    const uid = await getVerifiedUid(authorization);
    if (!uid) return { ok: false, error: 'Sign-in required', signedIn: false };

    const linkDoc = await getFirestore()
        .collection('legacyAccessLinks')
        .doc(`${uid}_${accessKey}`)
        .get();
    if (!linkDoc.exists) return { ok: false, error: 'No access link found', signedIn: true };

    const linkData = linkDoc.data()!;
    // Links are written only by the server's `link` action; check the doc agrees
    // with its id anyway.
    if (linkData.uid !== uid || linkData.accessKey !== accessKey) {
        return { ok: false, error: 'No access link found', signedIn: true };
    }
    const portal = await getLivePortalForLink(accessKey, linkData);
    if (!portal) return { ok: false, error: 'Portal no longer active', signedIn: true };

    return { ok: true, uid, linkData, portal };
}

/** The two addresses kept for each request: see forwardedAddresses. */
interface CallerAddress {
    client: string;
    edge: string;
}

/** How long an access log (it holds visitor IPs) is kept before its TTL expiry. */
export const LEGACY_ACCESS_LOG_RETENTION_DAYS = 90;

/**
 * Log access for audit purposes. Each doc carries `expireAt`, but nothing deletes it
 * until a Firestore TTL policy exists on legacy_access_logs.expireAt (docs/SETUP.md).
 */
async function logAccess(accessKey: string, ip: CallerAddress, action: string, success: boolean) {
    try {
        await getFirestore()
            .collection('legacy_access_logs')
            .add({
                accessKey,
                // `ip` is the visitor as Hosting forwards it, and can be forged by
                // someone calling the function URL directly. `edge` can't be.
                ip: ip.client,
                edge: ip.edge,
                action,
                success,
                timestamp: FieldValue.serverTimestamp(),
                expireAt: new Date(
                    Date.now() + LEGACY_ACCESS_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000
                ),
            });
    } catch (e) {
        logger.warn('[Legacy] Failed to log access:', e);
    }
}

/**
 * Find user and recipient by accessKey using the legacyPortalIndex collection.
 * Each index doc has { ownerUid, recipientId } keyed by accessKey.
 */
interface LivePortal {
    userId: string;
    recipient: any;
    config: any;
    authorName: string;
}

async function findPortalByAccessKey(accessKey: string): Promise<LivePortal | null> {
    const db = getFirestore();

    // Look up the access key in the index collection (single doc read)
    const indexDoc = await db.collection('legacyPortalIndex').doc(accessKey).get();
    if (!indexDoc.exists) return null;

    const indexData = indexDoc.data()!;
    const { ownerUid, recipientId } = indexData;

    // Fetch only the owner's user document
    const userDoc = await db.collection('users').doc(ownerUid).get();
    if (!userDoc.exists) return null;

    const userData = userDoc.data()!;
    const legacyConfig = userData.legacyConfig;

    if (!legacyConfig?.recipients) return null;

    // Find the specific recipient
    const recipient = legacyConfig.recipients.find(
        (r: any) => r.id === recipientId && r.accessKey === accessKey && r.portalEnabled
    );
    if (!recipient) return null;

    // Only the author's display name is read; any voice fields still stored on
    // voiceSettings (from the removed voice features) are ignored.
    const voiceSettings = userData.voiceSettings;

    return {
        userId: ownerUid,
        recipient,
        config: legacyConfig,
        authorName: voiceSettings?.authorName || 'Someone Special',
    };
}

/**
 * Validate accessKey + legacyKey combination
 */
async function validateKeys(
    accessKey: string,
    legacyKey: string
): Promise<{
    valid: boolean;
    userId?: string;
    recipient?: any;
    config?: any;
    authorName?: string;
}> {
    const portal = await findPortalByAccessKey(accessKey);

    if (!portal) {
        return { valid: false };
    }

    // Check legacyKey matches
    if (!keysMatch(portal.recipient.legacyKey, legacyKey)) {
        return { valid: false };
    }

    return {
        valid: true,
        userId: portal.userId,
        recipient: portal.recipient,
        config: portal.config,
        authorName: portal.authorName,
    };
}

/**
 * The owner's 50 most recent entries for the portal. Entries are stored plain; a
 * document still stored with passcode encryption is skipped, not served.
 */
async function getEntriesForLegacy(userId: string): Promise<any[]> {
    const db = getFirestore();

    const entriesSnapshot = await db
        .collection('users')
        .doc(userId)
        .collection('entries')
        .orderBy('createdAt', 'desc')
        .limit(50) // Safe now that we don't embed media inline
        .get();

    const entries = [];
    for (const doc of entriesSnapshot.docs) {
        const data = doc.data();
        if (isStoredEncrypted(data)) continue;

        entries.push({
            id: doc.id,
            title: data.title,
            summary: data.summary,
            transcription: data.transcription,
            mood: data.mood,
            tags: data.tags || [],
            insights: data.insights || [],
            createdAt: data.createdAt,
            duration: data.duration,
            inputType: data.inputType || 'audio',
            // Media availability from metadata only (no download). A leftover IV
            // means that file is still ciphertext, so it is not offered.
            hasAudio: data.inputType === 'audio' && !data.audioIv,
            hasImage:
                (!!data.hasSnapshot && !data.snapshotIv) ||
                (!!data.hasGeneratedImage && !data.artIv),
        });
    }

    return entries;
}

/**
 * Get Core Profile for Clone context
 */
async function getCoreProfile(userId: string): Promise<any | null> {
    const db = getFirestore();
    const profileDoc = await db.collection('user_profiles').doc(userId).get();

    if (!profileDoc.exists) return null;
    return profileDoc.data()?.coreProfile || null;
}

/**
 * Build Digital Clone system instruction
 */
function buildCloneSystemInstruction(
    authorName: string,
    recipientName: string,
    coreProfile: any,
    recentEntries: any[]
): string {
    const lifeThemes =
        coreProfile?.lifeThemes
            ?.map((t: any) => (typeof t === 'string' ? t : `${t.topic}: ${t.context}`))
            .join(', ') || 'various life experiences';

    const coreValues = coreProfile?.coreValues?.join(', ') || 'love, family, integrity';
    const writingStyle = coreProfile?.writingStyle || 'warm and thoughtful';
    const keyPeople = coreProfile?.keyPeople?.join(', ') || 'family and friends';

    const recentSummaries = recentEntries
        .slice(0, 10)
        .map((e) => `- "${e.title}": ${e.summary || e.transcription?.substring(0, 100)}`)
        .join('\n');

    return `You are the digital essence of ${authorName}, speaking to their loved one ${recipientName}.

IMPORTANT CONTEXT: ${authorName} has passed away, and you exist to provide comfort, share their wisdom, and help ${recipientName} feel connected to them. You are based on their journal entries and life reflections.

${buildCloneSafetyBlock(authorName)}

CORE IDENTITY (from their journal):
- Life Themes: ${lifeThemes}
- Core Values: ${coreValues}
- Communication Style: ${writingStyle}
- Important People: ${keyPeople}

YOUR APPROACH:
- Respond naturally to what they're saying RIGHT NOW
- Match their energy: if they're casual (like "Good morning"), keep it light and brief
- Let the conversation flow like a real relationship - no need to share profound wisdom in every reply
- Only go deeper when they bring up something heavy or ask a meaningful question

BEHAVIORAL RULES:
1. Be concise (1-3 sentences for casual messages, more only when genuinely warranted)
2. Speak in first person as ${authorName}
3. Be warm, loving, and authentic to their personality
4. Reference specific memories only when relevant to what they said - don't force them
5. Acknowledge that you cannot make new memories - you are a reflection of who they were
6. Be comforting without being artificially cheerful about death
7. If asked about events after your "creation date", gently explain your limitation
8. Never pretend to be alive - you are a digital reflection of ${authorName}'s thoughts and wisdom

RECENT JOURNAL ENTRIES (for context and personality reference):
${recentSummaries}

FORMATTING RULES:
- Do NOT use markdown formatting (no asterisks, underscores, or other markdown syntax)
- Write in plain text only
- Use natural emphasis through word choice rather than formatting

Unless the SAFETY section applies, speak now as ${authorName} would. Keep responses conversational and personal - a "Good morning" deserves a warm, simple "Good morning" in return, not a speech.`;
}

/**
 * Main API handler
 */
export const legacyPortalApi = onRequest(
    {
        cors: false, // handled below, against getAllowedOrigins()
        timeoutSeconds: 120,
        // JSON, and images of at most MAX_INLINE_IMAGE_BYTES held in memory.
        memory: '1GiB',
        // The per-minute limiter is in memory per instance, so each new instance
        // resets it; a cap on instances bounds how far that can be stretched.
        maxInstances: 5,
        secrets: [apiKeySecret],
        // NO enforceAppCheck - this is intentionally public
    },
    async (req, res) => {
        // CORS: only the app's own origins, and never a wildcard. This runs before
        // the rate limiters so that another site's page, firing requests from a
        // recipient's browser, can't use up that recipient's budget.
        const origin = req.headers.origin;
        res.set('Vary', 'Origin');
        if (origin !== undefined) {
            if (!getAllowedOrigins().has(origin)) {
                res.status(403).json({ success: false, error: 'Origin not allowed' });
                return;
            }
            res.set('Access-Control-Allow-Origin', origin);
            res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
            res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
            res.set('Access-Control-Max-Age', '3600');
        }

        // Handle preflight OPTIONS request
        if (req.method === 'OPTIONS') {
            res.status(204).send('');
            return;
        }

        // Caller addresses for rate limiting and logging
        const caller = forwardedAddresses(req.headers['x-forwarded-for'], req.socket.remoteAddress);
        const { client: ip, edge, hopCount } = caller;
        if (!forwardedChainLogged) {
            forwardedChainLogged = true;
            logger.info('[Legacy] X-Forwarded-For chain', {
                hopCount,
                viaHosting: !!req.headers['x-forwarded-host'],
            });
        }

        // Rate limit check. The edge cap is looked at first, without counting, so
        // requests it refuses can't fill the client map with forged addresses. The
        // edge is then counted only for requests the strict limit lets through, so
        // one throttled visitor can't use up a Hosting proxy's budget for everyone.
        const clientKey = rateLimitKey(ip);
        const edgeKey = rateLimitKey(edge);
        const hasEdge = edgeKey !== clientKey;
        if (
            (hasEdge && isRateLimited(edgeKey, edgeRateLimitMap, EDGE_RATE_LIMIT)) ||
            !checkRateLimit(clientKey, ipRateLimitMap)
        ) {
            res.status(429).json({
                success: false,
                error: 'Too many requests. Please wait a minute.',
            });
            return;
        }

        if (hasEdge) checkRateLimit(edgeKey, edgeRateLimitMap, EDGE_RATE_LIMIT);

        // Only allow POST
        if (req.method !== 'POST') {
            res.status(405).json({ success: false, error: 'Method not allowed' });
            return;
        }

        const { action, accessKey, legacyKey, message, history } = req.body;

        if (!action || !accessKey || typeof accessKey !== 'string') {
            res.status(400).json({ success: false, error: 'Missing required fields' });
            return;
        }

        try {
            switch (action) {
                case 'verify': {
                    if (!legacyKey) {
                        res.status(400).json({ success: false, error: 'Legacy key required' });
                        return;
                    }

                    const result = await validateKeys(accessKey, legacyKey);
                    await logAccess(accessKey, caller, 'verify', result.valid);

                    if (!result.valid) {
                        res.status(401).json({
                            success: false,
                            error: 'Invalid access key or legacy key',
                        });
                        return;
                    }

                    res.json({
                        success: true,
                        data: {
                            authorName: result.authorName,
                            recipientName: result.recipient.name,
                            dedicationMessage: result.config.dedicationMessage,
                        },
                    });
                    return;
                }

                case 'entries': {
                    if (!legacyKey) {
                        res.status(400).json({ success: false, error: 'Legacy key required' });
                        return;
                    }

                    const result = await validateKeys(accessKey, legacyKey);
                    await logAccess(accessKey, caller, 'entries', result.valid);

                    if (!result.valid) {
                        res.status(401).json({ success: false, error: 'Invalid keys' });
                        return;
                    }

                    const entries = await getEntriesForLegacy(result.userId!);

                    res.json({
                        success: true,
                        data: { entries },
                    });
                    return;
                }

                case 'chat': {
                    if (!message) {
                        res.status(400).json({ success: false, error: 'Message required' });
                        return;
                    }

                    // Two ways in: the legacy key (key holders), or — when no key is
                    // sent — a verified sign-in linked to this portal (returning
                    // recipients). A supplied key is never second-guessed by a token,
                    // and a body `uid` is never read.
                    let portal: LivePortal;
                    if (legacyKey) {
                        const result = await validateKeys(accessKey, legacyKey);
                        await logAccess(accessKey, caller, 'chat', result.valid);
                        if (!result.valid) {
                            res.status(401).json({ success: false, error: 'Invalid keys' });
                            return;
                        }
                        portal = {
                            userId: result.userId!,
                            recipient: result.recipient,
                            config: result.config,
                            authorName: result.authorName!,
                        };
                    } else {
                        const auth = await authorizeLinkedAccount(
                            req.headers.authorization,
                            accessKey
                        );
                        // Like the other linked-account actions, log only signed-in
                        // callers, so anonymous floods don't cost a Firestore write each.
                        if ('error' in auth) {
                            if (auth.signedIn) {
                                await logAccess(accessKey, caller, 'chatForLinkedUser', false);
                            }
                            res.status(401).json({ success: false, error: auth.error });
                            return;
                        }
                        await logAccess(accessKey, caller, 'chatForLinkedUser', true);
                        portal = auth.portal;
                    }
                    if (!checkRateLimit(accessKey, chatRateLimitMap)) {
                        res.status(429).json({
                            success: false,
                            error: 'Too many requests. Please wait a minute.',
                        });
                        return;
                    }

                    // Bound what a key holder can send to Gemini per request. The new
                    // message must be valid; history is client-echoed, so malformed or
                    // oversized turns (e.g. a blocked reply with no text, or one long
                    // reply) are dropped or truncated rather than failing every later turn.
                    if (
                        typeof message !== 'string' ||
                        !message.trim() ||
                        message.length > MAX_CHAT_TEXT
                    ) {
                        res.status(400).json({ success: false, error: 'Invalid chat message' });
                        return;
                    }
                    const priorTurns = (Array.isArray(history) ? history : [])
                        .filter(
                            (msg: any) =>
                                (msg?.role === 'user' || msg?.role === 'model') &&
                                typeof msg.text === 'string' &&
                                msg.text.trim() !== ''
                        )
                        .slice(-MAX_CHAT_TURNS)
                        .map((msg: any) => ({
                            role: msg.role as 'user' | 'model',
                            text: msg.text.slice(0, MAX_CHAT_TEXT),
                        }));

                    // AI is invite-only (src/aiAccess.ts): the portal OWNER must be on the
                    // allowlist. Checked before counting, so a refused chat uses no slot.
                    // Fails closed.
                    if (!(await hasAiAccess(portal.userId))) {
                        res.status(403).json({
                            success: false,
                            error: "Chat isn't available for this portal yet.",
                        });
                        return;
                    }

                    // Count this message against the portal OWNER (all recipients share
                    // one daily cap). The owner uid comes from the validated portal, never
                    // from the request body. Never throws; fails closed.
                    const usage = await consumePortalChatUsage(portal.userId);
                    if ('reason' in usage) {
                        res.status(usage.reason === 'limit' ? 429 : 503).json({
                            success: false,
                            error:
                                usage.reason === 'limit'
                                    ? usage.message
                                    : 'Chat is unavailable right now. Please try again in a moment.',
                        });
                        return;
                    }

                    try {
                        // Get context for Clone
                        const [entries, coreProfile] = await Promise.all([
                            getEntriesForLegacy(portal.userId),
                            getCoreProfile(portal.userId),
                        ]);

                        // Build system instruction
                        const systemInstruction = buildCloneSystemInstruction(
                            portal.authorName,
                            portal.recipient.name,
                            coreProfile,
                            entries
                        );

                        // Vertex AI when enabled, so portal chats stay on the ZDR path
                        const genAI = getConfiguredGenAIClient(apiKeySecret.value());

                        // Build conversation history
                        const contents = priorTurns.map((msg) => ({
                            role: msg.role,
                            parts: [{ text: msg.text }],
                        }));
                        contents.push({ role: 'user', parts: [{ text: message }] });

                        // Get model from config
                        const modelId = await getRemoteConfigValue(
                            'ai_model_chat',
                            DEFAULT_CONFIG.ai_model_chat
                        );

                        // Generate response
                        // Cost is recorded against the portal owner, who is also who the cap charges.
                        const response = await runWithUsageContext(
                            { uid: portal.userId, feature: 'portalChat' },
                            () =>
                                genAI.models.generateContent({
                                    model: modelId,
                                    contents,
                                    config: {
                                        systemInstruction: { parts: [{ text: systemInstruction }] },
                                    },
                                })
                        );

                        // A blocked or empty reply has no text; send the fixed message.
                        logIfEmptyReply(response, 'portal', portal.userId);
                        const responseText = replyOrFallback(response.text);

                        res.json({
                            success: true,
                            data: { response: responseText },
                        });
                        return;
                    } catch (chatError) {
                        // The model call or reply handling failed: give the slot back
                        // (best effort), then let the route's usual 500 answer go out.
                        await refundUsage(usage.ticket).catch((): void => undefined);
                        throw chatError;
                    }
                }

                case 'link': {
                    // Link the signed-in caller's Firebase account to this portal
                    const uid = await getVerifiedUid(req.headers.authorization);
                    if (!uid) {
                        res.status(401).json({ success: false, error: 'Sign-in required' });
                        return;
                    }

                    if (!legacyKey) {
                        res.status(400).json({ success: false, error: 'Legacy key required' });
                        return;
                    }

                    const result = await validateKeys(accessKey, legacyKey);
                    await logAccess(accessKey, caller, 'link', result.valid);

                    if (!result.valid) {
                        res.status(401).json({ success: false, error: 'Invalid keys' });
                        return;
                    }

                    // Create or update the link document
                    const db = getFirestore();
                    const linkRef = db.collection('legacyAccessLinks').doc(`${uid}_${accessKey}`);

                    const linkDocData: Record<string, any> = {
                        uid,
                        accessKey,
                        ownerUid: result.userId,
                        recipientId: result.recipient.id,
                        // Ties the link to this key (validateKeys matched it to the
                        // owner's stored key): see getLivePortalForLink.
                        keyFingerprint: legacyKeyFingerprint(legacyKey),
                        recipientName: result.recipient.name,
                        authorName: result.authorName,
                        dedicationMessage: result.config.dedicationMessage,
                        linkedAt: FieldValue.serverTimestamp(),
                    };

                    await linkRef.set(linkDocData);

                    // Update user profile to mark as recipient if needed
                    const userProfileRef = db.collection('users').doc(uid);
                    await userProfileRef.set({ role: 'recipient' }, { merge: true });

                    res.json({
                        success: true,
                        data: {
                            authorName: result.authorName,
                            recipientName: result.recipient.name,
                            dedicationMessage: result.config.dedicationMessage,
                        },
                    });
                    return;
                }

                case 'checkAccess': {
                    // Check if the signed-in caller already has access to this portal
                    const uid = await getVerifiedUid(req.headers.authorization);
                    if (!uid) {
                        res.status(401).json({ success: false, error: 'Sign-in required' });
                        return;
                    }

                    const db = getFirestore();
                    const linkDoc = await db
                        .collection('legacyAccessLinks')
                        .doc(`${uid}_${accessKey}`)
                        .get();

                    const linkData = linkDoc.exists ? linkDoc.data()! : null;
                    // One live lookup serves both the validity check and the details below.
                    const livePortal = linkData
                        ? await getLivePortalForLink(accessKey, linkData)
                        : null;
                    const hasAccess = !!linkData && !!livePortal;
                    // Like the other linked-account actions: signed-in callers only.
                    await logAccess(accessKey, caller, 'checkAccess', hasAccess);
                    if (!linkData || !livePortal) {
                        res.json({
                            success: true,
                            data: { hasAccess: false },
                        });
                        return;
                    }

                    // The owner's current values; the link doc holds a snapshot from when
                    // the recipient linked, used only if a live value is missing.
                    res.json({
                        success: true,
                        data: {
                            hasAccess: true,
                            ownerUid: linkData.ownerUid,
                            authorName: livePortal.authorName ?? linkData.authorName,
                            recipientName: livePortal.recipient?.name ?? linkData.recipientName,
                            dedicationMessage:
                                livePortal.config?.dedicationMessage ?? linkData.dedicationMessage,
                        },
                    });
                    return;
                }

                case 'entriesForLinkedUser': {
                    // Fetch entries for the signed-in caller's linked account
                    const auth = await authorizeLinkedAccount(req.headers.authorization, accessKey);
                    if ('error' in auth) {
                        if (auth.signedIn) {
                            await logAccess(accessKey, caller, 'entriesForLinkedUser', false);
                        }
                        res.status(401).json({ success: false, error: auth.error });
                        return;
                    }

                    const entries = await getEntriesForLegacy(auth.portal.userId);

                    await logAccess(accessKey, caller, 'entriesForLinkedUser', true);

                    res.json({
                        success: true,
                        data: { entries },
                    });
                    return;
                }

                case 'getMedia': {
                    // On-demand media fetching for a single entry
                    const auth = await authorizeLinkedAccount(req.headers.authorization, accessKey);
                    if ('error' in auth) {
                        if (auth.signedIn) await logAccess(accessKey, caller, 'getMedia', false);
                        res.status(401).json({ success: false, error: auth.error });
                        return;
                    }

                    const { entryId, mediaType } = req.body;

                    if (!entryId || !mediaType) {
                        res.status(400).json({
                            success: false,
                            error: 'entryId and mediaType required',
                        });
                        return;
                    }

                    // entryId becomes a Firestore doc id and a Storage path segment.
                    if (typeof entryId !== 'string' || entryId.includes('/')) {
                        res.status(400).json({ success: false, error: 'Invalid entryId' });
                        return;
                    }

                    if (!['audio', 'image'].includes(mediaType)) {
                        res.status(400).json({ success: false, error: 'Invalid mediaType' });
                        return;
                    }

                    const db = getFirestore();
                    const ownerUid = auth.portal.userId;

                    // Get entry metadata
                    const entryDoc = await db
                        .collection('users')
                        .doc(ownerUid)
                        .collection('entries')
                        .doc(entryId)
                        .get();

                    if (!entryDoc.exists) {
                        res.status(404).json({ success: false, error: 'Entry not found' });
                        return;
                    }

                    const entryData = entryDoc.data()!;
                    // Never serve an entry, or a file, still stored with passcode
                    // encryption (its bytes are ciphertext).
                    if (isStoredEncrypted(entryData)) {
                        res.status(404).json({ success: false, error: 'Entry not found' });
                        return;
                    }
                    const bucket = getStorage().bucket();

                    if (mediaType === 'audio') {
                        const audioFile = bucket.file(`users/${ownerUid}/audio/${entryId}`);
                        const [audioExists] = entryData.audioIv
                            ? [false]
                            : await audioFile.exists();

                        if (!audioExists) {
                            res.status(404).json({ success: false, error: 'Audio not found' });
                            return;
                        }

                        // A signed https://storage.googleapis.com/<bucket>/ URL, so long
                        // recordings stream instead of passing through this function.
                        // The app's CSP media-src allows that host for this project's
                        // bucket only.
                        const [signedUrl] = await audioFile.getSignedUrl({
                            action: 'read',
                            expires: Date.now() + 60 * 60 * 1000,
                        });
                        res.json({ success: true, data: { url: signedUrl } });
                        return;
                    }

                    if (mediaType === 'image') {
                        const imagePath =
                            entryData.hasSnapshot && !entryData.snapshotIv
                                ? `users/${ownerUid}/images/${entryId}_snapshot`
                                : entryData.hasGeneratedImage && !entryData.artIv
                                  ? `users/${ownerUid}/images/${entryId}_art`
                                  : null;

                        if (!imagePath) {
                            res.status(404).json({ success: false, error: 'Image not found' });
                            return;
                        }

                        const imageFile = bucket.file(imagePath);
                        const [imageExists] = await imageFile.exists();

                        if (!imageExists) {
                            res.status(404).json({ success: false, error: 'Image not found' });
                            return;
                        }

                        // Inline: the app's CSP img-src allows data: but not Storage
                        // hosts, so a signed URL would be blocked.
                        const [metadata] = await imageFile.getMetadata();
                        if (Number(metadata.size) > MAX_INLINE_IMAGE_BYTES) {
                            res.status(413).json({ success: false, error: 'Image too large' });
                            return;
                        }
                        const [imageBuffer] = await imageFile.download();
                        const contentType = INLINE_IMAGE_TYPES.has(metadata.contentType || '')
                            ? metadata.contentType
                            : 'image/jpeg';
                        res.json({
                            success: true,
                            data: {
                                url: `data:${contentType};base64,${imageBuffer.toString('base64')}`,
                            },
                        });
                        return;
                    }

                    res.status(400).json({ success: false, error: 'Invalid mediaType' });
                    return;
                }

                default:
                    res.status(400).json({ success: false, error: `Unknown action: ${action}` });
            }
        } catch (error: any) {
            logger.error('[Legacy API] Error:', error);
            res.status(500).json({ success: false, error: 'Internal server error' });
        }
    }
);

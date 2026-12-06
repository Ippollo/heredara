/**
 * Legacy portal index sync
 *
 * `legacyPortalIndex/{accessKey}` → `{ ownerUid, recipientId }` is how the public
 * portal API finds a portal from its URL (legacyPublicApi.findPortalByAccessKey).
 * Firestore rules deny clients all access to that collection, so the index is kept
 * here, server-side, from the owner's `users/{uid}.legacyConfig`.
 *
 * The index is only a lookup. The portal API re-reads the owner's config and checks
 * the recipient, accessKey and portalEnabled itself, so a stale or missing index doc
 * can hide a portal but never open one.
 */

import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as logger from 'firebase-functions/logger';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

if (!getApps().length) {
    initializeApp();
}

// accessKeys are client-generated (uuidv4) and become Firestore document ids.
const ACCESS_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

// An owner writes their own recipients list; bound the work one write can cause.
const MAX_INDEXED_RECIPIENTS = 50;

/**
 * accessKey → recipientId for every recipient that has a portal key, enabled or not.
 *
 * A disabled portal keeps its entry (the API refuses it on `portalEnabled`), so
 * turning a portal off and on never leaves its accessKey unclaimed.
 */
function keyedRecipients(
    ownerUid: string,
    userData: FirebaseFirestore.DocumentData | undefined
): Map<string, string> {
    const portals = new Map<string, string>();
    const recipients = userData?.legacyConfig?.recipients;
    if (!Array.isArray(recipients)) return portals;

    if (recipients.length > MAX_INDEXED_RECIPIENTS) {
        logger.warn('[LegacyIndex] Too many recipients; indexing the first ones only', {
            ownerUid,
            count: recipients.length,
        });
    }

    for (const r of recipients.slice(0, MAX_INDEXED_RECIPIENTS)) {
        if (
            typeof r?.id === 'string' &&
            r.id &&
            typeof r.accessKey === 'string' &&
            ACCESS_KEY_PATTERN.test(r.accessKey) &&
            // Two recipients sharing a key: index the first, like the API's lookup.
            !portals.has(r.accessKey)
        ) {
            portals.set(r.accessKey, r.id);
        }
    }
    return portals;
}

/**
 * Bring the index in line with one owner's config.
 *
 * `previous` is the document before the write that triggered this; `current` is the
 * document as it is now. Entries are added and repaired from `current`, and removed
 * only for keys that were in `previous` and are not in `current`.
 *
 * An owner chooses their own accessKeys, so an index doc that belongs to another
 * owner is never overwritten or deleted: otherwise anyone who knows a portal URL
 * could point its index entry at themselves and take that portal offline.
 */
export async function syncLegacyPortalIndex(
    db: FirebaseFirestore.Firestore,
    ownerUid: string,
    previous: FirebaseFirestore.DocumentData | undefined,
    current: FirebaseFirestore.DocumentData | undefined
): Promise<void> {
    const was = keyedRecipients(ownerUid, previous);
    const now = keyedRecipients(ownerUid, current);
    if (was.size === 0 && now.size === 0) return;

    const index = db.collection('legacyPortalIndex');

    for (const [accessKey, recipientId] of now) {
        const ref = index.doc(accessKey);
        const data = { ownerUid, recipientId, updatedAt: new Date().toISOString() };
        try {
            const existing = await ref.get();
            if (!existing.exists) {
                // create() fails if someone else claimed the key since the read.
                await ref.create(data);
            } else if (existing.data()?.ownerUid !== ownerUid) {
                // Worth alerting on: either a key collision, or someone trying to
                // claim a portal URL they know.
                logger.error('[LegacyIndex] accessKey is indexed for another owner; skipped', {
                    ownerUid,
                });
            } else if (existing.data()?.recipientId !== recipientId) {
                await ref.set(data);
            }
        } catch (e) {
            logger.error('[LegacyIndex] Failed to index a portal', { ownerUid, error: String(e) });
        }
    }

    for (const accessKey of was.keys()) {
        if (now.has(accessKey)) continue;
        const ref = index.doc(accessKey);
        try {
            const existing = await ref.get();
            if (existing.exists && existing.data()?.ownerUid === ownerUid) {
                await ref.delete();
            }
        } catch (e) {
            logger.error('[LegacyIndex] Failed to remove a portal from the index', {
                ownerUid,
                error: String(e),
            });
        }
    }
}

/**
 * Firestore trigger: keep legacyPortalIndex in sync with an owner's legacy
 * recipients (added, removed, key changed, or the account deleted).
 *
 * Triggers can arrive out of order, so the index is reconciled against the user
 * document as it is now, not the event's `after` snapshot: an old event can't
 * remove the entry of a recipient who exists again.
 */
export const onLegacyConfigChange = onDocumentWritten(
    {
        document: 'users/{userId}',
        timeoutSeconds: 60,
        memory: '256MiB',
    },
    async (event) => {
        const ownerUid = event.params.userId;
        if (!ownerUid) return;

        const db = getFirestore();
        const current = await db.collection('users').doc(ownerUid).get();
        await syncLegacyPortalIndex(
            db,
            ownerUid,
            event.data?.before?.data(),
            current.exists ? current.data() : undefined
        );
    }
);

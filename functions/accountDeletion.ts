/**
 * Account deletion
 *
 * `deleteAllUserData(uid)` is the one routine that removes everything stored for an
 * account. Two entry points use it:
 *
 * - `deleteAccount` (callable): the user deletes their own account from Settings.
 *   It needs a recent sign-in, deletes the data, then deletes the Auth user.
 * - `cleanupUserData` (Auth onDelete trigger): a backstop for accounts deleted in the
 *   Firebase console, and a second pass after `deleteAccount` (the routine is
 *   idempotent), which catches anything written while the first pass ran.
 *
 * Order matters: Legacy portal access is cut first, so recipients lose access before
 * anything else happens, then Firestore, then Storage.
 *
 * Logs carry the uid and counts only, never content, names or emails.
 */

import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import * as functions from 'firebase-functions/v1';
import * as logger from 'firebase-functions/logger';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

if (!getApps().length) {
    initializeApp();
}

// --- SAFETY LOCK ---
// Accounts that must never be deleted by any path here (callable or trigger).
// Set PROTECTED_UIDS in functions/.env (non-secret config), comma-separated.
// Empty or unset means no account is protected.
const getProtectedUids = (): string[] =>
    (process.env.PROTECTED_UIDS ?? '')
        .split(',')
        .map((uid) => uid.trim())
        .filter(Boolean);

export const isProtectedUid = (uid: string): boolean => getProtectedUids().includes(uid);

/** How recent the sign-in behind a deleteAccount call must be. */
export const RECENT_SIGN_IN_SECONDS = 5 * 60;

// Firestore allows 500 writes per batch.
const BATCH_SIZE = 400;

export interface DeletionCounts {
    portalIndex: number;
    accessLinksAsOwner: number;
    accessLinksAsRecipient: number;
    accessLogs: number;
}

export type DeletionResult =
    { status: 'protected' } | { status: 'deleted'; counts: DeletionCounts };

async function deleteDocs(
    db: FirebaseFirestore.Firestore,
    refs: FirebaseFirestore.DocumentReference[]
): Promise<void> {
    for (let i = 0; i < refs.length; i += BATCH_SIZE) {
        const batch = db.batch();
        for (const ref of refs.slice(i, i + BATCH_SIZE)) batch.delete(ref);
        await batch.commit();
    }
}

/**
 * Delete everything stored for `uid`. Safe to run more than once. Throws if a step
 * fails, so the caller can stop (the callable then leaves the Auth user in place,
 * and the user can try again).
 *
 * 1. Legacy portal access:
 *    - `legacyPortalIndex` docs with `ownerUid == uid` (the portal API finds a portal
 *      only through this index, so its URLs stop working at once);
 *    - `legacyAccessLinks` docs with `ownerUid == uid` (recipients' signed-in links to
 *      this owner's portals) and with `uid == uid` (this user's own links, as a
 *      recipient of someone else's portal);
 *    - `legacy_access_logs` for the accessKeys this owner held in the index (other
 *      owners' keys are never touched).
 * 2. Firestore: `users/{uid}` and `user_profiles/{uid}`, each with all subcollections
 *    (entries, identityImages, legacyKeyBundles, profile, mentorMemory and any others).
 * 3. Storage: everything under `users/{uid}/` (audio, images, identity photos, legacy
 *    dedication audio). The Storage rules allow no other per-user paths.
 */
export async function deleteAllUserData(uid: string): Promise<DeletionResult> {
    if (!uid || typeof uid !== 'string' || uid.includes('/')) {
        throw new Error('A valid uid is required');
    }
    if (isProtectedUid(uid)) {
        logger.warn('[AccountDeletion] Refused: protected account', { uid });
        return { status: 'protected' };
    }

    const db = getFirestore();

    // 1. Portal access first.
    const indexSnap = await db.collection('legacyPortalIndex').where('ownerUid', '==', uid).get();
    const ownedAccessKeys = indexSnap.docs.map((d) => d.id);
    await deleteDocs(
        db,
        indexSnap.docs.map((d) => d.ref)
    );

    const linksAsOwner = await db
        .collection('legacyAccessLinks')
        .where('ownerUid', '==', uid)
        .get();
    await deleteDocs(
        db,
        linksAsOwner.docs.map((d) => d.ref)
    );

    const linksAsRecipient = await db.collection('legacyAccessLinks').where('uid', '==', uid).get();
    await deleteDocs(
        db,
        linksAsRecipient.docs.map((d) => d.ref)
    );

    let accessLogs = 0;
    for (const accessKey of ownedAccessKeys) {
        const logs = await db
            .collection('legacy_access_logs')
            .where('accessKey', '==', accessKey)
            .get();
        accessLogs += logs.size;
        await deleteDocs(
            db,
            logs.docs.map((d) => d.ref)
        );
    }

    // 2. Firestore documents and every subcollection under them (entries, aiUsage,
    // mentorMemory, aiAccess, identityImages, ...).
    await db.recursiveDelete(db.collection('users').doc(uid));
    await db.recursiveDelete(db.collection('user_profiles').doc(uid));

    // 3. Storage. `force` keeps going past a failed file and reports all failures.
    await getStorage()
        .bucket()
        .deleteFiles({ prefix: `users/${uid}/`, force: true });

    const counts: DeletionCounts = {
        portalIndex: indexSnap.size,
        accessLinksAsOwner: linksAsOwner.size,
        accessLinksAsRecipient: linksAsRecipient.size,
        accessLogs,
    };
    logger.info('[AccountDeletion] User data deleted', { uid, ...counts });
    return { status: 'deleted', counts };
}

/**
 * Whether the Auth user still exists. Server code that writes a user's data after a
 * long-running step (the core-profile rebuild) checks this first, so it cannot
 * recreate data for an account deleted meanwhile. Unexpected errors count as
 * "exists" (and are logged), so an Auth outage never blocks a normal save.
 */
export async function userAccountExists(uid: string): Promise<boolean> {
    try {
        await getAuth().getUser(uid);
        return true;
    } catch (e: any) {
        if (e?.code === 'auth/user-not-found') return false;
        logger.warn('[AccountDeletion] Could not check the account', {
            uid,
            code: e?.code ?? 'unknown',
        });
        return true;
    }
}

/**
 * Callable: delete the signed-in user's account and all their data.
 *
 * A separate callable rather than an action of processAIRequest: that function needs
 * the AI secret and client, has 4 GiB of memory, and turns every error into
 * `internal`, which would hide the codes the client acts on here.
 *
 * The uid comes only from the verified auth token; the request body is ignored.
 */
export const deleteAccount = onCall(
    {
        timeoutSeconds: 540,
        memory: '512MiB',
        maxInstances: 10,
        cors: true,
        enforceAppCheck: true,
    },
    async (request: CallableRequest) => {
        if (!request.app) {
            logger.warn('[AccountDeletion] App Check verification failed');
            throw new HttpsError(
                'unauthenticated',
                'App Check verification failed. Unauthorized request.'
            );
        }
        if (!request.auth?.uid) {
            throw new HttpsError(
                'unauthenticated',
                'You must be signed in to delete your account.'
            );
        }
        const uid = request.auth.uid;

        // A recent sign-in proves the person at the keyboard owns the account now.
        const authTime = Number(request.auth.token?.auth_time);
        const ageSeconds = Date.now() / 1000 - authTime;
        if (!Number.isFinite(authTime) || ageSeconds > RECENT_SIGN_IN_SECONDS) {
            throw new HttpsError('failed-precondition', 'recent-login-required');
        }

        if (isProtectedUid(uid)) {
            logger.warn('[AccountDeletion] Refused: protected account', { uid });
            throw new HttpsError(
                'permission-denied',
                'This account is protected and cannot be deleted from the app.'
            );
        }

        logger.info('[AccountDeletion] Deleting account', { uid });
        try {
            const result = await deleteAllUserData(uid);
            if (result.status === 'protected') {
                throw new HttpsError(
                    'permission-denied',
                    'This account is protected and cannot be deleted from the app.'
                );
            }
        } catch (e: any) {
            if (e instanceof HttpsError) throw e;
            logger.error('[AccountDeletion] Data deletion failed', {
                uid,
                error: e?.message ?? String(e),
            });
            throw new HttpsError(
                'internal',
                'Your account could not be fully deleted. Some data may already be gone. Please try again.'
            );
        }

        try {
            await getAuth().deleteUser(uid);
        } catch (e: any) {
            if (e?.code !== 'auth/user-not-found') {
                logger.error('[AccountDeletion] Auth user deletion failed', {
                    uid,
                    code: e?.code ?? 'unknown',
                });
                throw new HttpsError(
                    'internal',
                    'Your data was deleted, but the account itself could not be removed. Please try again.'
                );
            }
        }

        logger.info('[AccountDeletion] Account deleted', { uid });
        return { ok: true };
    }
);

/**
 * Auth trigger: delete a user's data when the Auth user is deleted (from the app via
 * deleteAccount, or in the Firebase console). Stays a v1 trigger: changing its type
 * would need the deployed function deleted and recreated.
 */
export const cleanupUserData = functions.auth.user().onDelete(async (user) => {
    const uid = user.uid;
    if (isProtectedUid(uid)) {
        logger.warn('[AccountDeletion] CRITICAL: protected account deleted from Auth; data kept', {
            uid,
        });
        return;
    }
    try {
        await deleteAllUserData(uid);
    } catch (e: any) {
        logger.error('[AccountDeletion] Cleanup after Auth deletion failed', {
            uid,
            error: e?.message ?? String(e),
        });
    }
});

/**
 * Entry file cleanup
 *
 * When an entry document is deleted, remove its recording and images from Storage. The
 * app also tries this itself, but only while it stays open until the delete is
 * confirmed; this trigger makes sure it happens.
 *
 * Logs carry ids and counts only, never content.
 */

import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import * as logger from 'firebase-functions/logger';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

if (!getApps().length) {
    initializeApp();
}

/**
 * Every Storage file an entry can have (written by saveEntry and saveEntryImageThumb in
 * services/dbService.ts). Exact paths, not a prefix: a prefix could match another entry.
 */
export const entryFilePaths = (uid: string, entryId: string): string[] => [
    `users/${uid}/audio/${entryId}`,
    `users/${uid}/images/${entryId}_snapshot`,
    `users/${uid}/images/${entryId}_art`,
    `users/${uid}/images/${entryId}_snapshot_thumb`,
    `users/${uid}/images/${entryId}_art_thumb`,
];

export const onEntryDeleted = onDocumentDeleted(
    {
        document: 'users/{userId}/entries/{entryId}',
        timeoutSeconds: 120,
        memory: '256MiB',
        maxInstances: 10,
    },
    async (event) => {
        const { userId: uid, entryId } = event.params;

        // Events can arrive late or twice, and a save can have recreated the entry since.
        // Its files are then in use. If this read fails, the files are kept.
        const entry = await getFirestore().doc(`users/${uid}/entries/${entryId}`).get();
        if (entry.exists) {
            logger.info('[EntryCleanup] Skipping (the entry exists again)', { uid, entryId });
            return;
        }

        const bucket = getStorage().bucket();
        const results = await Promise.allSettled(
            entryFilePaths(uid, entryId).map((path) =>
                bucket.file(path).delete({ ignoreNotFound: true })
            )
        );
        const failures = results.filter((r) => r.status === 'rejected');
        if (failures.length > 0) {
            logger.error('[EntryCleanup] Some entry files could not be deleted', {
                uid,
                entryId,
                failed: failures.length,
                codes: failures.map((f) => f.reason?.code ?? 'unknown'),
            });
            return;
        }
        logger.info('[EntryCleanup] Entry files deleted', { uid, entryId });
    }
);

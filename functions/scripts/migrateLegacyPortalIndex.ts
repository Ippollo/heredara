/**
 * Backfill legacyPortalIndex from existing user documents.
 *
 * The onLegacyConfigChange trigger keeps the index in sync from now on, but only
 * when a user document is written. Run this once after deploying that trigger, so
 * portals created while the old client-side sync was failing get their entry.
 *
 * Safe to re-run: it only creates missing entries, for every recipient that has a
 * portal key (enabled or not, like the trigger), and never overwrites one.
 *
 * Run from functions/ directory:
 *   npx ts-node scripts/migrateLegacyPortalIndex.ts
 */

import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

// Initialize Firebase Admin
initializeApp();
const db = getFirestore();

const ACCESS_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

async function migrate() {
    console.log('Starting legacyPortalIndex backfill...');

    const usersSnapshot = await db.collection('users').get();
    let created = 0;
    let alreadyIndexed = 0;
    let conflicts = 0;
    let skipped = 0;

    for (const userDoc of usersSnapshot.docs) {
        const recipients = userDoc.data().legacyConfig?.recipients;
        if (!Array.isArray(recipients)) continue;

        for (const recipient of recipients) {
            if (
                typeof recipient?.id !== 'string' ||
                typeof recipient.accessKey !== 'string' ||
                !ACCESS_KEY_PATTERN.test(recipient.accessKey)
            ) {
                skipped++;
                continue;
            }

            const label = `${recipient.accessKey.substring(0, 8)}... -> user ${userDoc.id} / recipient ${recipient.id}`;
            const indexRef = db.collection('legacyPortalIndex').doc(recipient.accessKey);
            const existing = await indexRef.get();

            if (!existing.exists) {
                await indexRef.create({
                    ownerUid: userDoc.id,
                    recipientId: recipient.id,
                    updatedAt: new Date().toISOString(),
                });
                created++;
                console.log(`  [+] ${label}`);
            } else if (existing.data()?.ownerUid !== userDoc.id) {
                conflicts++;
                console.log(`  [!] already indexed for another owner, left alone: ${label}`);
            } else {
                alreadyIndexed++;
            }
        }
    }

    console.log(
        `\nBackfill complete: ${created} created, ${alreadyIndexed} already indexed, ` +
            `${conflicts} conflicts, ${skipped} recipients without a portal key.`
    );
    process.exit(0);
}

migrate().catch((err) => {
    console.error('Backfill failed:', err);
    process.exit(1);
});

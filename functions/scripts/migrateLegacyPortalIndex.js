// Migration script using GOOGLE_APPLICATION_CREDENTIALS or gcloud ADC
// Run: set GCLOUD_PROJECT=<your-project-id> && node scripts/migrateLegacyPortalIndex.js
const admin = require('firebase-admin');

admin.initializeApp({
    projectId: process.env.GCLOUD_PROJECT,
});

const db = admin.firestore();

async function migrate() {
    console.log('Starting legacyPortalIndex migration...');

    const usersSnapshot = await db.collection('users').get();
    let indexed = 0;
    let skipped = 0;

    for (const userDoc of usersSnapshot.docs) {
        const userData = userDoc.data();
        const legacyConfig = userData.legacyConfig;

        if (!legacyConfig || !legacyConfig.recipients) continue;

        for (const recipient of legacyConfig.recipients) {
            if (recipient.portalEnabled && recipient.accessKey) {
                await db.collection('legacyPortalIndex').doc(recipient.accessKey).set({
                    ownerUid: userDoc.id,
                    recipientId: recipient.id,
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
                indexed++;
                console.log(
                    `  [+] ${recipient.accessKey.substring(0, 8)}... -> user ${userDoc.id} / recipient ${recipient.id}`
                );
            } else {
                skipped++;
            }
        }
    }

    console.log(
        `\nMigration complete: ${indexed} portals indexed, ${skipped} inactive recipients skipped.`
    );
    process.exit(0);
}

migrate().catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
});

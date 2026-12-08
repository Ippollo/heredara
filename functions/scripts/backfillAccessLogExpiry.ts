/**
 * Give old legacy_access_logs documents an `expireAt`, so the Firestore TTL policy
 * on legacy_access_logs.expireAt deletes them too. Logs written by legacyPortalApi
 * carry expireAt from the 2026-12-08 deploy on; older ones have none and would be
 * kept forever (they hold visitor IPs).
 *
 * expireAt = the log's `timestamp` + 90 days (LEGACY_ACCESS_LOG_RETENTION_DAYS in
 * legacyPublicApi.ts). Logs already past that get an expireAt in the past, which TTL
 * deletes, usually within a day. A log with no timestamp is counted and left alone.
 *
 * Dry run by default: it only counts. Add --apply to write. Safe to re-run: logs
 * that already have expireAt are skipped. Not deployed.
 *
 * One-time setup (opens a browser):
 *   gcloud auth application-default login
 *
 * Run from the functions/ directory (tsx is fetched by npx; nothing is installed):
 *   npx tsx scripts/backfillAccessLogExpiry.ts --project <gcp-project-id>
 *   npx tsx scripts/backfillAccessLogExpiry.ts --project <gcp-project-id> --apply
 */

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore, FieldPath, Timestamp } from 'firebase-admin/firestore';

// Keep in step with LEGACY_ACCESS_LOG_RETENTION_DAYS in legacyPublicApi.ts (not
// imported: loading that module defines the deployed function).
const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 500;

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
}

const project = arg('project');
const apply = process.argv.includes('--apply');

if (!project) {
    console.error(
        'Usage: npx tsx scripts/backfillAccessLogExpiry.ts --project <gcp-project-id> [--apply]'
    );
    process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId: project });
const db = getFirestore();

async function main() {
    console.log(`${apply ? 'Writing' : 'Dry run (add --apply to write)'}: project ${project}`);

    const now = Date.now();
    const writer = apply ? db.bulkWriter() : null;
    let scanned = 0;
    let alreadySet = 0;
    let noTimestamp = 0;
    let toSet = 0;
    let pastRetention = 0;
    let oldest: number | null = null;

    let last: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    for (;;) {
        // Only the two fields needed; never the IPs.
        let query = db
            .collection('legacy_access_logs')
            .select('timestamp', 'expireAt')
            .orderBy(FieldPath.documentId())
            .limit(PAGE_SIZE);
        if (last) query = query.startAfter(last);
        const page = await query.get();
        if (page.empty) break;

        for (const doc of page.docs) {
            scanned++;
            const data = doc.data();
            if (data.expireAt) {
                alreadySet++;
                continue;
            }
            const ts = data.timestamp;
            if (!(ts instanceof Timestamp)) {
                noTimestamp++;
                continue;
            }
            const written = ts.toMillis();
            const expireAt = written + RETENTION_MS;
            toSet++;
            if (expireAt <= now) pastRetention++;
            if (oldest === null || written < oldest) oldest = written;
            if (writer) writer.update(doc.ref, { expireAt: Timestamp.fromMillis(expireAt) });
        }

        last = page.docs[page.docs.length - 1];
        process.stdout.write(`\r  scanned ${scanned}`);
    }
    if (writer) await writer.close();
    process.stdout.write('\n');

    console.log(`Scanned:                     ${scanned}`);
    console.log(`Already have expireAt:       ${alreadySet}`);
    console.log(`No timestamp (left alone):   ${noTimestamp}`);
    console.log(`${apply ? 'Set' : 'Would set'} expireAt:           ${toSet}`);
    console.log(`  of which past 90 days:     ${pastRetention} (TTL deletes these soon)`);
    if (oldest !== null)
        console.log(`Oldest log without expiry:   ${new Date(oldest).toISOString()}`);
}

main().catch((err) => {
    console.error('Backfill failed:', err);
    process.exit(1);
});

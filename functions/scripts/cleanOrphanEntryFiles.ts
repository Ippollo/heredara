/**
 * Find (and, with --apply, delete) entry files in Storage whose entry no longer exists.
 * They were left by deletes made before the onEntryDeleted trigger (entryFileCleanup.ts),
 * when the app was closed before it had removed the files itself.
 *
 * Reads file names, sizes and dates, and entry ids. Never opens a file or reads an
 * entry's content.
 *
 * Only entry recordings and images are considered (users/{uid}/audio and /images). A file
 * whose name is not a known entry file is listed and never deleted. A file under 24 hours
 * old is never deleted either: a save uploads its files before it writes the entry.
 *
 * Dry run by default: it only lists. Add --apply to delete, which is permanent; each
 * entry is looked up once more just before its files go. Not deployed.
 *
 * One-time setup (opens a browser):
 *   gcloud auth application-default login
 *
 * Run from the functions/ directory (tsx is fetched by npx; nothing is installed). The
 * bucket is VITE_FIREBASE_STORAGE_BUCKET in .env.local:
 *   npx tsx scripts/cleanOrphanEntryFiles.ts --project <gcp-project-id> --bucket <bucket>
 *   npx tsx scripts/cleanOrphanEntryFiles.ts --project <gcp-project-id> --bucket <bucket> --apply
 */

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

const MIN_AGE_MS = 24 * 60 * 60 * 1000;

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : undefined;
}

const project = arg('project');
const bucketName = arg('bucket');
const apply = process.argv.includes('--apply');

if (!project || !bucketName) {
    console.error(
        'Usage: npx tsx scripts/cleanOrphanEntryFiles.ts --project <gcp-project-id> --bucket <bucket> [--apply]'
    );
    process.exit(1);
}

initializeApp({
    credential: applicationDefault(),
    projectId: project,
    storageBucket: bucketName,
});
const db = getFirestore();
const bucket = getStorage().bucket();

interface EntryFile {
    path: string;
    uid: string;
    entryId: string;
    size: number;
    created: number;
}

/** The entry a file belongs to, or null. Keep in step with entryFilePaths (entryFileCleanup.ts). */
function parseEntryFile(path: string): { uid: string; entryId: string } | null {
    const audio = /^users\/([^/]+)\/audio\/([^/]+)$/.exec(path);
    if (audio) return { uid: audio[1], entryId: audio[2] };
    const image = /^users\/([^/]+)\/images\/([^/]+)_(?:snapshot|art)(?:_thumb)?$/.exec(path);
    if (image) return { uid: image[1], entryId: image[2] };
    return null;
}

/** Every entry id of a user. Counts the `id` field too, in case an old one differs. */
async function entryIdsOf(uid: string): Promise<Set<string>> {
    const snap = await db.collection(`users/${uid}/entries`).select('id').get();
    const ids = new Set<string>();
    for (const doc of snap.docs) {
        ids.add(doc.id);
        const field = doc.data().id;
        if (typeof field === 'string') ids.add(field);
    }
    return ids;
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(0)} KB`;
const describe = (f: EntryFile) =>
    `  ${new Date(f.created).toISOString().slice(0, 16)}  ${kb(f.size).padStart(9)}  ${f.path}`;

async function main() {
    console.log(`${apply ? 'DELETING' : 'Dry run (add --apply to delete)'}: ${bucketName}`);

    const [files] = await bucket.getFiles({ prefix: 'users/' });
    const byUser = new Map<string, EntryFile[]>();
    const unknown: string[] = [];
    let entryFiles = 0;
    for (const file of files) {
        if (!/^users\/[^/]+\/(audio|images)\//.test(file.name)) continue;
        const owner = parseEntryFile(file.name);
        if (!owner) {
            unknown.push(file.name);
            continue;
        }
        entryFiles++;
        const list = byUser.get(owner.uid) ?? [];
        list.push({
            ...owner,
            path: file.name,
            size: Number(file.metadata.size ?? 0),
            // An unknown date counts as new, so the file is kept.
            created: Date.parse(String(file.metadata.timeCreated)) || Date.now(),
        });
        byUser.set(owner.uid, list);
    }

    const orphans: EntryFile[] = [];
    const tooNew: EntryFile[] = [];
    for (const [uid, list] of byUser) {
        const ids = await entryIdsOf(uid);
        const left = list.filter((f) => !ids.has(f.entryId));
        console.log(
            `User ${uid}: ${ids.size} entries, ${list.length} files, ${left.length} without an entry`
        );
        for (const f of left) {
            (Date.now() - f.created < MIN_AGE_MS ? tooNew : orphans).push(f);
        }
    }

    const print = (title: string, list: EntryFile[]) => {
        const total = list.reduce((sum, f) => sum + f.size, 0);
        const entries = new Set(list.map((f) => `${f.uid}/${f.entryId}`)).size;
        console.log(`\n${title}: ${list.length} files, ${entries} entries, ${kb(total)}`);
        for (const f of [...list].sort((a, b) => a.created - b.created)) console.log(describe(f));
    };
    console.log(`\nEntry files checked: ${entryFiles}`);
    print('Left over (entry gone)', orphans);
    print('Entry gone, but under 24 hours old (kept)', tooNew);
    console.log(`\nNot a known entry file (kept): ${unknown.length}`);
    for (const path of unknown) console.log(`  ${path}`);

    if (!apply) return;

    let deleted = 0;
    let kept = 0;
    for (const f of orphans) {
        const entry = await db.doc(`users/${f.uid}/entries/${f.entryId}`).get();
        if (entry.exists) {
            kept++;
            continue;
        }
        await bucket.file(f.path).delete({ ignoreNotFound: true });
        deleted++;
    }
    console.log(`\nDeleted: ${deleted}. Kept (entry exists again): ${kept}.`);
}

main().catch((err) => {
    console.error('Failed:', err);
    process.exit(1);
});

/**
 * Grant, revoke or list AI access, or list who is waiting for it (the invite-only allowlist; see docs/ai-access.md
 * and src/aiAccess.ts). Writes users/{uid}/aiAccess/status with the Admin SDK; clients
 * can never write it. The user must have signed up first. Not deployed.
 *
 * One-time setup (opens a browser):
 *   gcloud auth application-default login
 *
 * Run from the functions/ directory (tsx is fetched by npx; nothing is installed):
 *   npx tsx scripts/grant-ai-access.ts --project <id> grant <email|uid> [--note "..."]
 *   npx tsx scripts/grant-ai-access.ts --project <id> --revoke <email|uid>
 *   npx tsx scripts/grant-ai-access.ts --project <id> --list
 *   npx tsx scripts/grant-ai-access.ts --project <id> --waitlist
 *
 * --list shows who has access. --waitlist shows every Auth account without it, oldest
 * sign-up first, and marks revoked, unverified and disabled ones. Both only read.
 *
 * Revoking sets granted: false (with revokedAt) and keeps the doc, so the history stays.
 * Access takes effect on the user's next AI call; nothing is cached on the server.
 */

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { AI_ACCESS_COLLECTION, AI_ACCESS_DOC } from '../src/aiAccess';
import { formatWaitlist, type AccessStatus, type WaitlistAccount } from './waitlist';

const USAGE = [
    'Usage (from functions/):',
    '  npx tsx scripts/grant-ai-access.ts --project <id> grant <email|uid> [--note "..."]',
    '  npx tsx scripts/grant-ai-access.ts --project <id> --revoke <email|uid>',
    '  npx tsx scripts/grant-ai-access.ts --project <id> --list',
    '  npx tsx scripts/grant-ai-access.ts --project <id> --waitlist',
].join('\n');

const argv = process.argv.slice(2);

function arg(name: string): string | undefined {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
}

function fail(message?: string): never {
    if (message) console.error(message);
    console.error(USAGE);
    process.exit(1);
}

const project = arg('project');
if (!project) fail('Missing --project.');

/** An email is looked up in Auth; anything else is taken as a uid and checked there. */
async function resolveUser(who: string): Promise<{ uid: string; email?: string }> {
    const user = who.includes('@')
        ? await getAuth().getUserByEmail(who)
        : await getAuth().getUser(who);
    return { uid: user.uid, email: user.email };
}

function accessDoc(uid: string) {
    return getFirestore()
        .collection('users')
        .doc(uid)
        .collection(AI_ACCESS_COLLECTION)
        .doc(AI_ACCESS_DOC);
}

const label = (u: { uid: string; email?: string }) => `${u.uid} (${u.email ?? 'no email'})`;

async function grant(who: string, note?: string) {
    const user = await resolveUser(who);
    await accessDoc(user.uid).set({
        granted: true,
        grantedAt: FieldValue.serverTimestamp(),
        ...(note ? { note } : {}),
    });
    console.log(`Granted AI access to ${label(user)}${note ? `, note: "${note}"` : ''}.`);
}

async function revoke(who: string) {
    const user = await resolveUser(who);
    const ref = accessDoc(user.uid);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.granted !== true) {
        console.log(`${label(user)} had no AI access; nothing changed.`);
        return;
    }
    await ref.set({ granted: false, revokedAt: FieldValue.serverTimestamp() }, { merge: true });
    console.log(`Revoked AI access for ${label(user)}.`);
}

/** Every user's access status doc, by uid. */
async function readStatuses(): Promise<Map<string, AccessStatus>> {
    // Read the whole collection group and filter here: a collection-group query on
    // `granted` would need a collection-group index, and the list is small.
    const snap = await getFirestore().collectionGroup(AI_ACCESS_COLLECTION).get();
    const statuses = new Map<string, AccessStatus>();
    for (const d of snap.docs) {
        const uid = d.ref.parent.parent?.id;
        if (d.id === AI_ACCESS_DOC && uid) statuses.set(uid, d.data());
    }
    return statuses;
}

async function list() {
    const uids = [...(await readStatuses())]
        .filter(([, status]) => status.granted === true)
        .map(([uid]) => uid);

    const emails = new Map<string, string | undefined>();
    for (let i = 0; i < uids.length; i += 100) {
        const result = await getAuth().getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
        for (const u of result.users) emails.set(u.uid, u.email);
    }

    console.log(`Users with AI access in ${project}: ${uids.length}`);
    for (const uid of uids) {
        const email = emails.has(uid) ? (emails.get(uid) ?? 'no email') : 'no Auth user';
        console.log(`  ${uid}  ${email}`);
    }
}

async function waitlist() {
    const accounts: WaitlistAccount[] = [];
    let pageToken: string | undefined;
    do {
        const page = await getAuth().listUsers(1000, pageToken);
        for (const u of page.users) {
            accounts.push({
                uid: u.uid,
                email: u.email,
                emailVerified: u.emailVerified,
                disabled: u.disabled,
                creationTime: u.metadata.creationTime,
            });
        }
        pageToken = page.pageToken;
    } while (pageToken);

    for (const line of formatWaitlist(project!, accounts, await readStatuses())) {
        console.log(line);
    }
}

async function main() {
    initializeApp({ credential: applicationDefault(), projectId: project });

    if (argv.includes('--list')) return list();
    if (argv.includes('--waitlist')) return waitlist();

    const revokeWho = arg('revoke');
    if (argv.includes('--revoke')) {
        if (!revokeWho || revokeWho.startsWith('--')) fail('Missing <email|uid> after --revoke.');
        return revoke(revokeWho);
    }

    const g = argv.indexOf('grant');
    if (g >= 0) {
        const who = argv[g + 1];
        if (!who || who.startsWith('--')) fail('Missing <email|uid> after grant.');
        const note = arg('note');
        if (argv.includes('--note') && (!note || note.startsWith('--'))) {
            fail('Missing text after --note.');
        }
        return grant(who, note);
    }

    fail();
}

main().catch((error) => {
    console.error(error?.message ?? error);
    process.exit(1);
});

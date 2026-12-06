/**
 * Account deletion: deleteAllUserData, the deleteAccount callable, the cleanupUserData
 * Auth trigger, and the core-profile save guard.
 *
 * Same module-mocking setup as legacyPortalIndexSync.test.ts: functions/ has its own
 * node_modules, so the firebase packages are mocked by their resolved paths. Firestore,
 * Storage and Auth are in memory.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---- In-memory Firestore (documents by full path) ---------------------------------
const docs = new Map<string, any>();
const ops: string[] = [];
let failRecursiveDeleteOnce = false;

function docRef(path: string): any {
    return {
        path,
        id: path.split('/').pop(),
        collection: (name: string) => collectionRef(`${path}/${name}`),
        get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
        set: async (data: any) => {
            docs.set(path, { ...(docs.get(path) ?? {}), ...data });
            ops.push(`set ${path}`);
        },
    };
}
function collectionRef(path: string): any {
    const direct = () =>
        [...docs.keys()].filter(
            (p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/')
        );
    return {
        doc: (id: string) => docRef(`${path}/${id}`),
        where: (field: string, op: string, value: any) => {
            if (op !== '==') throw new Error(`unsupported op ${op}`);
            return {
                get: async () => {
                    const matches = direct().filter((p) => docs.get(p)?.[field] === value);
                    ops.push(`query ${path} ${field}`);
                    return {
                        size: matches.length,
                        docs: matches.map((p) => ({
                            id: p.split('/').pop(),
                            ref: docRef(p),
                            data: () => docs.get(p),
                        })),
                    };
                },
            };
        },
    };
}
const db: any = {
    collection: (name: string) => collectionRef(name),
    batch: () => {
        const pending: string[] = [];
        return {
            delete: (ref: any) => pending.push(ref.path),
            commit: async () => {
                for (const p of pending) {
                    docs.delete(p);
                    ops.push(`delete ${p}`);
                }
            },
        };
    },
    recursiveDelete: vi.fn(async (ref: any) => {
        if (failRecursiveDeleteOnce) {
            failRecursiveDeleteOnce = false;
            throw new Error('unavailable');
        }
        for (const p of [...docs.keys()]) {
            if (p === ref.path || p.startsWith(`${ref.path}/`)) docs.delete(p);
        }
        ops.push(`recursiveDelete ${ref.path}`);
    }),
};

// ---- In-memory Storage and Auth ---------------------------------------------------
const files = new Set<string>();
const deleteFiles = vi.fn(async ({ prefix }: { prefix: string }) => {
    for (const f of [...files]) if (f.startsWith(prefix)) files.delete(f);
    ops.push(`deleteFiles ${prefix}`);
});
const authUsers = new Set<string>();
const authError = (code: string) => Object.assign(new Error(code), { code });
const getUser = vi.fn(async (uid: string) => {
    if (!authUsers.has(uid)) throw authError('auth/user-not-found');
    return { uid };
});
const deleteUser = vi.fn(async (uid: string) => {
    if (!authUsers.has(uid)) throw authError('auth/user-not-found');
    authUsers.delete(uid);
    ops.push(`deleteUser ${uid}`);
});

// ---- Module mocks -----------------------------------------------------------------
class FakeHttpsError extends Error {
    constructor(
        public code: string,
        message: string
    ) {
        super(message);
    }
}

vi.mock('../../functions/node_modules/firebase-admin/lib/esm/app/index.js', () => ({
    getApps: () => [{}],
    initializeApp: vi.fn(),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: () => db,
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/storage/index.js', () => ({
    getStorage: () => ({ bucket: () => ({ deleteFiles }) }),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/auth/index.js', () => ({
    getAuth: () => ({ getUser, deleteUser }),
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/v2/providers/https.mjs', () => ({
    onCall: (_opts: unknown, handler: unknown) => handler,
    HttpsError: FakeHttpsError,
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/v1/index.mjs', () => ({
    auth: { user: () => ({ onDelete: (handler: unknown) => handler }) },
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
const generateCoreProfile = vi.fn();
vi.mock('../../functions/aiService', () => ({
    generateCoreProfile: (...a: unknown[]) => generateCoreProfile(...a),
}));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (_k: string, d: string) => d,
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: { ai_model_multi_entry: 'test-model' },
}));

const { deleteAllUserData, deleteAccount, cleanupUserData, isProtectedUid } =
    await import('../../functions/accountDeletion');
const { buildAndSaveCoreProfile } = await import('../../functions/handlers/analysisHandlers');

const callable = deleteAccount as unknown as (request: any) => Promise<any>;
const trigger = cleanupUserData as unknown as (user: { uid: string }) => Promise<void>;

// ---- Fixtures -----------------------------------------------------------------------
const OWNER = 'owner-uid';
const OTHER = 'other-uid';
const PROTECTED = 'protected-uid';
process.env.PROTECTED_UIDS = ` ${PROTECTED}, another-protected-uid `;
const KEY_A = 'aaaaaaaa-1111';
const KEY_B = 'bbbbbbbb-2222';
const KEY_OTHER = 'cccccccc-3333';

function seedAccount(uid: string, accessKey: string) {
    docs.set(`users/${uid}`, { legacyConfig: { recipients: [{ id: 'r1', accessKey }] } });
    docs.set(`users/${uid}/entries/e1`, { transcription: 'secret' });
    docs.set(`users/${uid}/identityImages/i1`, { storagePath: `users/${uid}/identity/i1.jpg` });
    docs.set(`users/${uid}/legacyKeyBundles/b1`, { x: 1 });
    docs.set(`users/${uid}/profile/p1`, { x: 1 });
    // The Mentor's entry embeddings (functions/handlers/mentorMemory.ts).
    docs.set(`users/${uid}/mentorMemory/e1`, { embedding: [0.1, 0.2] });
    docs.set(`users/${uid}/mentorMemory/_state`, { checkedAt: 1 });
    // AI usage counters (functions/src/usageLimits.ts): a day and a month document.
    docs.set(`users/${uid}/aiUsage/2026-12-02`, { mentor: 3, image: 1 });
    docs.set(`users/${uid}/aiUsage/m-2026-12`, { image: 1 });
    docs.set(`user_profiles/${uid}`, { coreProfile: {} });
    docs.set(`user_profiles/${uid}/extra/x`, { x: 1 });
    docs.set(`legacyPortalIndex/${accessKey}`, { ownerUid: uid, recipientId: 'r1' });
    docs.set(`legacy_access_logs/log-${accessKey}`, { accessKey, ip: '1.2.3.4' });
    files.add(`users/${uid}/audio/e1`);
    files.add(`users/${uid}/images/e1_art`);
    files.add(`users/${uid}/identity/profile.jpg`);
    files.add(`users/${uid}/legacy/dedication.webm`);
    authUsers.add(uid);
}

const pathsOf = (uid: string) =>
    [...docs.keys()].filter((p) => p.includes(uid) || JSON.stringify(docs.get(p)).includes(uid));

const request = (uid: string | null, authAgeSeconds = 30, extra: any = {}) => ({
    app: { appId: 'app' },
    auth: uid
        ? { uid, token: { auth_time: Math.floor(Date.now() / 1000) - authAgeSeconds } }
        : undefined,
    data: {},
    ...extra,
});

beforeEach(() => {
    docs.clear();
    files.clear();
    authUsers.clear();
    ops.length = 0;
    failRecursiveDeleteOnce = false;
    vi.clearAllMocks();

    seedAccount(OWNER, KEY_A);
    // A second portal of the owner, and a recipient (OTHER) linked to it.
    docs.set(`legacyPortalIndex/${KEY_B}`, { ownerUid: OWNER, recipientId: 'r2' });
    docs.set(`legacyAccessLinks/${OTHER}_${KEY_A}`, {
        uid: OTHER,
        accessKey: KEY_A,
        ownerUid: OWNER,
    });
    // Someone else's account and portal, with OWNER linked to it as a recipient.
    seedAccount(OTHER, KEY_OTHER);
    docs.set(`legacyAccessLinks/${OWNER}_${KEY_OTHER}`, {
        uid: OWNER,
        accessKey: KEY_OTHER,
        ownerUid: OTHER,
    });
    docs.set(`legacyAccessLinks/third_${KEY_OTHER}`, {
        uid: 'third',
        accessKey: KEY_OTHER,
        ownerUid: OTHER,
    });
});

// ---- deleteAllUserData ----------------------------------------------------------------
describe('deleteAllUserData', () => {
    it('removes every document and file of the user', async () => {
        const result = await deleteAllUserData(OWNER);
        expect(result).toEqual({
            status: 'deleted',
            counts: {
                portalIndex: 2,
                accessLinksAsOwner: 1,
                accessLinksAsRecipient: 1,
                accessLogs: 1,
            },
        });
        expect(pathsOf(OWNER)).toEqual([]);
        expect([...files].filter((f) => f.includes(OWNER))).toEqual([]);
        expect(db.recursiveDelete).toHaveBeenCalledWith(
            expect.objectContaining({ path: `users/${OWNER}` })
        );
        expect(db.recursiveDelete).toHaveBeenCalledWith(
            expect.objectContaining({ path: `user_profiles/${OWNER}` })
        );
        expect(deleteFiles).toHaveBeenCalledWith({ prefix: `users/${OWNER}/`, force: true });
    });

    it('removes the AI usage counters (users/{uid}/aiUsage) with the account', async () => {
        expect(docs.has(`users/${OWNER}/aiUsage/2026-12-02`)).toBe(true);
        await deleteAllUserData(OWNER);
        expect([...docs.keys()].filter((p) => p.startsWith(`users/${OWNER}/aiUsage/`))).toEqual([]);
        expect(docs.has(`users/${OTHER}/aiUsage/2026-12-02`)).toBe(true);
    });

    it("leaves other users' data, portals, links and logs alone", async () => {
        const before = [...docs.keys()].filter(
            (p) => p.includes(OTHER) && !p.includes(`${OTHER}_${KEY_A}`) // OTHER's link to OWNER's portal goes
        );
        await deleteAllUserData(OWNER);
        for (const p of before) expect(docs.has(p)).toBe(true);
        expect(docs.has(`legacyAccessLinks/third_${KEY_OTHER}`)).toBe(true);
        expect(docs.has(`legacyPortalIndex/${KEY_OTHER}`)).toBe(true);
        expect(docs.has(`legacy_access_logs/log-${KEY_OTHER}`)).toBe(true);
        expect([...files].filter((f) => f.includes(OTHER))).toHaveLength(4);
    });

    it('removes portal access before any account data', async () => {
        await deleteAllUserData(OWNER);
        const firstDataStep = ops.findIndex((o) => o.startsWith('recursiveDelete'));
        const portalSteps = [
            `delete legacyPortalIndex/${KEY_A}`,
            `delete legacyPortalIndex/${KEY_B}`,
            `delete legacyAccessLinks/${OTHER}_${KEY_A}`,
        ].map((o) => ops.indexOf(o));
        for (const i of portalSteps) {
            expect(i).toBeGreaterThanOrEqual(0);
            expect(i).toBeLessThan(firstDataStep);
        }
        expect(ops.indexOf(`deleteFiles users/${OWNER}/`)).toBeGreaterThan(firstDataStep);
    });

    it('never deletes an index doc that only matches by accessKey in the config', async () => {
        // OWNER's config lists KEY_OTHER, but the index says OTHER owns it.
        docs.set(`users/${OWNER}`, {
            legacyConfig: { recipients: [{ id: 'x', accessKey: KEY_OTHER }] },
        });
        await deleteAllUserData(OWNER);
        expect(docs.get(`legacyPortalIndex/${KEY_OTHER}`)).toMatchObject({ ownerUid: OTHER });
        expect(docs.has(`legacy_access_logs/log-${KEY_OTHER}`)).toBe(true);
    });

    it('is idempotent', async () => {
        await deleteAllUserData(OWNER);
        const snapshot = [...docs.keys()].sort();
        await expect(deleteAllUserData(OWNER)).resolves.toMatchObject({ status: 'deleted' });
        expect([...docs.keys()].sort()).toEqual(snapshot);
    });

    it('does nothing for a protected uid', async () => {
        seedAccount(PROTECTED, 'pppppppp-0000');
        const before = new Map(docs);
        const filesBefore = new Set(files);
        expect(isProtectedUid(PROTECTED)).toBe(true);
        await expect(deleteAllUserData(PROTECTED)).resolves.toEqual({ status: 'protected' });
        expect(docs).toEqual(before);
        expect(files).toEqual(filesBefore);
        expect(db.recursiveDelete).not.toHaveBeenCalled();
        expect(deleteFiles).not.toHaveBeenCalled();
    });

    it.each(['', 'a/b'])('rejects an invalid uid %j', async (uid) => {
        await expect(deleteAllUserData(uid)).rejects.toThrow();
        expect(db.recursiveDelete).not.toHaveBeenCalled();
    });
});

// ---- deleteAccount callable --------------------------------------------------------------
describe('deleteAccount callable', () => {
    it('deletes the data, then the Auth user, and returns ok', async () => {
        await expect(callable(request(OWNER))).resolves.toEqual({ ok: true });
        expect(pathsOf(OWNER)).toEqual([]);
        expect(authUsers.has(OWNER)).toBe(false);
        expect(ops.indexOf(`deleteUser ${OWNER}`)).toBeGreaterThan(
            ops.indexOf(`deleteFiles users/${OWNER}/`)
        );
    });

    it('takes the uid only from the auth token, never the body', async () => {
        await callable(request(OWNER, 30, { data: { uid: OTHER, userId: OTHER } }));
        expect(authUsers.has(OTHER)).toBe(true);
        expect(docs.has(`users/${OTHER}`)).toBe(true);
        expect(deleteUser).toHaveBeenCalledWith(OWNER);
        expect(deleteUser).not.toHaveBeenCalledWith(OTHER);
    });

    it('rejects a call with no auth', async () => {
        await expect(callable(request(null))).rejects.toMatchObject({ code: 'unauthenticated' });
        expect(ops.filter((o) => !o.startsWith('query'))).toEqual([]);
    });

    it('rejects a call without App Check', async () => {
        await expect(callable(request(OWNER, 30, { app: undefined }))).rejects.toMatchObject({
            code: 'unauthenticated',
        });
        expect(deleteUser).not.toHaveBeenCalled();
    });

    it.each([
        ['stale', 6 * 60],
        ['missing', NaN],
    ])('rejects a %s sign-in with recent-login-required', async (_label, age) => {
        const req = request(OWNER, age as number);
        if (Number.isNaN(age)) delete req.auth!.token.auth_time;
        await expect(callable(req)).rejects.toMatchObject({
            code: 'failed-precondition',
            message: 'recent-login-required',
        });
        expect(docs.has(`users/${OWNER}`)).toBe(true);
        expect(db.recursiveDelete).not.toHaveBeenCalled();
        expect(deleteUser).not.toHaveBeenCalled();
    });

    it('refuses a protected uid with permission-denied and deletes nothing', async () => {
        seedAccount(PROTECTED, 'pppppppp-0000');
        await expect(callable(request(PROTECTED))).rejects.toMatchObject({
            code: 'permission-denied',
        });
        expect(docs.has(`users/${PROTECTED}`)).toBe(true);
        expect(authUsers.has(PROTECTED)).toBe(true);
        expect(deleteFiles).not.toHaveBeenCalled();
    });

    it('keeps the Auth user when data deletion fails, so the user can retry', async () => {
        failRecursiveDeleteOnce = true;
        await expect(callable(request(OWNER))).rejects.toMatchObject({ code: 'internal' });
        expect(authUsers.has(OWNER)).toBe(true);
        expect(deleteUser).not.toHaveBeenCalled();

        await expect(callable(request(OWNER))).resolves.toEqual({ ok: true });
        expect(pathsOf(OWNER)).toEqual([]);
    });

    it('succeeds when the Auth user is already gone', async () => {
        authUsers.delete(OWNER);
        await expect(callable(request(OWNER))).resolves.toEqual({ ok: true });
    });
});

// ---- cleanupUserData trigger --------------------------------------------------------------
describe('cleanupUserData (Auth onDelete)', () => {
    it('runs the same deletion routine', async () => {
        authUsers.delete(OWNER);
        await trigger({ uid: OWNER });
        expect(pathsOf(OWNER)).toEqual([]);
        expect(deleteFiles).toHaveBeenCalledWith({ prefix: `users/${OWNER}/`, force: true });
        expect(docs.has(`legacyPortalIndex/${KEY_A}`)).toBe(false);
    });

    it('keeps a protected account', async () => {
        seedAccount(PROTECTED, 'pppppppp-0000');
        await trigger({ uid: PROTECTED });
        expect(docs.has(`users/${PROTECTED}`)).toBe(true);
        expect(db.recursiveDelete).not.toHaveBeenCalled();
    });

    it('logs instead of throwing when a step fails', async () => {
        failRecursiveDeleteOnce = true;
        await expect(trigger({ uid: OWNER })).resolves.toBeUndefined();
    });
});

// ---- Core-profile save guard ---------------------------------------------------------------
describe('buildAndSaveCoreProfile after the account is deleted', () => {
    it('saves the profile while the account exists', async () => {
        generateCoreProfile.mockResolvedValue({ lifeThemes: [] });
        await buildAndSaveCoreProfile(OWNER, []);
        expect(ops).toContain(`set user_profiles/${OWNER}`);
    });

    it('does not recreate the profile once the Auth user is gone', async () => {
        generateCoreProfile.mockImplementation(async () => {
            // The account is deleted while the model runs.
            await deleteAllUserData(OWNER);
            authUsers.delete(OWNER);
            return { lifeThemes: [] };
        });
        await buildAndSaveCoreProfile(OWNER, []);
        expect(docs.has(`user_profiles/${OWNER}`)).toBe(false);
        expect(ops).not.toContain(`set user_profiles/${OWNER}`);
    });
});

/**
 * legacyPortalIndex sync (server-side, from users/{uid}.legacyConfig).
 *
 * Same module-mocking setup as legacyPublicApi.chat.test.ts: functions/ has its own
 * node_modules, so the firebase packages are mocked by their resolved paths.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---- In-memory legacyPortalIndex and users --------------------------------------
const index = new Map<string, any>();
const users = new Map<string, any>();
const writes: string[] = [];

const db: any = {
    collection: (name: string) => {
        if (name === 'users') {
            return {
                doc: (id: string) => ({
                    get: async () => ({ exists: users.has(id), data: () => users.get(id) }),
                }),
            };
        }
        if (name !== 'legacyPortalIndex') throw new Error(`unexpected collection ${name}`);
        return {
            doc: (id: string) => ({
                get: async () => ({ exists: index.has(id), data: () => index.get(id) }),
                create: async (data: any) => {
                    if (index.has(id)) throw new Error('ALREADY_EXISTS');
                    index.set(id, data);
                    writes.push(`create ${id}`);
                },
                set: async (data: any) => {
                    index.set(id, data);
                    writes.push(`set ${id}`);
                },
                delete: async () => {
                    index.delete(id);
                    writes.push(`delete ${id}`);
                },
            }),
        };
    },
};

// firebase-admin 14 has no namespace entry; mock the modular entry files that
// 'firebase-admin/app' and 'firebase-admin/firestore' resolve to.
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/app/index.js', () => ({
    getApps: () => [{}],
    initializeApp: vi.fn(),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: () => db,
}));
vi.mock(
    '../../functions/node_modules/firebase-functions/lib/esm/v2/providers/firestore.mjs',
    () => ({
        onDocumentWritten: (_opts: unknown, handler: unknown) => handler,
    })
);
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));

const { syncLegacyPortalIndex, onLegacyConfigChange } =
    await import('../../functions/legacyPortalIndexSync');

// ---- Fixtures -------------------------------------------------------------------
const OWNER = 'owner-uid';
const OTHER_OWNER = 'other-owner-uid';
const KEY_A = '11111111-aaaa-4aaa-8aaa-111111111111';
const KEY_B = '22222222-bbbb-4bbb-8bbb-222222222222';

const recipient = (id: string, accessKey: string | undefined, portalEnabled: boolean) => ({
    id,
    name: id,
    accessKey,
    legacyKey: 'secret',
    portalEnabled,
});
const userDoc = (...recipients: any[]) => ({ legacyConfig: { recipients } });
const sync = (previous: any, current: any, owner = OWNER) =>
    syncLegacyPortalIndex(db, owner, previous, current);
const indexed = () =>
    Object.fromEntries([...index].map(([k, v]) => [k, `${v.ownerUid}/${v.recipientId}`]));

beforeEach(() => {
    index.clear();
    users.clear();
    writes.length = 0;
});

describe('syncLegacyPortalIndex', () => {
    it('indexes a portal when the owner enables it', async () => {
        await sync(
            userDoc(recipient('r1', undefined, false)),
            userDoc(recipient('r1', KEY_A, true))
        );
        expect(indexed()).toEqual({ [KEY_A]: `${OWNER}/r1` });
    });

    it('stores only the lookup fields, never the legacy key', async () => {
        await sync(undefined, userDoc(recipient('r1', KEY_A, true)));
        expect(Object.keys(index.get(KEY_A)).sort()).toEqual([
            'ownerUid',
            'recipientId',
            'updatedAt',
        ]);
    });

    it('keeps the entry while the portal is only disabled, so the key stays claimed', async () => {
        const enabled = userDoc(recipient('r1', KEY_A, true));
        await sync(undefined, enabled);
        await sync(enabled, userDoc(recipient('r1', KEY_A, false)));
        expect(indexed()).toEqual({ [KEY_A]: `${OWNER}/r1` });
    });

    it('removes the entry when the recipient is removed, re-keyed, or the user deleted', async () => {
        const both = userDoc(recipient('r1', KEY_A, true), recipient('r2', KEY_B, true));
        await sync(undefined, both);

        await sync(both, userDoc(recipient('r2', KEY_B, true)));
        expect(indexed()).toEqual({ [KEY_B]: `${OWNER}/r2` });

        await sync(userDoc(recipient('r2', KEY_B, true)), userDoc(recipient('r2', KEY_A, true)));
        expect(indexed()).toEqual({ [KEY_A]: `${OWNER}/r2` });

        await sync(userDoc(recipient('r2', KEY_A, true)), undefined);
        expect(indexed()).toEqual({});
    });

    it('repairs a missing entry on any later write to the user document', async () => {
        // The portal was enabled while the client-side sync was failing: no index doc.
        const doc = userDoc(recipient('r1', KEY_A, true));
        await sync(doc, { ...doc, voiceSettings: { authorName: 'x' } });
        expect(indexed()).toEqual({ [KEY_A]: `${OWNER}/r1` });
    });

    it('does no work for users with no portal keys', async () => {
        const reads = vi.spyOn(db, 'collection');
        await sync({ role: 'recipient' }, { role: 'recipient', voiceSettings: {} });
        await sync(undefined, userDoc(recipient('r1', undefined, false)));
        expect(reads).not.toHaveBeenCalled();
        reads.mockRestore();
    });

    it('does not rewrite entries that are already right', async () => {
        const one = userDoc(recipient('r1', KEY_A, true));
        await sync(undefined, one);
        writes.length = 0;
        await sync(one, userDoc(recipient('r1', KEY_A, true), recipient('r2', KEY_B, true)));
        expect(writes).toEqual([`create ${KEY_B}`]);
    });

    it("never takes over or deletes another owner's entry", async () => {
        index.set(KEY_A, { ownerUid: OTHER_OWNER, recipientId: 'victim-r' });

        // An attacker sets their own recipient's accessKey to a portal URL they know…
        const attacker = userDoc(recipient('mine', KEY_A, true));
        await sync(undefined, attacker);
        expect(indexed()).toEqual({ [KEY_A]: `${OTHER_OWNER}/victim-r` });

        // …and then removes it, or deletes their account.
        await sync(attacker, userDoc());
        await sync(attacker, undefined);
        expect(indexed()).toEqual({ [KEY_A]: `${OTHER_OWNER}/victim-r` });
        expect(writes).toEqual([]);
    });

    it("cannot claim a victim's key while the victim's portal is switched off", async () => {
        const victimOn = userDoc(recipient('victim-r', KEY_A, true));
        await sync(undefined, victimOn, OTHER_OWNER);
        await sync(victimOn, userDoc(recipient('victim-r', KEY_A, false)), OTHER_OWNER);

        await sync(undefined, userDoc(recipient('mine', KEY_A, true)));
        expect(indexed()).toEqual({ [KEY_A]: `${OTHER_OWNER}/victim-r` });
    });

    it('indexes at most 50 recipients from one document', async () => {
        const many = Array.from({ length: 500 }, (_, i) =>
            recipient(`r${i}`, `key-${String(i).padStart(8, '0')}`, true)
        );
        await sync(undefined, userDoc(...many));
        expect(index.size).toBe(50);
    });

    it.each([
        ['a path', 'legacyPortalIndex/x/y/z'],
        ['a reserved id', '__name__'],
        ['dots', '..'],
        ['empty', ''],
        ['a non-string', 12345678 as any],
    ])('ignores an accessKey that is %s', async (_label, accessKey) => {
        await sync(undefined, userDoc(recipient('r1', accessKey, true)));
        expect(writes).toEqual([]);
    });

    it('ignores malformed legacyConfig', async () => {
        await sync(undefined, { legacyConfig: { recipients: 'nope' } });
        await sync(undefined, { legacyConfig: { recipients: [null, 5, { portalEnabled: true }] } });
        await sync({ legacyConfig: null }, {});
        expect(writes).toEqual([]);
    });

    it('keeps going when one write fails', async () => {
        const failing: any = {
            collection: () => ({
                doc: (id: string) =>
                    id === KEY_A
                        ? { get: async () => Promise.reject(new Error('unavailable')) }
                        : db.collection('legacyPortalIndex').doc(id),
            }),
        };
        await syncLegacyPortalIndex(
            failing,
            OWNER,
            undefined,
            userDoc(recipient('r1', KEY_A, true), recipient('r2', KEY_B, true))
        );
        expect(index.get(KEY_B)).toMatchObject({ ownerUid: OWNER, recipientId: 'r2' });
    });
});

describe('onLegacyConfigChange trigger', () => {
    const trigger = onLegacyConfigChange as unknown as (event: any) => Promise<void>;
    const event = (before: any, after: any, userId = OWNER) => ({
        params: { userId },
        data: { before: { data: () => before }, after: { data: () => after } },
    });

    it('syncs for the user in the document path, not for anything in the document', async () => {
        const doc = {
            ownerUid: OTHER_OWNER,
            uid: OTHER_OWNER,
            ...userDoc(recipient('r1', KEY_A, true)),
        };
        users.set(OWNER, doc);
        await trigger(event(undefined, doc));
        expect(indexed()).toEqual({ [KEY_A]: `${OWNER}/r1` });
    });

    it('reconciles against the document as it is now, so a late event cannot remove a live entry', async () => {
        const withR1 = userDoc(recipient('r1', KEY_A, true));
        // The owner removed r1 and then restored it. The restore event ran first…
        users.set(OWNER, withR1);
        await trigger(event(userDoc(), withR1));
        // …and the removal event arrives late, with r1 gone in its `after` snapshot.
        await trigger(event(withR1, userDoc()));
        expect(indexed()).toEqual({ [KEY_A]: `${OWNER}/r1` });
    });

    it('removes entries when the user document is deleted', async () => {
        const doc = userDoc(recipient('r1', KEY_A, true));
        users.set(OWNER, doc);
        await trigger(event(undefined, doc));
        users.delete(OWNER);
        await trigger(event(doc, undefined));
        expect(indexed()).toEqual({});
    });
});

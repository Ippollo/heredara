/**
 * AI invite-only allowlist (functions/src/aiAccess.ts). The real Remote Config reader
 * (src/config.ts) runs against a mocked template, so the switch is parsed as deployed:
 * only an explicit false turns enforcement off, and a Remote Config failure falls back
 * to DEFAULT_CONFIG (enforced). The access doc read is a mocked Admin SDK Firestore.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getTemplate = vi.hoisted(() => vi.fn());
const docGet = vi.hoisted(() => vi.fn());
const docPaths = vi.hoisted(() => [] as string[]);
const warn = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn,
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/remote-config/index.js', () => ({
    getRemoteConfig: () => ({ getTemplate }),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => {
    const ref = (path: string): any => ({
        collection: (name: string) => ({ doc: (id: string) => ref(`${path}/${name}/${id}`) }),
        get: () => {
            docPaths.push(path);
            return docGet(path);
        },
    });
    return {
        getFirestore: () => ({
            collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
        }),
    };
});

const DOC = 'users/u1/aiAccess/status';
const WAITLIST = "AI features are invite-only during the alpha. You're on the waitlist.";

/** Remote Config template with the switch set to `value` (undefined: not in the template). */
function switchIs(value: string | undefined) {
    getTemplate.mockResolvedValue({
        parameters:
            value === undefined
                ? {}
                : { feature_ai_allowlist_enforced: { defaultValue: { value } } },
    });
}
const docIs = (data: Record<string, unknown> | undefined) =>
    docGet.mockResolvedValue({ exists: data !== undefined, data: () => data });

// A fresh module per test, so the Remote Config cache starts cold.
async function load() {
    vi.resetModules();
    return await import('../../functions/src/aiAccess');
}

beforeEach(() => {
    getTemplate.mockReset();
    docGet.mockReset();
    warn.mockReset();
    docPaths.length = 0;
    switchIs('true');
});

describe('hasAiAccess while enforced', () => {
    it('is true when the doc says granted: true', async () => {
        docIs({ granted: true, grantedAt: 'ts', note: 'tester' });
        const { hasAiAccess } = await load();
        await expect(hasAiAccess('u1')).resolves.toBe(true);
        expect(docPaths).toEqual([DOC]);
    });

    it('is false when there is no doc', async () => {
        docIs(undefined);
        const { hasAiAccess } = await load();
        await expect(hasAiAccess('u1')).resolves.toBe(false);
    });

    it.each([
        ['granted: false', { granted: false }],
        ['granted: "true" (a string)', { granted: 'true' }],
        ['granted: 1', { granted: 1 }],
        ['no granted field', { note: 'x' }],
    ])('is false when the doc has %s', async (_label, data) => {
        docIs(data);
        const { hasAiAccess } = await load();
        await expect(hasAiAccess('u1')).resolves.toBe(false);
    });

    it('is false, and warns, when the read fails (fail closed)', async () => {
        docGet.mockRejectedValue(new Error('firestore down'));
        const { hasAiAccess } = await load();
        await expect(hasAiAccess('u1')).resolves.toBe(false);
        expect(warn).toHaveBeenCalled();
    });

    it('is false for an empty uid, without a read', async () => {
        const { hasAiAccess } = await load();
        await expect(hasAiAccess('')).resolves.toBe(false);
        expect(docGet).not.toHaveBeenCalled();
    });
});

describe('the feature_ai_allowlist_enforced switch', () => {
    it.each(['false', 'FALSE', ' False '])(
        'is off for the template string %j: everyone has access, no read',
        async (value) => {
            switchIs(value);
            const { hasAiAccess } = await load();
            await expect(hasAiAccess('u1')).resolves.toBe(true);
            expect(docGet).not.toHaveBeenCalled();
        }
    );

    it.each([
        ['"true"', 'true'],
        ['missing from the template', undefined],
        ['garbage', 'nope'],
        ['"0"', '0'],
        ['"no"', 'no'],
    ])('is enforced when the value is %s', async (_label, value) => {
        switchIs(value);
        docIs(undefined);
        const { hasAiAccess } = await load();
        await expect(hasAiAccess('u1')).resolves.toBe(false);
        expect(docGet).toHaveBeenCalled();
    });

    it('is enforced when Remote Config fails (DEFAULT_CONFIG fallback)', async () => {
        getTemplate.mockRejectedValue(new Error('remote config down'));
        docIs(undefined);
        const { hasAiAccess } = await load();
        await expect(hasAiAccess('u1')).resolves.toBe(false);
        expect(docGet).toHaveBeenCalled();
    });

    it('defaults to enforced in DEFAULT_CONFIG', async () => {
        vi.resetModules();
        const { DEFAULT_CONFIG } = await import('../../functions/src/config');
        expect(DEFAULT_CONFIG.feature_ai_allowlist_enforced).toBe(true);
    });
});

describe('assertAiAccess', () => {
    it('resolves for a granted user', async () => {
        docIs({ granted: true });
        const { assertAiAccess } = await load();
        await expect(assertAiAccess('u1')).resolves.toBeUndefined();
    });

    it('throws permission-denied with reason ai-waitlist for a waitlisted user', async () => {
        docIs(undefined);
        const { assertAiAccess } = await load();
        const error: any = await assertAiAccess('u1').catch((e) => e);
        expect(error.code).toBe('permission-denied');
        expect(error.message).toBe(WAITLIST);
        expect(error.details).toEqual({ reason: 'ai-waitlist' });
        // The callable protocol sends this to the client unchanged.
        expect(error.toJSON()).toEqual({
            status: 'PERMISSION_DENIED',
            message: WAITLIST,
            details: { reason: 'ai-waitlist' },
        });
    });

    it('throws when the read fails (fail closed)', async () => {
        docGet.mockRejectedValue(new Error('firestore down'));
        const { assertAiAccess } = await load();
        await expect(assertAiAccess('u1')).rejects.toMatchObject({ code: 'permission-denied' });
    });
});

describe('getAiAccessStatus', () => {
    it('reports allowed and enforced for a granted user', async () => {
        docIs({ granted: true });
        const { getAiAccessStatus } = await load();
        await expect(getAiAccessStatus('u1')).resolves.toEqual({ allowed: true, enforced: true });
    });

    it('reports not allowed for a waitlisted user', async () => {
        docIs(undefined);
        const { getAiAccessStatus } = await load();
        await expect(getAiAccessStatus('u1')).resolves.toEqual({ allowed: false, enforced: true });
    });

    it('reports allowed and not enforced while the switch is off, without a read', async () => {
        switchIs('false');
        const { getAiAccessStatus } = await load();
        await expect(getAiAccessStatus('u1')).resolves.toEqual({ allowed: true, enforced: false });
        expect(docGet).not.toHaveBeenCalled();
    });
});

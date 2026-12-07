/**
 * AI usage limits (functions/src/usageLimits.ts): the default caps, the Remote Config
 * override, the check-and-count transaction, the refund, getUsage, and the helpers for
 * the portal chat and the background profile rebuild.
 *
 * functions/ has its own node_modules, so the firebase packages are mocked by their
 * resolved paths. Firestore is in memory, with a small transaction and FieldValue
 * (increment, serverTimestamp) of its own.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---- In-memory Firestore (documents by full path) ---------------------------------
const docs = new Map<string, Record<string, any>>();
const fail = { transaction: false, read: false, update: false };
const txCalls = vi.fn();

type Op = { __op: 'inc'; n: number } | { __op: 'ts' };
const isOp = (v: unknown): v is Op => !!v && typeof v === 'object' && '__op' in v;

function applyWrite(path: string, data: Record<string, any>) {
    const current = { ...(docs.get(path) ?? {}) };
    for (const [k, v] of Object.entries(data)) {
        if (isOp(v) && v.__op === 'inc') current[k] = (current[k] ?? 0) + v.n;
        else if (isOp(v) && v.__op === 'ts') current[k] = 'SERVER_TIME';
        else current[k] = v;
    }
    docs.set(path, current);
}
const snap = (path: string) => ({
    id: path.split('/').pop(),
    exists: docs.has(path),
    data: () => docs.get(path),
});
function docRef(path: string): any {
    return {
        path,
        id: path.split('/').pop(),
        collection: (name: string) => collectionRef(`${path}/${name}`),
        get: async () => {
            if (fail.read) throw new Error('unavailable');
            return snap(path);
        },
        update: async (data: Record<string, any>) => {
            if (fail.update) throw new Error('unavailable');
            if (!docs.has(path)) throw new Error('NOT_FOUND');
            applyWrite(path, data);
        },
    };
}
function collectionRef(path: string): any {
    return { path, doc: (id: string) => docRef(`${path}/${id}`) };
}
const db: any = {
    collection: (name: string) => collectionRef(name),
    runTransaction: async (fn: (tx: any) => Promise<unknown>) => {
        txCalls();
        if (fail.transaction) throw new Error('ABORTED: too much contention');
        const writes: Array<() => void> = [];
        const tx = {
            get: async (ref: any) => {
                if (writes.length) throw new Error('reads must come before writes');
                return snap(ref.path);
            },
            set: (ref: any, data: Record<string, any>, opts: any) => {
                if (!opts?.merge) throw new Error('expected a merge set');
                writes.push(() => applyWrite(ref.path, data));
            },
        };
        const result = await fn(tx); // a throw discards the writes, like a rollback
        writes.forEach((w) => w());
        return result;
    },
};

// ---- Module mocks -----------------------------------------------------------------
const remoteConfig = vi.hoisted(() => ({ value: '' as unknown, throws: false }));
const logger = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }));

vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: () => db,
    FieldValue: {
        increment: (n: number) => ({ __op: 'inc', n }),
        serverTimestamp: () => ({ __op: 'ts' }),
    },
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/v2/providers/https.mjs', () => {
    class HttpsError extends Error {
        constructor(
            public code: string,
            message: string,
            public details?: unknown
        ) {
            super(message);
        }
    }
    return { HttpsError };
});
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => logger);
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (key: string, d: unknown) => {
        if (key !== 'ai_usage_limits') return d;
        if (remoteConfig.throws) throw new Error('remote config down');
        return remoteConfig.value;
    },
}));

const usage = await import('../../functions/src/usageLimits');
const {
    DEFAULT_USAGE_LIMITS,
    consumeUsage,
    refundUsage,
    getUsageLimits,
    mergeUsageLimits,
    getUsageSummary,
    consumePortalChatUsage,
    tryConsumeProfileRebuild,
    dayKey,
    monthKey,
    dayResetsAt,
    monthResetsAt,
    groupForAction,
    USAGE_GROUPS,
} = usage;

// ---- Fixtures -----------------------------------------------------------------------
const UID = 'user-1';
// 2026-12-15 18:30 UTC (1:30 pm Eastern)
const NOW = Date.UTC(2026, 11, 15, 18, 30);
const DAY = `users/${UID}/aiUsage/2026-12-15`;
const MONTH = `users/${UID}/aiUsage/m-2026-12`;

beforeEach(() => {
    docs.clear();
    fail.transaction = false;
    fail.read = false;
    fail.update = false;
    remoteConfig.value = '';
    remoteConfig.throws = false;
    vi.clearAllMocks();
});

// ---- Defaults and time keys -----------------------------------------------------------
describe('defaults and time keys', () => {
    it('has the approved caps', () => {
        expect(DEFAULT_USAGE_LIMITS).toEqual({
            transcribe: { day: 10 },
            analyze: { day: 20 },
            mentor: { day: 75 },
            search: { day: 25 },
            insight: { day: 10 },
            image: { day: 5, month: 100 },
            portalChat: { day: 50 },
            profileRebuild: { day: 6 },
        });
    });

    it('uses UTC days and months, and resets at the next UTC midnight', () => {
        expect(dayKey(NOW)).toBe('2026-12-15');
        expect(monthKey(NOW)).toBe('m-2026-12');
        expect(dayResetsAt(NOW)).toBe('2026-12-16T00:00:00.000Z');
        expect(monthResetsAt(NOW)).toBe('2027-01-01T00:00:00.000Z');
    });

    it('handles the last millisecond of a day, month and year', () => {
        const t = Date.UTC(2026, 11, 31, 23, 59, 59, 999);
        expect(dayKey(t)).toBe('2026-12-31');
        expect(dayResetsAt(t)).toBe('2027-01-01T00:00:00.000Z');
        expect(dayKey(t + 1)).toBe('2027-01-01');
        expect(monthKey(t + 1)).toBe('m-2027-01');
        expect(dayResetsAt(Date.UTC(2028, 1, 28, 12))).toBe('2028-02-29T00:00:00.000Z');
    });

    it('only maps own keys of the action table', () => {
        expect(groupForAction('mentorChat')).toBe('mentor');
        expect(groupForAction('toString')).toBeUndefined();
        expect(groupForAction('__proto__')).toBeUndefined();
        expect(groupForAction('getUsage')).toBeUndefined();
    });
});

// ---- Check and count ------------------------------------------------------------------
describe('consumeUsage', () => {
    it('counts a call under the cap and returns a ticket', async () => {
        const ticket = await consumeUsage(UID, 'mentor', NOW);
        expect(ticket).toEqual({ uid: UID, group: 'mentor', day: '2026-12-15' });
        expect(docs.get(DAY)).toMatchObject({ mentor: 1, updatedAt: 'SERVER_TIME' });
        expect(docs.get(DAY)?.expireAt).toBeInstanceOf(Date);
        expect(docs.has(MONTH)).toBe(false);
    });

    it('lets the last call under the cap through', async () => {
        docs.set(DAY, { transcribe: 9, mentor: 75 });
        await consumeUsage(UID, 'transcribe', NOW);
        expect(docs.get(DAY)).toMatchObject({ transcribe: 10, mentor: 75 });
    });

    it('refuses at the cap with resource-exhausted, the details and no count', async () => {
        docs.set(DAY, { transcribe: 10 });
        const error = await consumeUsage(UID, 'transcribe', NOW).catch((e) => e);
        expect(error).toMatchObject({
            code: 'resource-exhausted',
            message:
                "You've reached today's limit for transcriptions (10). It resets at midnight UTC.",
            details: {
                group: 'transcribe',
                cap: 10,
                period: 'day',
                resetsAt: '2026-12-16T00:00:00.000Z',
            },
        });
        expect(docs.get(DAY)).toEqual({ transcribe: 10 });
    });

    it('uses the design wording for the Mentor', async () => {
        docs.set(DAY, { mentor: 75 });
        await expect(consumeUsage(UID, 'mentor', NOW)).rejects.toMatchObject({
            message: expect.stringMatching(
                /^You've reached today's limit for Mentor messages \(75\)\./
            ),
        });
    });

    it('counts images against the day and the month', async () => {
        const ticket = await consumeUsage(UID, 'image', NOW);
        expect(ticket).toEqual({ uid: UID, group: 'image', day: '2026-12-15', month: 'm-2026-12' });
        expect(docs.get(DAY)).toMatchObject({ image: 1 });
        expect(docs.get(MONTH)).toMatchObject({ image: 1 });
    });

    it('refuses images at the daily cap of 5', async () => {
        docs.set(DAY, { image: 5 });
        docs.set(MONTH, { image: 40 });
        await expect(consumeUsage(UID, 'image', NOW)).rejects.toMatchObject({
            code: 'resource-exhausted',
            details: { group: 'image', cap: 5, period: 'day' },
        });
        expect(docs.get(MONTH)).toEqual({ image: 40 });
    });

    it('refuses images at the monthly cap of 100, even on a fresh day', async () => {
        docs.set(MONTH, { image: 100 });
        const error = await consumeUsage(UID, 'image', NOW).catch((e) => e);
        expect(error).toMatchObject({
            code: 'resource-exhausted',
            message: "You've reached this month's limit for images (100). It resets on January 1.",
            details: {
                group: 'image',
                cap: 100,
                period: 'month',
                resetsAt: '2027-01-01T00:00:00.000Z',
            },
        });
        expect(docs.has(DAY)).toBe(false);
    });

    it('starts a new count on a new UTC day', async () => {
        docs.set(DAY, { search: 25 });
        const nextDay = Date.UTC(2026, 11, 16, 0, 0, 1);
        await expect(consumeUsage(UID, 'search', nextDay)).resolves.toMatchObject({
            day: '2026-12-16',
        });
        expect(docs.get(`users/${UID}/aiUsage/2026-12-16`)).toMatchObject({ search: 1 });
    });

    it('refuses the call (fail closed) when the transaction fails', async () => {
        fail.transaction = true;
        await expect(consumeUsage(UID, 'mentor', NOW)).rejects.toMatchObject({
            code: 'unavailable',
            message: 'Try again in a moment.',
        });
        expect(logger.error).toHaveBeenCalled();
        expect(docs.size).toBe(0);
    });
});

// ---- Refund ---------------------------------------------------------------------------
describe('refundUsage', () => {
    it('gives back the slot a ticket counted', async () => {
        docs.set(DAY, { analyze: 4 });
        const ticket = await consumeUsage(UID, 'analyze', NOW);
        expect(docs.get(DAY)?.analyze).toBe(5);
        await refundUsage(ticket);
        expect(docs.get(DAY)?.analyze).toBe(4);
    });

    it('gives back the day and the month slot for an image', async () => {
        const ticket = await consumeUsage(UID, 'image', NOW);
        await refundUsage(ticket);
        expect(docs.get(DAY)?.image).toBe(0);
        expect(docs.get(MONTH)?.image).toBe(0);
    });

    it('refunds the day it counted, even after midnight', async () => {
        const ticket = await consumeUsage(UID, 'mentor', Date.UTC(2026, 11, 15, 23, 59, 59));
        docs.set(`users/${UID}/aiUsage/2026-12-16`, { mentor: 3 });
        await refundUsage(ticket);
        expect(docs.get(DAY)?.mentor).toBe(0);
        expect(docs.get(`users/${UID}/aiUsage/2026-12-16`)?.mentor).toBe(3);
    });

    it('never throws and never creates a counter document', async () => {
        await expect(
            refundUsage({ uid: UID, group: 'mentor', day: '2026-12-15' })
        ).resolves.toBeUndefined();
        expect(docs.size).toBe(0);
        fail.update = true;
        docs.set(DAY, { mentor: 2 });
        await expect(
            refundUsage({ uid: UID, group: 'mentor', day: '2026-12-15' })
        ).resolves.toBeUndefined();
        expect(docs.get(DAY)?.mentor).toBe(2);
        expect(logger.warn).toHaveBeenCalled();
    });
});

// ---- Remote Config ----------------------------------------------------------------------
describe('Remote Config override (ai_usage_limits)', () => {
    it('merges an override over the defaults', async () => {
        remoteConfig.value = '{"mentor":{"day":1},"image":{"month":20}}';
        const limits = await getUsageLimits();
        expect(limits.mentor).toEqual({ day: 1 });
        expect(limits.image).toEqual({ day: 5, month: 20 });
        expect(limits.transcribe).toEqual({ day: 10 });

        await consumeUsage(UID, 'mentor', NOW);
        await expect(consumeUsage(UID, 'mentor', NOW)).rejects.toMatchObject({
            code: 'resource-exhausted',
            details: { cap: 1 },
        });
    });

    it('can raise a cap', async () => {
        remoteConfig.value = '{"transcribe":{"day":50}}';
        docs.set(DAY, { transcribe: 10 });
        await expect(consumeUsage(UID, 'transcribe', NOW)).resolves.toBeTruthy();
    });

    it('falls back to the defaults on invalid JSON, with a warning', async () => {
        remoteConfig.value = '{"mentor":{"day":1}';
        expect(await getUsageLimits()).toEqual(DEFAULT_USAGE_LIMITS);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not valid JSON'));
    });

    it.each([['[1,2]'], ['42'], ['"text"'], ['null']])(
        'falls back to the defaults for the non-object %s',
        async (raw) => {
            remoteConfig.value = raw;
            expect(await getUsageLimits()).toEqual(DEFAULT_USAGE_LIMITS);
        }
    );

    it('falls back to the defaults when Remote Config fails', async () => {
        remoteConfig.throws = true;
        expect(await getUsageLimits()).toEqual(DEFAULT_USAGE_LIMITS);
        expect(logger.warn).toHaveBeenCalled();
    });

    it('ignores unknown groups and invalid caps but keeps the valid ones', () => {
        const limits = mergeUsageLimits(
            JSON.stringify({
                bogus: { day: 1 },
                image: { day: -1, month: 'lots' },
                search: { day: 7.9 },
                mentor: 3,
                analyze: { day: null },
            })
        );
        expect(limits.image).toEqual({ day: 5, month: 100 });
        expect(limits.search).toEqual({ day: 7 });
        expect(limits.mentor).toEqual({ day: 75 });
        expect(limits.analyze).toEqual({ day: 20 });
        expect(logger.warn).toHaveBeenCalledTimes(5);
    });

    it('never changes the defaults themselves', async () => {
        remoteConfig.value = '{"mentor":{"day":1}}';
        await getUsageLimits();
        expect(DEFAULT_USAGE_LIMITS.mentor).toEqual({ day: 75 });
    });

    it('turns a group off with a cap of 0, without touching Firestore', async () => {
        remoteConfig.value = '{"search":{"day":0}}';
        await expect(consumeUsage(UID, 'search', NOW)).rejects.toMatchObject({
            code: 'resource-exhausted',
            message: 'Journal searches are turned off for now.',
            details: { group: 'search', cap: 0, period: 'day' },
        });
        expect(txCalls).not.toHaveBeenCalled();
        // Other groups still work.
        await expect(consumeUsage(UID, 'mentor', NOW)).resolves.toBeTruthy();
    });

    it('turns images off with a monthly cap of 0', async () => {
        remoteConfig.value = '{"image":{"month":0}}';
        await expect(consumeUsage(UID, 'image', NOW)).rejects.toMatchObject({
            code: 'resource-exhausted',
            details: { group: 'image', cap: 0, period: 'month' },
        });
    });
});

// ---- getUsage -------------------------------------------------------------------------
describe('getUsageSummary', () => {
    it('returns used and cap per group, images this month, and the reset times', async () => {
        docs.set(DAY, { mentor: 12, image: 2, updatedAt: 'x' });
        docs.set(MONTH, { image: 31 });
        remoteConfig.value = '{"search":{"day":40}}';
        const summary = await getUsageSummary(UID, NOW);
        expect(summary).toEqual({
            day: '2026-12-15',
            resetsAt: '2026-12-16T00:00:00.000Z',
            groups: {
                transcribe: { used: 0, cap: 10 },
                analyze: { used: 0, cap: 20 },
                mentor: { used: 12, cap: 75 },
                search: { used: 0, cap: 40 },
                insight: { used: 0, cap: 10 },
                image: { used: 2, cap: 5 },
                portalChat: { used: 0, cap: 50 },
                profileRebuild: { used: 0, cap: 6 },
            },
            month: {
                resetsAt: '2027-01-01T00:00:00.000Z',
                groups: { image: { used: 31, cap: 100 } },
            },
        });
        expect(txCalls).not.toHaveBeenCalled();
        expect(docs.get(DAY)?.mentor).toBe(12);
    });

    it('ignores the cost map on the day document', async () => {
        docs.set(DAY, {
            mentor: 4,
            cost: { mentorChat: { 'gemini-3_8-flash': { calls: 4, inputTokens: 900 } } },
        });
        const summary = await getUsageSummary(UID, NOW);
        expect(summary.groups.mentor).toEqual({ used: 4, cap: 75 });
        expect(Object.keys(summary.groups).sort()).toEqual([...USAGE_GROUPS].sort());
        expect(JSON.stringify(summary)).not.toContain('cost');
    });

    it('counts and refunds alongside a cost map without touching it', async () => {
        const cost = { mentorChat: { m: { calls: 1 } } };
        docs.set(DAY, { mentor: 1, cost });
        const ticket = await consumeUsage(UID, 'mentor', NOW);
        expect(docs.get(DAY)).toMatchObject({ mentor: 2, cost });
        await refundUsage(ticket);
        expect(docs.get(DAY)).toMatchObject({ mentor: 1, cost });
    });

    it('returns zeros for a user with no usage yet', async () => {
        const summary = await getUsageSummary(UID, NOW);
        expect(Object.values(summary.groups).every((g) => g.used === 0)).toBe(true);
        expect(docs.size).toBe(0);
    });

    it('refuses with unavailable when the read fails', async () => {
        fail.read = true;
        await expect(getUsageSummary(UID, NOW)).rejects.toMatchObject({ code: 'unavailable' });
    });
});

// ---- Portal chat helper (card D) ------------------------------------------------------
describe('consumePortalChatUsage', () => {
    it("counts against the owner's portalChat group", async () => {
        const result = await consumePortalChatUsage('owner-1', NOW);
        expect(result).toEqual({
            ok: true,
            ticket: { uid: 'owner-1', group: 'portalChat', day: '2026-12-15' },
        });
        expect(docs.get('users/owner-1/aiUsage/2026-12-15')).toMatchObject({ portalChat: 1 });
    });

    it('returns the portal message at the cap of 50', async () => {
        docs.set('users/owner-1/aiUsage/2026-12-15', { portalChat: 50 });
        expect(await consumePortalChatUsage('owner-1', NOW)).toEqual({
            ok: false,
            reason: 'limit',
            message: "This portal has reached today's chat limit. Please try again tomorrow.",
            details: {
                group: 'portalChat',
                cap: 50,
                period: 'day',
                resetsAt: '2026-12-16T00:00:00.000Z',
            },
        });
    });

    it('fails closed when the check fails', async () => {
        fail.transaction = true;
        expect(await consumePortalChatUsage('owner-1', NOW)).toMatchObject({
            ok: false,
            reason: 'unavailable',
        });
    });
});

// ---- Profile rebuild helper -----------------------------------------------------------
describe('tryConsumeProfileRebuild', () => {
    it('allows and counts up to 6 a day, then says no without throwing', async () => {
        for (let i = 0; i < 6; i++) {
            expect(await tryConsumeProfileRebuild(UID, NOW)).toEqual({ allowed: true });
        }
        expect(await tryConsumeProfileRebuild(UID, NOW)).toEqual({
            allowed: false,
            reason: 'limit',
        });
        expect(docs.get(DAY)?.profileRebuild).toBe(6);
    });

    it('says no (fail closed) when the check fails', async () => {
        fail.transaction = true;
        expect(await tryConsumeProfileRebuild(UID, NOW)).toEqual({
            allowed: false,
            reason: 'unavailable',
        });
    });
});

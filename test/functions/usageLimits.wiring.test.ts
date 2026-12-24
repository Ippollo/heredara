/**
 * Usage limit wiring in functions/index.ts: every processAIRequest action has a usage
 * group and is counted before its handler runs, a failed handler gets its slot back,
 * getUsage is not counted, and the onEntryChange profile rebuild is skipped silently at
 * its daily cap. The firebase packages, every handler module and the limiter's
 * Firestore calls are mocked; the action table (ACTION_GROUPS) is the real one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';

const handlers = vi.hoisted(() => ({
    handleAnalyzeEntry: vi.fn(),
    handleTranscribeEntry: vi.fn(),
    handleAnalyzeTranscript: vi.fn(),
    handleGenerateMemoryScape: vi.fn(),
    handleBiographerAnalysis: vi.fn(),
    handleExtractLifeThemes: vi.fn(),
    handleRefreshCoreProfile: vi.fn(),
    handleAnalyzeWritingStyle: vi.fn(),
    handleMentorChat: vi.fn(),
    handleSemanticSearch: vi.fn(),
}));
const limiter = vi.hoisted(() => ({
    consumeUsage: vi.fn(),
    refundUsage: vi.fn(),
    getUsageSummary: vi.fn(),
    tryConsumeProfileRebuild: vi.fn(),
}));
const buildAndSaveCoreProfile = vi.hoisted(() => vi.fn());
const firestoreData = vi.hoisted(() => ({ profile: undefined as any, entries: [] as any[] }));
const order = vi.hoisted(() => [] as string[]);
const usageContexts = vi.hoisted(() => [] as Array<{ uid: string; feature: string }>);
// The AI allowlist (src/aiAccess.ts, tested on its own in aiAccess.test.ts).
const access = vi.hoisted(() => ({ allowed: true, enforced: true }));
const WAITLIST_MESSAGE = vi.hoisted(
    () => "AI features are invite-only during the alpha. You're on the waitlist."
);

const { HttpsError } = vi.hoisted(() => {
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

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/v2/providers/https.mjs', () => ({
    onCall: (_opts: unknown, handler: unknown) => handler,
    onRequest: (_o: unknown, h: unknown) => h,
    HttpsError,
}));
vi.mock(
    '../../functions/node_modules/firebase-functions/lib/esm/v2/providers/firestore.mjs',
    () => ({ onDocumentWritten: (_opts: unknown, handler: unknown) => handler })
);
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/params/index.mjs', () => ({
    defineSecret: () => ({ value: () => 'unused-vertex-mode' }),
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/app/index.js', () => ({
    getApps: () => [{}],
    initializeApp: vi.fn(),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => {
    // Just enough for onEntryChange: the profile read and the newest-entries query.
    const query = {
        orderBy: () => query,
        limit: () => query,
        get: async () => ({
            docs: firestoreData.entries.map((e, i) => ({ id: `e${i}`, data: () => e })),
        }),
    };
    return {
        getFirestore: () => ({
            collection: () => ({
                doc: () => ({
                    get: async () => ({
                        data: () =>
                            firestoreData.profile ? { coreProfile: firestoreData.profile } : {},
                    }),
                    collection: () => query,
                }),
            }),
        }),
        FieldValue: {},
    };
});
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (_k: string, d: unknown) => d,
}));
vi.mock('../../functions/src/usageLimits', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ...limiter,
}));
// Records the cost context each model-calling piece of work runs under (the real one is
// covered in usageCost.test.ts).
vi.mock('../../functions/src/usageCost', () => ({
    runWithUsageContext: async (
        ctx: { uid: string; feature: string },
        fn: () => Promise<unknown>
    ) => {
        usageContexts.push(ctx);
        return fn();
    },
}));
vi.mock('../../functions/src/aiAccess', () => ({
    hasAiAccess: vi.fn(async () => access.allowed),
    assertAiAccess: vi.fn(async () => {
        order.push('access');
        if (!access.allowed) {
            throw new HttpsError('permission-denied', WAITLIST_MESSAGE, { reason: 'ai-waitlist' });
        }
    }),
    getAiAccessStatus: vi.fn(async () => ({ ...access })),
}));
vi.mock('../../functions/aiService', () => ({ getConfiguredGenAIClient: () => ({}) }));
vi.mock('../../functions/handlers/entryHandlers', () => ({
    handleAnalyzeEntry: handlers.handleAnalyzeEntry,
    handleTranscribeEntry: handlers.handleTranscribeEntry,
    handleAnalyzeTranscript: handlers.handleAnalyzeTranscript,
}));
vi.mock('../../functions/handlers/imageHandlers', () => ({
    handleGenerateMemoryScape: handlers.handleGenerateMemoryScape,
}));
vi.mock('../../functions/handlers/analysisHandlers', () => ({
    handleBiographerAnalysis: handlers.handleBiographerAnalysis,
    handleExtractLifeThemes: handlers.handleExtractLifeThemes,
    handleRefreshCoreProfile: handlers.handleRefreshCoreProfile,
    handleAnalyzeWritingStyle: handlers.handleAnalyzeWritingStyle,
    buildAndSaveCoreProfile,
}));
vi.mock('../../functions/handlers/mentorHandlers', () => ({
    handleMentorChat: handlers.handleMentorChat,
}));
vi.mock('../../functions/handlers/mentorMemory', () => ({
    syncEntryMemory: vi.fn(async () => 'written'),
}));
vi.mock('../../functions/handlers/searchHandlers', () => ({
    handleSemanticSearch: handlers.handleSemanticSearch,
}));
vi.mock('../../functions/legacyPublicApi', () => ({ legacyPortalApi: vi.fn() }));
vi.mock('../../functions/legacyPortalIndexSync', () => ({ onLegacyConfigChange: vi.fn() }));
vi.mock('../../functions/entryFileCleanup', () => ({ onEntryDeleted: vi.fn() }));
vi.mock('../../functions/signUpLog', () => ({ logNewSignUp: vi.fn() }));
vi.mock('../../functions/accountDeletion', () => ({
    deleteAccount: vi.fn(),
    cleanupUserData: vi.fn(),
    userAccountExists: vi.fn(async () => false),
}));

const { processAIRequest, onEntryChange } = await import('../../functions/index');
const { ACTION_GROUPS, UNCOUNTED_ACTIONS, USAGE_GROUPS } =
    await import('../../functions/src/usageLimits');

const call = processAIRequest as unknown as (req: any) => Promise<any>;
const trigger = onEntryChange as unknown as (event: any) => Promise<void>;
const req = (action: string, extra: Record<string, unknown> = {}) => ({
    app: {},
    auth: { uid: 'token-uid' },
    data: { action, ...extra },
});

// The action names in the processAIRequest routing switches of functions/index.ts
// (line endings normalized: the repo checks out with CRLF).
const indexSource = readFileSync(
    path.resolve(import.meta.dirname, '../../functions/index.ts'),
    'utf8'
).replace(/\r\n/g, '\n');
function casesIn(fnName: string): string[] {
    const start = indexSource.indexOf(`async function ${fnName}(`);
    expect(start, `${fnName} not found in functions/index.ts`).toBeGreaterThan(-1);
    const body = indexSource.slice(start, indexSource.indexOf('\n}\n', start));
    return [...body.matchAll(/case '([^']+)':/g)].map((m) => m[1]);
}
const routedActions = casesIn('runAction');
const uncountedActions = casesIn('runUncountedAction');

const ACTION_HANDLER: Record<string, keyof typeof handlers> = {
    analyzeEntry: 'handleAnalyzeEntry',
    transcribeEntry: 'handleTranscribeEntry',
    analyzeTranscript: 'handleAnalyzeTranscript',
    biographerAnalysis: 'handleBiographerAnalysis',
    generateMemoryScape: 'handleGenerateMemoryScape',
    extractLifeThemes: 'handleExtractLifeThemes',
    mentorChat: 'handleMentorChat',
    semanticSearch: 'handleSemanticSearch',
    refreshCoreProfile: 'handleRefreshCoreProfile',
    analyzeWritingStyle: 'handleAnalyzeWritingStyle',
};

const ticket = (group: string) => ({ uid: 'token-uid', group, day: '2026-12-15' });

beforeEach(() => {
    vi.clearAllMocks();
    order.length = 0;
    usageContexts.length = 0;
    for (const [name, fn] of Object.entries(handlers)) {
        fn.mockImplementation(async () => {
            order.push(`handler ${name}`);
            return { success: true, data: name };
        });
    }
    limiter.consumeUsage.mockImplementation(async (_uid: string, group: string) => {
        order.push(`count ${group}`);
        return ticket(group);
    });
    limiter.refundUsage.mockResolvedValue(undefined);
    limiter.getUsageSummary.mockResolvedValue({ day: '2026-12-15', groups: {} });
    limiter.tryConsumeProfileRebuild.mockResolvedValue({ allowed: true });
    buildAndSaveCoreProfile.mockResolvedValue({ lifeThemes: [] });
    firestoreData.profile = undefined;
    firestoreData.entries = [];
    access.allowed = true;
    access.enforced = true;
});

// ---- Every action has a group ------------------------------------------------------------
describe('every processAIRequest action has a usage group', () => {
    it('finds the routing switch', () => {
        expect(routedActions.length).toBeGreaterThanOrEqual(10);
        expect(uncountedActions.sort()).toEqual(['getAiAccess', 'getUsage']);
    });

    it.each(routedActions)('%s has a group', (action) => {
        expect(Object.prototype.hasOwnProperty.call(ACTION_GROUPS, action)).toBe(true);
        expect(USAGE_GROUPS).toContain(ACTION_GROUPS[action]);
    });

    it('has no group for an action the switch does not route', () => {
        expect(Object.keys(ACTION_GROUPS).sort()).toEqual([...routedActions].sort());
    });

    it('lists exactly the uncounted actions the uncounted switch routes', () => {
        expect([...UNCOUNTED_ACTIONS].sort()).toEqual([...uncountedActions].sort());
        for (const a of uncountedActions) expect(ACTION_GROUPS).not.toHaveProperty(a);
    });
});

// ---- Check and count before each handler ----------------------------------------------
describe('processAIRequest counts every action before its handler', () => {
    it.each(Object.entries(ACTION_HANDLER))(
        '%s counts against its group, then runs %s',
        async (action, handler) => {
            const result = await call(req(action));
            expect(result).toEqual({ success: true, data: handler });
            expect(limiter.consumeUsage).toHaveBeenCalledTimes(1);
            expect(limiter.consumeUsage).toHaveBeenCalledWith('token-uid', ACTION_GROUPS[action]);
            expect(order).toEqual([
                'access',
                `count ${ACTION_GROUPS[action]}`,
                `handler ${handler}`,
            ]);
            expect(limiter.refundUsage).not.toHaveBeenCalled();
        }
    );

    it('trims the action name like before', async () => {
        await call(req('  mentorChat '));
        expect(limiter.consumeUsage).toHaveBeenCalledWith('token-uid', 'mentor');
    });

    it('takes the uid from the auth token, never the body', async () => {
        await call(req('mentorChat', { uid: 'someone-else', userId: 'someone-else' }));
        expect(limiter.consumeUsage).toHaveBeenCalledWith('token-uid', 'mentor');
    });

    it('does not run the handler at the cap, and keeps the resource-exhausted code', async () => {
        const details = {
            group: 'mentor',
            cap: 75,
            period: 'day',
            resetsAt: '2026-12-16T00:00:00.000Z',
        };
        limiter.consumeUsage.mockRejectedValue(
            new HttpsError('resource-exhausted', "You've reached today's limit", details)
        );
        await expect(call(req('mentorChat'))).rejects.toMatchObject({
            code: 'resource-exhausted',
            details,
        });
        expect(handlers.handleMentorChat).not.toHaveBeenCalled();
        expect(limiter.refundUsage).not.toHaveBeenCalled();
    });

    it('does not run the handler when the check fails (fail closed)', async () => {
        limiter.consumeUsage.mockRejectedValue(
            new HttpsError('unavailable', 'Try again in a moment.')
        );
        await expect(call(req('transcribeEntry'))).rejects.toMatchObject({
            code: 'unavailable',
        });
        expect(handlers.handleTranscribeEntry).not.toHaveBeenCalled();
    });

    it('refunds the slot when the handler throws, and still reports the error', async () => {
        handlers.handleSemanticSearch.mockRejectedValue(new Error('model timeout'));
        await expect(call(req('semanticSearch'))).rejects.toMatchObject({
            code: 'internal',
            message: 'Something went wrong. Please try again.',
        });
        expect(limiter.refundUsage).toHaveBeenCalledWith(ticket('search'));
    });

    it('refunds when the handler refuses with its own HttpsError', async () => {
        handlers.handleGenerateMemoryScape.mockRejectedValue(
            new HttpsError('failed-precondition', 'Image generation is turned off.')
        );
        await expect(call(req('generateMemoryScape'))).rejects.toMatchObject({
            code: 'failed-precondition',
        });
        expect(limiter.refundUsage).toHaveBeenCalledWith(ticket('image'));
    });

    it.each(['noSuchAction', 'toString', 'constructor', '__proto__'])(
        'refuses the unknown action %s without counting it',
        async (action) => {
            await expect(call(req(action))).rejects.toMatchObject({ code: 'invalid-argument' });
            expect(limiter.consumeUsage).not.toHaveBeenCalled();
        }
    );
});

// ---- Cost record context -----------------------------------------------------------------
describe('processAIRequest runs each handler in a cost context', () => {
    it.each(Object.entries(ACTION_HANDLER))(
        '%s uses the action name as the feature and the token uid',
        async (action, handler) => {
            await call(req(action, { uid: 'someone-else' }));
            expect(usageContexts).toEqual([{ uid: 'token-uid', feature: action }]);
            expect(order).toEqual([
                'access',
                `count ${ACTION_GROUPS[action]}`,
                `handler ${handler}`,
            ]);
        }
    );

    it('uses the trimmed action name', async () => {
        await call(req('  mentorChat '));
        expect(usageContexts).toEqual([{ uid: 'token-uid', feature: 'mentorChat' }]);
    });

    it('has no context when the call is refused at the cap', async () => {
        limiter.consumeUsage.mockRejectedValue(new HttpsError('resource-exhausted', 'cap'));
        await expect(call(req('mentorChat'))).rejects.toBeDefined();
        expect(usageContexts).toEqual([]);
    });
});

// ---- getUsage ---------------------------------------------------------------------------
describe('getUsage', () => {
    it('returns the summary for the token uid without counting or calling a model', async () => {
        const result = await call(req('getUsage', { uid: 'someone-else' }));
        expect(result).toEqual({ success: true, data: { day: '2026-12-15', groups: {} } });
        expect(limiter.getUsageSummary).toHaveBeenCalledWith('token-uid');
        expect(limiter.consumeUsage).not.toHaveBeenCalled();
        for (const fn of Object.values(handlers)) expect(fn).not.toHaveBeenCalled();
    });

    it('still requires a signed-in user', async () => {
        await expect(
            call({ app: {}, auth: undefined, data: { action: 'getUsage' } })
        ).rejects.toMatchObject({ code: 'unauthenticated' });
        expect(limiter.getUsageSummary).not.toHaveBeenCalled();
    });
});

// ---- onEntryChange profileRebuild cap -----------------------------------------------------
describe('onEntryChange profile rebuild cap', () => {
    const usable = (n: number) => ({
        createdAt: n,
        title: `Entry ${n}`,
        transcription: 'A long enough entry about my father and the workshop behind the house.',
        isProcessing: false,
    });
    const finishEvent = () => ({
        params: { userId: 'u1', entryId: 'e1' },
        data: {
            before: { data: () => ({ ...usable(1), isProcessing: true }) },
            after: { data: () => usable(1) },
        },
    });

    beforeEach(() => {
        // No profile yet and three usable entries: the rules say rebuild (no-profile).
        firestoreData.entries = [usable(1), usable(2), usable(3)];
    });

    it('counts the rebuild against profileRebuild and runs it under the cap', async () => {
        await trigger(finishEvent());
        expect(limiter.tryConsumeProfileRebuild).toHaveBeenCalledWith('u1');
        expect(buildAndSaveCoreProfile).toHaveBeenCalledTimes(1);
    });

    it.each(['limit', 'unavailable'])(
        'skips the rebuild silently when the check says no (%s)',
        async (reason) => {
            limiter.tryConsumeProfileRebuild.mockResolvedValue({ allowed: false, reason });
            await expect(trigger(finishEvent())).resolves.toBeUndefined();
            expect(buildAndSaveCoreProfile).not.toHaveBeenCalled();
        }
    );

    it('does not count when the rules skip the rebuild anyway', async () => {
        firestoreData.profile = { lastAnalyzedAt: Date.now(), entryCount: 3 };
        await trigger(finishEvent());
        expect(limiter.tryConsumeProfileRebuild).not.toHaveBeenCalled();
        expect(buildAndSaveCoreProfile).not.toHaveBeenCalled();
    });

    it('runs the rebuild and the entry memory under their own cost features', async () => {
        await trigger(finishEvent());
        expect(usageContexts).toEqual([
            { uid: 'u1', feature: 'mentorMemory', shouldWrite: expect.any(Function) },
            { uid: 'u1', feature: 'profileRebuild', shouldWrite: expect.any(Function) },
        ]);
    });

    it('skips their cost record once the account is gone', async () => {
        const { userAccountExists } = await import('../../functions/accountDeletion');
        await trigger(finishEvent());
        for (const ctx of usageContexts as unknown as Array<{
            shouldWrite: () => Promise<boolean>;
        }>) {
            await expect(ctx.shouldWrite()).resolves.toBe(false);
        }
        expect(userAccountExists).toHaveBeenCalledWith('u1');
    });

    it('never goes through the processAIRequest counter', async () => {
        await trigger(finishEvent());
        expect(limiter.consumeUsage).not.toHaveBeenCalled();
    });
});

// ---- AI allowlist (src/aiAccess.ts) -------------------------------------------------------
describe('processAIRequest AI allowlist', () => {
    it.each(Object.entries(ACTION_HANDLER))(
        'refuses %s for a waitlisted user without counting it or running %s',
        async (action, handler) => {
            access.allowed = false;
            await expect(call(req(action))).rejects.toMatchObject({
                code: 'permission-denied',
                message: WAITLIST_MESSAGE,
                details: { reason: 'ai-waitlist' },
            });
            expect(limiter.consumeUsage).not.toHaveBeenCalled();
            expect(limiter.refundUsage).not.toHaveBeenCalled();
            expect(handlers[handler]).not.toHaveBeenCalled();
            expect(usageContexts).toEqual([]);
            expect(order).toEqual(['access']);
        }
    );

    it('checks the token uid, never one from the body', async () => {
        const { assertAiAccess } = await import('../../functions/src/aiAccess');
        await call(req('mentorChat', { uid: 'someone-else' }));
        expect(assertAiAccess).toHaveBeenCalledWith('token-uid');
    });

    it('still lets a waitlisted user call getUsage', async () => {
        access.allowed = false;
        const result = await call(req('getUsage'));
        expect(result).toEqual({ success: true, data: { day: '2026-12-15', groups: {} } });
        expect(limiter.consumeUsage).not.toHaveBeenCalled();
    });

    it.each([
        [false, true],
        [true, true],
        [true, false],
    ])(
        'getAiAccess returns { allowed: %s, enforced: %s } uncounted, for the token uid',
        async (allowed, enforced) => {
            access.allowed = allowed;
            access.enforced = enforced;
            const { getAiAccessStatus } = await import('../../functions/src/aiAccess');
            const result = await call(req('getAiAccess', { uid: 'someone-else' }));
            expect(result).toEqual({ success: true, data: { allowed, enforced } });
            expect(getAiAccessStatus).toHaveBeenCalledWith('token-uid');
            expect(limiter.consumeUsage).not.toHaveBeenCalled();
            for (const fn of Object.values(handlers)) expect(fn).not.toHaveBeenCalled();
        }
    );

    it('getAiAccess still requires a signed-in user', async () => {
        await expect(
            call({ app: {}, auth: undefined, data: { action: 'getAiAccess' } })
        ).rejects.toMatchObject({ code: 'unauthenticated' });
    });
});

describe('onEntryChange AI allowlist', () => {
    const usable = (n: number) => ({
        createdAt: n,
        title: `Entry ${n}`,
        transcription: 'A long enough entry about my father and the workshop behind the house.',
        isProcessing: false,
    });
    const finishEvent = () => ({
        params: { userId: 'u1', entryId: 'e1' },
        data: {
            before: { data: () => ({ ...usable(1), isProcessing: true }) },
            after: { data: () => usable(1) },
        },
    });

    beforeEach(() => {
        firestoreData.entries = [usable(1), usable(2), usable(3)];
    });

    it('skips the Mentor memory sync and the profile rebuild silently for a waitlisted user', async () => {
        access.allowed = false;
        const { syncEntryMemory } = await import('../../functions/handlers/mentorMemory');
        const { hasAiAccess } = await import('../../functions/src/aiAccess');
        await expect(trigger(finishEvent())).resolves.toBeUndefined();
        expect(hasAiAccess).toHaveBeenCalledWith('u1');
        expect(syncEntryMemory).not.toHaveBeenCalled();
        expect(limiter.tryConsumeProfileRebuild).not.toHaveBeenCalled();
        expect(buildAndSaveCoreProfile).not.toHaveBeenCalled();
        expect(usageContexts).toEqual([]);
    });

    it('runs both for an allowlisted user', async () => {
        const { syncEntryMemory } = await import('../../functions/handlers/mentorMemory');
        await trigger(finishEvent());
        expect(syncEntryMemory).toHaveBeenCalledTimes(1);
        expect(buildAndSaveCoreProfile).toHaveBeenCalledTimes(1);
    });

    it('does not check access for a change the profile does not see', async () => {
        const { hasAiAccess } = await import('../../functions/src/aiAccess');
        const same = usable(1);
        await trigger({
            params: { userId: 'u1', entryId: 'e1' },
            data: { before: { data: () => same }, after: { data: () => same } },
        });
        expect(hasAiAccess).not.toHaveBeenCalled();
    });
});

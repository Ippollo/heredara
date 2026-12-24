/**
 * Mentor memory wiring in functions/index.ts: processAIRequest hands the mentorChat
 * handler the request (so the uid comes from the auth token), and the onEntryChange
 * trigger keeps an entry's memory in step without letting a failure stop the profile
 * refresh. The firebase packages and every handler module are mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const handleMentorChat = vi.hoisted(() => vi.fn());
const syncEntryMemory = vi.hoisted(() => vi.fn());
const profileGet = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/v2/providers/https.mjs', () => {
    class HttpsError extends Error {
        code: string;
        constructor(code: string, message: string) {
            super(message);
            this.code = code;
        }
    }
    return {
        onCall: (_opts: unknown, handler: unknown) => handler,
        onRequest: (_o: unknown, h: unknown) => h,
        HttpsError,
    };
});
vi.mock(
    '../../functions/node_modules/firebase-functions/lib/esm/v2/providers/firestore.mjs',
    () => ({
        onDocumentWritten: (_opts: unknown, handler: unknown) => handler,
    })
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
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    // Only the profile read is reached: a fresh profile makes the refresh debounce.
    getFirestore: () => ({
        collection: () => ({ doc: () => ({ get: profileGet }) }),
    }),
}));
// The usage limiter (tested in usageLimits*.test.ts): every call is under its cap here.
vi.mock('../../functions/src/usageLimits', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    consumeUsage: vi.fn(async (uid: string, group: string) => ({ uid, group, day: 'd' })),
    refundUsage: vi.fn(async () => undefined),
    tryConsumeProfileRebuild: vi.fn(async () => ({ allowed: true })),
}));
// The AI allowlist (tested in aiAccess.test.ts and usageLimits.wiring.test.ts): everyone
// has access here.
vi.mock('../../functions/src/aiAccess', () => ({
    assertAiAccess: vi.fn(async () => undefined),
    hasAiAccess: vi.fn(async () => true),
    getAiAccessStatus: vi.fn(async () => ({ allowed: true, enforced: true })),
}));
vi.mock('../../functions/aiService', () => ({ getConfiguredGenAIClient: () => ({}) }));
vi.mock('../../functions/handlers/entryHandlers', () => ({
    handleAnalyzeEntry: vi.fn(),
}));
vi.mock('../../functions/handlers/imageHandlers', () => ({
    handleGenerateMemoryScape: vi.fn(),
}));
vi.mock('../../functions/handlers/analysisHandlers', () => ({
    handleBiographerAnalysis: vi.fn(),
    handleExtractLifeThemes: vi.fn(),
    handleRefreshCoreProfile: vi.fn(),
    handleAnalyzeWritingStyle: vi.fn(),
    buildAndSaveCoreProfile: vi.fn(),
}));
vi.mock('../../functions/handlers/mentorHandlers', () => ({ handleMentorChat }));
vi.mock('../../functions/handlers/mentorMemory', () => ({ syncEntryMemory }));
vi.mock('../../functions/handlers/searchHandlers', () => ({
    handleSemanticSearch: vi.fn(),
}));
vi.mock('../../functions/legacyPublicApi', () => ({ legacyPortalApi: vi.fn() }));
vi.mock('../../functions/legacyPortalIndexSync', () => ({ onLegacyConfigChange: vi.fn() }));
vi.mock('../../functions/entryFileCleanup', () => ({ onEntryDeleted: vi.fn() }));
vi.mock('../../functions/signUpLog', () => ({ logNewSignUp: vi.fn() }));
vi.mock('../../functions/accountDeletion', () => ({
    deleteAccount: vi.fn(),
    cleanupUserData: vi.fn(),
}));

const { processAIRequest, onEntryChange } = await import('../../functions/index');
const call = processAIRequest as unknown as (req: any) => Promise<any>;
const trigger = onEntryChange as unknown as (event: any) => Promise<void>;

const usable = {
    createdAt: 1,
    title: 'Dad',
    summary: 'About dad.',
    transcription: 'A long enough entry about my father and the workshop he kept behind the house.',
    isProcessing: false,
};
const event = (before: any, after: any) => ({
    params: { userId: 'u1', entryId: 'e1' },
    data: {
        before: { data: () => before },
        after: { data: () => after },
    },
});

beforeEach(() => {
    vi.clearAllMocks();
    handleMentorChat.mockResolvedValue({ success: true, data: 'hi' });
    syncEntryMemory.mockResolvedValue('written');
    profileGet.mockResolvedValue({
        data: () => ({ coreProfile: { lastAnalyzedAt: Date.now(), entryCount: 10 } }),
    });
});

describe('processAIRequest mentorChat', () => {
    it('passes the request, so the handler takes the uid from the auth token', async () => {
        const request = {
            app: {},
            auth: { uid: 'token-uid' },
            data: {
                action: 'mentorChat',
                history: [] as unknown[],
                message: 'hi',
                userId: 'someone-else',
            },
        };
        await call(request);
        expect(handleMentorChat).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'hi' }),
            expect.objectContaining({ auth: { uid: 'token-uid' } })
        );
    });
});

describe('onEntryChange keeps the Mentor memory in step', () => {
    it('syncs the memory when an entry finishes analysis', async () => {
        await trigger(event({ ...usable, isProcessing: true }, usable));
        expect(syncEntryMemory).toHaveBeenCalledWith('u1', 'e1', usable);
    });

    it('syncs (removes) the memory when an entry is deleted', async () => {
        await trigger(event(usable, undefined));
        expect(syncEntryMemory).toHaveBeenCalledWith('u1', 'e1', undefined);
    });

    it('does nothing while an entry is still processing', async () => {
        await trigger(event(undefined, { ...usable, isProcessing: true }));
        expect(syncEntryMemory).not.toHaveBeenCalled();
    });

    it('still runs the profile refresh check when the memory sync fails', async () => {
        syncEntryMemory.mockRejectedValue(new Error('embedding unavailable'));
        await expect(trigger(event({ ...usable, isProcessing: true }, usable))).resolves.toBe(
            undefined
        );
        expect(profileGet).toHaveBeenCalled();
    });
});

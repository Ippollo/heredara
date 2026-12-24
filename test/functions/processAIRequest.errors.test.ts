/**
 * processAIRequest: an HttpsError thrown by a handler keeps its code; other errors are
 * wrapped as 'internal'. The firebase packages and every handler module are mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const generateMemoryScape = vi.hoisted(() => vi.fn());
const handleMentorChat = vi.hoisted(() => vi.fn());
const entry = vi.hoisted(() => ({
    handleAnalyzeEntry: vi.fn(),
    handleTranscribeEntry: vi.fn(),
    handleAnalyzeTranscript: vi.fn(),
}));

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
    getFirestore: () => ({}),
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
    ...entry,
}));
vi.mock('../../functions/handlers/imageHandlers', () => ({
    handleGenerateMemoryScape: generateMemoryScape,
}));
vi.mock('../../functions/handlers/analysisHandlers', () => ({
    handleBiographerAnalysis: vi.fn(),
    handleExtractLifeThemes: vi.fn(),
    handleRefreshCoreProfile: vi.fn(),
    handleAnalyzeWritingStyle: vi.fn(),
    buildAndSaveCoreProfile: vi.fn(),
}));
vi.mock('../../functions/handlers/mentorHandlers', () => ({
    handleMentorChat,
}));
vi.mock('../../functions/handlers/mentorMemory', () => ({ syncEntryMemory: vi.fn() }));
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

const { processAIRequest } = await import('../../functions/index');
const { HttpsError } =
    // @ts-expect-error no type declarations for the mocked .mjs path
    await import('../../functions/node_modules/firebase-functions/lib/esm/v2/providers/https.mjs');
const call = processAIRequest as unknown as (req: any) => Promise<any>;
const req = (action: string) => ({ app: {}, auth: { uid: 'u' }, data: { action } });

beforeEach(() => {
    generateMemoryScape.mockReset();
    handleMentorChat.mockReset();
});

describe('processAIRequest error handling', () => {
    it('passes an HttpsError from a handler through with its code', async () => {
        generateMemoryScape.mockRejectedValue(
            new HttpsError('failed-precondition', 'Image generation is turned off.')
        );
        await expect(call(req('generateMemoryScape'))).rejects.toMatchObject({
            code: 'failed-precondition',
            message: 'Image generation is turned off.',
        });
    });

    it('wraps a plain Error as internal with a fixed message, never its own text', async () => {
        handleMentorChat.mockRejectedValue(
            new TypeError("Cannot read properties of undefined (reading 'x')")
        );
        const error = await call(req('mentorChat')).catch((e: any) => e);
        expect(error).toMatchObject({
            code: 'internal',
            message: 'Something went wrong. Please try again.',
        });
        expect(error.message).not.toContain('Cannot read');
    });

    it.each([
        ['null', null],
        ['a string', 'mentorChat'],
        ['an array', ['mentorChat']],
        ['a number', 7],
    ])('refuses request data that is %s', async (_label, data) => {
        await expect(call({ app: {}, auth: { uid: 'u' }, data })).rejects.toMatchObject({
            code: 'invalid-argument',
        });
        expect(handleMentorChat).not.toHaveBeenCalled();
    });

    it.each([
        ['missing', undefined],
        ['empty', '  '],
        ['a number', 5],
        ['an object', { x: 1 }],
    ])('refuses an action that is %s', async (_label, action) => {
        await expect(call({ app: {}, auth: { uid: 'u' }, data: { action } })).rejects.toMatchObject(
            { code: 'invalid-argument' }
        );
    });

    it('refuses an unknown action as invalid-argument', async () => {
        await expect(call(req('nope'))).rejects.toMatchObject({
            code: 'invalid-argument',
            message: 'Unknown action.',
        });
    });
});

describe('processAIRequest routing of the two-step recording actions', () => {
    beforeEach(() => {
        Object.values(entry).forEach((fn) => fn.mockReset());
    });

    it.each([
        ['transcribeEntry', 'handleTranscribeEntry', { entryId: 'e1' }],
        ['analyzeTranscript', 'handleAnalyzeTranscript', { transcription: 'Words.' }],
    ] as const)('routes %s with the data and the request', async (action, handler, data) => {
        entry[handler].mockResolvedValue({ success: true, data: {} });
        const request = { app: {}, auth: { uid: 'u' }, data: { action, ...data } };

        await call(request);

        expect(entry[handler]).toHaveBeenCalledWith(data, request);
    });

    it('still requires a signed-in user', async () => {
        await expect(
            call({ app: {}, auth: undefined, data: { action: 'transcribeEntry', entryId: 'e1' } })
        ).rejects.toMatchObject({ code: 'unauthenticated' });
        expect(entry.handleTranscribeEntry).not.toHaveBeenCalled();
    });
});

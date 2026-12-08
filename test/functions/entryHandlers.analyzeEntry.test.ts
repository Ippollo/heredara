/**
 * handleAnalyzeEntry input checks (text and inline audio are bounded and shaped before any
 * model call), the thinking budget it passes, and the bounded voice profile cache.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const ai = vi.hoisted(() => ({ generateContent: vi.fn() }));
const level = vi.hoisted(() => ({ current: null as string | null }));
const userGet = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (_key: string, d: unknown): Promise<unknown> => d,
    getThinkingLevel: async (): Promise<string | null> => level.current,
    DEFAULT_CONFIG: { ai_model_single_entry: 'gemini-3.8-flash' },
}));
vi.mock('../../functions/aiService', () => ai);
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => {
    const empty = { docs: [] as unknown[] };
    const query = { orderBy: () => query, limit: () => query, get: async () => empty };
    const userDoc = { get: userGet, collection: () => query };
    return { getFirestore: () => ({ collection: () => ({ doc: () => userDoc }) }) };
});

const {
    handleAnalyzeEntry,
    MAX_ANALYSIS_TRANSCRIPT_CHARS,
    MAX_INLINE_AUDIO_BASE64_CHARS,
    INLINE_AUDIO_MAX_BYTES,
    VOICE_PROFILE_CACHE_MAX,
} = await import('../../functions/handlers/entryHandlers');
const analysis = JSON.stringify({
    transcription: 't',
    title: 'T',
    summary: 'S',
    mood: 'Calm',
    tags: ['a'],
    insights: [],
});
const call = (data: any, uid?: string) =>
    handleAnalyzeEntry(data, (uid ? { auth: { uid } } : {}) as any);

beforeEach(() => {
    vi.clearAllMocks();
    level.current = null;
    ai.generateContent.mockResolvedValue(analysis);
    userGet.mockResolvedValue({ data: () => ({}) });
});

describe('handleAnalyzeEntry input checks', () => {
    it('accepts text at the limit and audio with a data string', async () => {
        await call({ input: 'x'.repeat(MAX_ANALYSIS_TRANSCRIPT_CHARS), isAudio: false });
        await call({ input: { data: 'QUJD', mimeType: 'audio/webm' }, isAudio: true });
        expect(ai.generateContent).toHaveBeenCalledTimes(2);
    });

    it('rejects text over the transcript limit', async () => {
        await expect(
            call({ input: 'x'.repeat(MAX_ANALYSIS_TRANSCRIPT_CHARS + 1), isAudio: false })
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        expect(ai.generateContent).not.toHaveBeenCalled();
    });

    it.each([42, { data: 'x' }, ['a'], true])('rejects non-string text input %j', async (input) => {
        await expect(call({ input, isAudio: false })).rejects.toMatchObject({
            code: 'invalid-argument',
        });
        expect(ai.generateContent).not.toHaveBeenCalled();
    });

    it.each([
        ['a string', 'not audio'],
        ['no data', { mimeType: 'audio/webm' }],
        ['numeric data', { data: 5 }],
        ['empty data', { data: '' }],
        ['a numeric mimeType', { data: 'QUJD', mimeType: 5 }],
        ['an array', ['QUJD']],
    ])('rejects a malformed audio object (%s)', async (_label, input) => {
        await expect(call({ input, isAudio: true })).rejects.toMatchObject({
            code: 'invalid-argument',
        });
        expect(ai.generateContent).not.toHaveBeenCalled();
    });

    it('rejects audio over the inline limit', async () => {
        expect(MAX_INLINE_AUDIO_BASE64_CHARS).toBeGreaterThanOrEqual(
            Math.ceil((INLINE_AUDIO_MAX_BYTES * 4) / 3)
        );
        await expect(
            call({
                input: { data: 'A'.repeat(MAX_INLINE_AUDIO_BASE64_CHARS + 1) },
                isAudio: true,
            })
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        expect(ai.generateContent).not.toHaveBeenCalled();
    });
});

describe('handleAnalyzeEntry thinking budget', () => {
    it.each([
        ['minimal', 1024],
        ['low', 1024],
        ['medium', 4096],
        ['high', 8192],
    ])('passes thinkingBudget for %s', async (lvl, budget) => {
        level.current = lvl;
        await call({ input: 'A day.', isAudio: false });
        expect(ai.generateContent.mock.calls[0][0].config.thinkingConfig).toEqual({
            thinkingBudget: budget,
        });
    });

    it('passes no thinking config when there is no level', async () => {
        await call({ input: 'A day.', isAudio: false });
        expect(ai.generateContent.mock.calls[0][0].config.thinkingConfig).toBeUndefined();
    });
});

describe('voice profile cache', () => {
    it('serves a user from the cache, and is bounded', async () => {
        await call({ input: 'A day.', isAudio: false }, 'first');
        await call({ input: 'A day.', isAudio: false }, 'first');
        expect(userGet).toHaveBeenCalledTimes(1);

        // Fill the cache past its cap: the oldest user ('first') is evicted
        for (let i = 0; i < VOICE_PROFILE_CACHE_MAX; i++) {
            await call({ input: 'A day.', isAudio: false }, `user-${i}`);
        }
        userGet.mockClear();
        await call({ input: 'A day.', isAudio: false }, 'first');
        expect(userGet).toHaveBeenCalledTimes(1);
        // A recent user is still cached
        await call({ input: 'A day.', isAudio: false }, `user-${VOICE_PROFILE_CACHE_MAX - 1}`);
        expect(userGet).toHaveBeenCalledTimes(1);
    });
});

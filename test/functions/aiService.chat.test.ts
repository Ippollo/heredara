/**
 * aiService.chat: a blocked or empty reply comes back as '' and its reason is logged,
 * without any message text. The real aiService runs; the GenAI client and logger are faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const generateContent = vi.hoisted(() => vi.fn());
const warn = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/@google/genai/dist/node/index.mjs', () => ({
    GoogleGenAI: class {
        models = { generateContent };
    },
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: vi.fn(),
    FieldValue: {},
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/v2/index.mjs', () => ({
    logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn,
    error: vi.fn(),
    info: vi.fn(),
}));

const { chat, getConfiguredGenAIClient } = await import('../../functions/aiService');

const ask = () =>
    chat({
        model: 'm',
        history: [{ role: 'user', parts: [{ text: 'a private message' }] }],
        uid: 'u1',
    });
const emptyReplyLogs = () => warn.mock.calls.filter(([m]) => String(m).includes('Empty reply'));

beforeEach(() => {
    vi.stubEnv('GCLOUD_PROJECT', 'demo-project');
    vi.stubEnv('VERTEX_AI_ENABLED', 'true');
    generateContent.mockReset();
    warn.mockReset();
    getConfiguredGenAIClient();
});
afterEach(() => {
    vi.unstubAllEnvs();
});

describe('chat', () => {
    it('returns the reply and logs nothing about it', async () => {
        generateContent.mockResolvedValue({ text: 'Hello' });
        expect(await ask()).toBe('Hello');
        expect(emptyReplyLogs()).toHaveLength(0);
    });

    it.each([
        ['a blocked reply', { candidates: [{ finishReason: 'SAFETY' }] }, 'SAFETY', undefined],
        [
            'a blocked prompt',
            { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } },
            undefined,
            'PROHIBITED_CONTENT',
        ],
    ])('returns an empty string for %s and logs why', async (_n, response, finish, block) => {
        generateContent.mockResolvedValue(response);
        expect(await ask()).toBe('');
        expect(emptyReplyLogs()).toEqual([
            [
                expect.any(String),
                { chat: 'mentor', uid: 'u1', finishReason: finish, blockReason: block },
            ],
        ]);
        expect(JSON.stringify(warn.mock.calls)).not.toContain('private message');
    });
});

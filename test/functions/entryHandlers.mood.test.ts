/**
 * handleAnalyzeEntry: the prompt offers the fixed mood list, the schema limits
 * mood to it, and a mood the model invents is mapped onto the list.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MOODS } from '../../functions/src/moods';

const generateContent = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (_key: string, d: unknown): Promise<unknown> => d,
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: { ai_model_single_entry: 'model' },
}));
vi.mock('../../functions/aiService', () => ({ generateContent }));

const { handleAnalyzeEntry } = await import('../../functions/handlers/entryHandlers');

const call = () => handleAnalyzeEntry({ input: 'A quiet day.', isAudio: false } as any, {} as any);

beforeEach(() => {
    generateContent.mockReset();
});

describe('handleAnalyzeEntry mood', () => {
    it('puts the list in the prompt and the schema', async () => {
        generateContent.mockResolvedValue(JSON.stringify({ mood: 'Calm' }));
        await call();
        const arg = generateContent.mock.calls[0][0];
        for (const m of MOODS) expect(arg.systemInstruction).toContain(m);
        expect(arg.config.responseSchema.properties.mood.enum).toEqual([...MOODS]);
    });
    it('maps an invented mood onto the list', async () => {
        generateContent.mockResolvedValue(JSON.stringify({ mood: 'Contemplative' }));
        expect((await call()).data.mood).toBe('Reflective');
    });
    it('uses the fallback when mood is missing', async () => {
        generateContent.mockResolvedValue(JSON.stringify({}));
        expect((await call()).data.mood).toBe('Reflective');
    });
});

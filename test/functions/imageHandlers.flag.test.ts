/**
 * handleGenerateMemoryScape: the feature_memory_scape_enabled flag is enforced on the
 * server and fails closed. Only boolean true or the string 'true' turns it on.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const flagValue = vi.hoisted(() => ({ current: undefined as unknown }));
const generateContent = vi.hoisted(() => vi.fn());
const generateImage = vi.hoisted(() => vi.fn());
const getInitializedGenAIClient = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (key: string, d: unknown): Promise<unknown> =>
        key === 'feature_memory_scape_enabled' ? flagValue.current : d,
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: {
        ai_model_creative: 'creative',
        ai_model_image_edit: 'edit',
        ai_model_image_generation: 'generate',
    },
}));
vi.mock('../../functions/aiService', () => ({ generateImage, getInitializedGenAIClient }));

const { handleGenerateMemoryScape } = await import('../../functions/handlers/imageHandlers');

const request: any = { entry: { title: 'T', summary: 'S', mood: 'Calm' } };

beforeEach(() => {
    generateContent.mockReset().mockResolvedValue({ text: 'a quiet river at dusk' });
    generateImage.mockReset().mockResolvedValue({ data: 'BASE64' });
    getInitializedGenAIClient.mockReset().mockReturnValue({ models: { generateContent } });
});

describe('handleGenerateMemoryScape flag', () => {
    it.each([true, 'true', ' TRUE ', 'True'])('runs the model when the flag is %j', async (v) => {
        flagValue.current = v;
        const result = await handleGenerateMemoryScape(request);
        expect(result.success).toBe(true);
        expect(generateContent).toHaveBeenCalled();
        expect(generateImage).toHaveBeenCalled();
    });

    it.each([
        ['the string false', 'false'],
        ['boolean false', false],
        ['undefined (missing)', undefined],
        ['null', null],
        ['empty string', ''],
        ['garbage', 'yes please'],
        ['the number 1', 1],
    ])('refuses without calling a model when the flag is %s', async (_label, v) => {
        flagValue.current = v;
        await expect(handleGenerateMemoryScape(request)).rejects.toMatchObject({
            code: 'failed-precondition',
            message: 'Image generation is turned off.',
        });
        expect(generateContent).not.toHaveBeenCalled();
        expect(generateImage).not.toHaveBeenCalled();
    });
});

describe('handleGenerateMemoryScape without an AI client', () => {
    it('throws AI not initialized', async () => {
        flagValue.current = true;
        getInitializedGenAIClient.mockImplementation(() => {
            throw new Error('AI not initialized');
        });
        await expect(handleGenerateMemoryScape(request)).rejects.toThrow('AI not initialized');
        expect(generateImage).not.toHaveBeenCalled();
    });
});

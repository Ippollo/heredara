/**
 * handleGenerateMemoryScape: input validation, and no photo-less fallback when a reference
 * photo was given but the image-edit model returned no image.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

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
        key === 'feature_memory_scape_enabled' ? true : d,
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: {
        ai_model_creative: 'creative',
        ai_model_image_edit: 'edit',
        ai_model_image_generation: 'generate',
    },
}));
vi.mock('../../functions/aiService', () => ({ generateImage, getInitializedGenAIClient }));

const { handleGenerateMemoryScape, MAX_IDENTITY_IMAGE_BYTES } =
    await import('../../functions/handlers/imageHandlers');

const entry = { title: 'T', summary: 'S', mood: 'Calm' };
const photo = { mimeType: 'image/jpeg', data: 'QUJD' };
const run = (data: any) => handleGenerateMemoryScape(data);

beforeEach(() => {
    generateContent.mockReset();
    generateImage.mockReset().mockResolvedValue({ mimeType: 'image/png', data: 'GENERATED' });
    getInitializedGenAIClient.mockReset().mockReturnValue({ models: { generateContent } });
    generateContent.mockResolvedValue({ text: 'a quiet river' });
});

describe('handleGenerateMemoryScape input', () => {
    it.each([undefined, null, 'text', 5, ['a']])('rejects the entry %j', async (bad) => {
        await expect(run({ entry: bad })).rejects.toMatchObject({ code: 'invalid-argument' });
        expect(generateContent).not.toHaveBeenCalled();
    });

    it.each([
        ['no data', { mimeType: 'image/png' }],
        ['numeric data', { mimeType: 'image/png', data: 5 }],
        ['empty data', { mimeType: 'image/png', data: '' }],
        ['a non-image type', { mimeType: 'text/html', data: 'QUJD' }],
        ['gif', { mimeType: 'image/gif', data: 'QUJD' }],
        ['a numeric type', { mimeType: 5, data: 'QUJD' }],
        [
            'too much data',
            {
                mimeType: 'image/png',
                data: 'A'.repeat(Math.ceil(MAX_IDENTITY_IMAGE_BYTES / 3) * 4 + 1),
            },
        ],
    ])('rejects a reference photo with %s', async (_label, identityImage) => {
        await expect(run({ entry, identityImage })).rejects.toMatchObject({
            code: 'invalid-argument',
        });
        expect(generateContent).not.toHaveBeenCalled();
    });

    it.each(['image/jpeg', 'image/png', 'image/webp'])('accepts %s', async (mimeType) => {
        generateContent.mockResolvedValueOnce({ text: 'prompt' }).mockResolvedValueOnce({
            candidates: [{ content: { parts: [{ inlineData: { mimeType, data: 'OUT' } }] } }],
        });
        const result = await run({ entry, identityImage: { mimeType, data: 'QUJD' } });
        expect(result.data.data).toBe('OUT');
        expect(generateImage).not.toHaveBeenCalled();
    });

    it('treats a null reference photo as none and generates from the prompt alone', async () => {
        const result = await run({ entry, identityImage: null });
        // The type is the one the model returned, not an assumed one
        expect(result).toEqual({
            success: true,
            data: { mimeType: 'image/png', data: 'GENERATED' },
        });
        expect(generateImage).toHaveBeenCalledWith({
            model: 'generate',
            prompt: 'a quiet river',
            aspectRatio: '4:3',
        });
        expect(generateContent).toHaveBeenCalledTimes(1);
    });
});

describe('handleGenerateMemoryScape with a reference photo', () => {
    it.each([
        ['no candidates', {}],
        ['a text-only reply', { candidates: [{ content: { parts: [{ text: 'cannot' }] } }] }],
        ['a blocked reply', { candidates: [{ finishReason: 'IMAGE_SAFETY' }] }],
    ])('fails with a plain message and no second image on %s', async (_label, reply) => {
        generateContent.mockResolvedValueOnce({ text: 'prompt' }).mockResolvedValueOnce(reply);
        await expect(run({ entry, identityImage: photo })).rejects.toMatchObject({
            code: 'failed-precondition',
            message: "We couldn't make this image with your photo. Please try again.",
        });
        expect(generateImage).not.toHaveBeenCalled();
    });
});

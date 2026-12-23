/**
 * generateImage calls a Gemini image model with generateContent (Imagen's generateImages
 * endpoint is shut down) and returns the image with the type the model reported.
 *
 * The real aiService runs; the GenAI client and the logger are faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const generateContent = vi.hoisted(() => vi.fn());
const generateImages = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/@google/genai/dist/node/index.mjs', () => ({
    GoogleGenAI: class {
        models = { generateContent, generateImages };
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
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));

const { generateImage, getConfiguredGenAIClient } = await import('../../functions/aiService');

const reply = (parts: unknown[]) => ({ candidates: [{ content: { parts } }] });

beforeEach(() => {
    vi.stubEnv('GCLOUD_PROJECT', 'demo-project');
    vi.stubEnv('VERTEX_AI_ENABLED', 'true');
    generateContent.mockReset();
    generateImages.mockReset();
    getConfiguredGenAIClient();
});
afterEach(() => vi.unstubAllEnvs());

describe('generateImage', () => {
    it('asks for a 4:3 JPEG and returns the image with its own type', async () => {
        generateContent.mockResolvedValue(
            reply([{ text: 'Here you go' }, { inlineData: { mimeType: 'image/png', data: 'IMG' } }])
        );
        await expect(generateImage({ model: 'm', prompt: 'a river' })).resolves.toEqual({
            mimeType: 'image/png',
            data: 'IMG',
        });
        expect(generateContent).toHaveBeenCalledWith({
            model: 'm',
            contents: 'a river',
            config: {
                responseModalities: ['IMAGE'],
                imageConfig: { aspectRatio: '4:3', outputMimeType: 'image/jpeg' },
            },
        });
        expect(generateImages).not.toHaveBeenCalled();
    });

    it('leaves out the output type outside Vertex mode, where the SDK rejects it', async () => {
        vi.stubEnv('VERTEX_AI_ENABLED', 'false');
        generateContent.mockResolvedValue(reply([{ inlineData: { data: 'IMG' } }]));
        await generateImage({ model: 'm', prompt: 'p' });
        expect(generateContent.mock.calls[0][0].config.imageConfig).toEqual({ aspectRatio: '4:3' });
    });

    it.each([
        ['no candidates', {}],
        ['a text-only reply', reply([{ text: 'cannot' }])],
        ['a blocked reply', { candidates: [{ finishReason: 'IMAGE_SAFETY' }] }],
    ])('throws on %s', async (_label, response) => {
        generateContent.mockResolvedValue(response);
        await expect(generateImage({ model: 'm', prompt: 'p' })).rejects.toThrow(
            'No image generated'
        );
    });
});

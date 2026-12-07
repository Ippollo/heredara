/**
 * Model capability checks shared by the AI handlers.
 */

// Gemini variants that never take a thinking config (image, audio, embedding models).
const NON_THINKING_VARIANT = /(?:^|-)(?:image|tts|live|audio|embedding)(?:-|$)/;

/**
 * Whether a model accepts a thinking config (`thinkingLevel`, or the thinking budget).
 * True for text Gemini 3.x and newer (gemini-3-flash, gemini-3.8-flash, gemini-4-argon);
 * false for Gemini 2.x and older, image/audio/embedding variants, and non-Gemini models
 * (Imagen and so on).
 */
export function supportsThinkingLevel(modelId: unknown): boolean {
    if (typeof modelId !== 'string') return false;
    const name = modelId
        .trim()
        .toLowerCase()
        .replace(/^models\//, '');
    const match = /^gemini-(\d+)(?:\.\d+)*(?:-|$)/.exec(name);
    if (!match || Number(match[1]) < 3) return false;
    return !NON_THINKING_VARIANT.test(name);
}

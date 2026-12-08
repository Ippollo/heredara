/**
 * Image Handlers
 *
 * Handles image generation: MemoryScape.
 */

import * as logger from 'firebase-functions/logger';
import { HttpsError } from 'firebase-functions/v2/https';
import * as aiService from '../aiService';
import { getRemoteConfigValue, getThinkingLevel, DEFAULT_CONFIG } from '../src/config';
import { supportsThinkingLevel } from '../src/modelCapabilities';
import type { GenerateMemoryScapeRequest } from '../types';

// The styles the app offers. Anything else (an old or hand-made request) uses the default.
const MEDIUMS = [
    '35mm film',
    'medium format digital',
    'oil painting',
    'watercolor',
    'charcoal sketch',
    'soft pastel',
    'polaroid',
    'mixed media',
];
const DEFAULT_MEDIUM = '35mm film';

/** Largest reference photo accepted (decoded), the same bound the portal uses for inline images. */
export const MAX_IDENTITY_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IDENTITY_IMAGE_CHARS = Math.ceil(MAX_IDENTITY_IMAGE_BYTES / 3) * 4;
// The image types Gemini takes. The profile photo is stored as uploaded, so iPhone
// photos can be HEIC.
const IDENTITY_IMAGE_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
]);

/** The handler reads only entry.title, entry.summary and entry.mood. */
function validateMemoryScapeInput(entry: unknown, identityImage: unknown) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new HttpsError('invalid-argument', 'An entry is required.');
    }
    if (identityImage === undefined || identityImage === null) return;
    const image = identityImage as { data?: unknown; mimeType?: unknown };
    if (typeof image !== 'object' || typeof image.data !== 'string' || image.data.length === 0) {
        throw new HttpsError('invalid-argument', 'The reference photo is not valid.');
    }
    if (image.data.length > MAX_IDENTITY_IMAGE_CHARS) {
        throw new HttpsError('invalid-argument', 'The reference photo is too large.');
    }
    if (
        image.mimeType !== undefined &&
        (typeof image.mimeType !== 'string' ||
            !IDENTITY_IMAGE_TYPES.has(image.mimeType.trim().toLowerCase()))
    ) {
        throw new HttpsError(
            'invalid-argument',
            'The reference photo must be a JPEG, PNG, WebP or HEIC image.'
        );
    }
}

function isFlagOn(value: unknown): boolean {
    return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}

/**
 * Generate a MemoryScape image for a journal entry.
 */
export async function handleGenerateMemoryScape(data: GenerateMemoryScapeRequest) {
    // Image generation is paid, so the flag is enforced here, not only in the UI. It fails
    // closed: only boolean true or the string 'true' turns it on.
    const flag = await getRemoteConfigValue('feature_memory_scape_enabled', false);
    if (!isFlagOn(flag)) {
        throw new HttpsError('failed-precondition', 'Image generation is turned off.');
    }

    const { entry, identityImage: rawIdentityImage, styleOptions } = data;
    validateMemoryScapeInput(entry, rawIdentityImage);
    // A null reference photo means none was given
    const identityImage = rawIdentityImage ?? undefined;

    // The style is the only choice the app offers. Everything else is fixed: balanced
    // intensity (subdued palette), balanced abstraction (grounded in recognizable reality)
    // and a figure integrated into the scene. Old clients may still send slider values and
    // a refinement; they are ignored.
    const medium =
        styleOptions?.medium && MEDIUMS.includes(styleOptions.medium)
            ? styleOptions.medium
            : DEFAULT_MEDIUM;

    // Get model config values
    const [creativeModel, imageEditModel, imageGenModel, thinkingLevel] = await Promise.all([
        getRemoteConfigValue('ai_model_creative', DEFAULT_CONFIG.ai_model_creative),
        getRemoteConfigValue('ai_model_image_edit', DEFAULT_CONFIG.ai_model_image_edit),
        getRemoteConfigValue('ai_model_image_generation', DEFAULT_CONFIG.ai_model_image_generation),
        getThinkingLevel('creative'),
    ]);

    logger.info('[MemoryScape] Generating', {
        medium,
        hasIdentityImage: !!identityImage,
        creativeModel,
    });

    const intensityGuidance = '* Intensity: Keep the palette subdued and harmonious.';
    const abstractionGuidance =
        '* Abstraction: Ground the metaphor in recognizable but artfully framed reality.';
    const figureGuidance = "Position them to naturally embody the scene's emotional core.";

    const systemPrompt = `You are an expert visual artist translating personal memories into imagery. Your goal is to move past literal interpretations and find the VISUAL METAPHOR of the entry—the image that captures the feeling, not just the facts.

ENTRY DETAILS:
* Title: ${entry.title}
* Summary: ${entry.summary}
* Mood: ${entry.mood}

VISUAL CONTROLS:
* Medium: ${medium}
${intensityGuidance}
${abstractionGuidance}

INSTRUCTIONS:
* Output ONLY the raw image prompt—no preamble, no explanations.
* TEXTURE & MEDIUM: Specify the visual quality (e.g., "grainy 35mm film," "soft pastel on paper," "oil on canvas with visible brushstrokes," "crisp medium format digital").
* LIGHTING: Describe the source, quality, and color temperature (e.g., "warm light filtering through linen curtains," "the cool blue hour just after sunset," "harsh overhead fluorescents casting long shadows").
* COMPOSITION: Use precise framing with strong depth cues (e.g., "foreground elements framing the subject," "shallow depth of field to separate subject from background," "leading lines drawing the eye inward").
* COLOR GRADE: For a ${entry.mood} mood, choose a palette that evokes the feeling through unexpected or nuanced color relationships—avoid obvious associations.
${
    identityImage
        ? `* SUBJECT: The person from the reference image is the central figure. ${figureGuidance} Their facial expression, body language, and interaction with the environment should all reinforce the ${entry.mood} mood. Consider: Are they looking toward something? Moving? Still? Let their presence tell the story.`
        : `* SUBJECT: Create visual interest through ONE of these approaches:
  - A solitary human figure (back turned, silhouetted, or face obscured by shadow/hair/hands)
  - An environment so rich with detail that the human absence itself becomes meaningful
  - Objects or natural elements arranged to suggest human presence without showing a person
Choose whichever best serves the emotional metaphor. If including a figure, use posture and positioning—not facial features—to convey emotion.`
}
* AVOID: Literal interpretations, text overlays, obvious symbolism (no literal "storm clouds of anxiety"), stock photo aesthetics.`;

    const generationConfig: any = {};
    if (thinkingLevel && supportsThinkingLevel(creativeModel)) {
        generationConfig.thinkingConfig = { thinkingLevel };
    }

    const genAI = aiService.getInitializedGenAIClient();

    const promptResponse = await genAI.models.generateContent({
        model: creativeModel,
        contents: systemPrompt,
        config: generationConfig,
    });

    let imagePrompt = promptResponse.text;
    if (!imagePrompt) throw new Error('Failed to generate image prompt');

    // Clean up any thinking tags
    imagePrompt = imagePrompt.replace(/<thinking>[\s\S]*?<\/thinking>/g, '').trim();
    logger.info('[MemoryScape] Generated prompt', {
        promptLength: imagePrompt.length,
    });

    if (identityImage) {
        const refResponse = await genAI.models.generateContent({
            model: imageEditModel,
            contents: {
                role: 'user',
                parts: [
                    {
                        inlineData: {
                            mimeType: identityImage.mimeType?.trim().toLowerCase() || 'image/jpeg',
                            data: identityImage.data,
                        },
                    },
                    {
                        text: `Generate an image of the person in the reference image. Scene: ${imagePrompt}. Style: ${medium}.`,
                    },
                ],
            },
        });

        if (refResponse.candidates?.[0]?.content?.parts) {
            for (const part of refResponse.candidates[0].content.parts) {
                if (part.inlineData) {
                    return {
                        success: true,
                        data: {
                            mimeType: part.inlineData.mimeType,
                            data: part.inlineData.data,
                        },
                    };
                }
            }
        }
        // No image came back (for example a safety refusal). Do not fall back to Imagen:
        // that would cost a second model and make a picture without the person's face.
        logger.warn('[MemoryScape] The image edit model returned no image');
        throw new HttpsError(
            'failed-precondition',
            "We couldn't make this image with your photo. Please try again."
        );
    }

    const imageResult = await aiService.generateImage({
        model: imageGenModel,
        prompt: imagePrompt,
        config: {
            numberOfImages: 1,
            aspectRatio: '4:3',
            outputMimeType: 'image/jpeg',
        },
    });

    const base64Data = imageResult.data;
    if (!base64Data) throw new Error('No image generated');

    return {
        success: true,
        data: {
            mimeType: 'image/jpeg',
            data: base64Data,
        },
    };
}

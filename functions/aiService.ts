/**
 * AI Service Abstraction Layer
 *
 * This module provides a unified interface for AI operations, abstracting
 * the underlying SDK (Google GenAI with Vertex AI mode) from business logic.
 *
 * Benefits:
 * - Zero Data Retention via Vertex AI
 * - Consistent API across text, image, and multimodal operations
 * - GCS URI conversion for efficient file handling
 */

import type { GenerateContentConfig, GenerateContentParameters } from '@google/genai';
import { GoogleGenAI, Part } from '@google/genai';
import { logger } from 'firebase-functions';
import { logIfEmptyReply } from './src/chatSafety';
import { instrumentClient } from './src/usageCost';

// Lazy-initialized client
let genAI: GoogleGenAI | null = null;

interface GenAIConfig {
    apiKey?: string;
    projectId?: string;
    location?: string;
}

/**
 * Whether the functions should call Gemini through Vertex AI.
 *
 * Vertex is the default: only an explicit VERTEX_AI_ENABLED=false selects the
 * Gemini Developer API. The setting lives in functions/.env, which is gitignored,
 * so a deploy from a checkout without it must still land on the Zero Data
 * Retention path rather than silently fall back to an API key.
 */
export function isVertexMode(): boolean {
    return process.env.VERTEX_AI_ENABLED !== 'false';
}

function vertexProjectId(): string | undefined {
    return (
        process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT
    );
}

/**
 * Get or initialize the Google GenAI client.
 * Prefer getConfiguredGenAIClient(); with no arguments this returns the cached
 * client, or builds a Vertex client from the environment.
 */
export function getGenAIClient(config: GenAIConfig = {}): GoogleGenAI {
    if (!genAI) {
        if (config.projectId && isVertexMode()) {
            // Vertex AI Mode
            genAI = new GoogleGenAI({
                vertexai: true,
                project: config.projectId,
                location: config.location || 'us-central1',
            });
            logger.info('[AIService] Initialized with Vertex AI mode', {
                project: config.projectId,
            });
        } else if (config.apiKey && !isVertexMode()) {
            // API Key Mode (only when Vertex is explicitly disabled)
            genAI = new GoogleGenAI({ apiKey: config.apiKey });
            logger.info('[AIService] Initialized with API Key mode');
        } else {
            // Try fallback to process.env
            const projectId = vertexProjectId();
            if (projectId && isVertexMode()) {
                genAI = new GoogleGenAI({
                    vertexai: true,
                    project: projectId,
                    location: 'us-central1',
                });
                logger.info('[AIService] Initialized with Vertex AI mode (env)', { projectId });
            } else {
                throw new Error(
                    'AI Service not configured: Missing apiKey or valid Vertex AI config'
                );
            }
        }
    }
    // Record each response's token usage (src/usageCost.ts); a no-op after the first call.
    return instrumentClient(genAI);
}

/**
 * The client built by getConfiguredGenAIClient(), for handlers that run after
 * processAIRequest has configured it. Throws if none has been built yet, instead
 * of building a differently configured one.
 */
export function getInitializedGenAIClient(): GoogleGenAI {
    if (!genAI) {
        throw new Error('AI not initialized');
    }
    return genAI;
}

/**
 * The one way every function should get its GenAI client.
 *
 * Under Vertex AI this authenticates as the function's service account and
 * `apiKey` is ignored — which is what keeps user content on the Zero Data
 * Retention path. It throws rather than fall back to the Developer API if Vertex
 * is on but no project is known. See docs/incident-closure/zdr-data-path-audit.md.
 */
export function getConfiguredGenAIClient(apiKey?: string): GoogleGenAI {
    if (isVertexMode()) {
        const projectId = vertexProjectId();
        if (!projectId) {
            throw new Error(
                'Vertex AI is enabled but no project ID is set (GCLOUD_PROJECT). ' +
                    'Refusing to fall back to the Gemini Developer API.'
            );
        }
        return getGenAIClient({ projectId, location: 'global' });
    }
    if (!apiKey) {
        throw new Error('GEMINI_API_KEY secret is missing or empty (VERTEX_AI_ENABLED=false).');
    }
    return getGenAIClient({ apiKey });
}

/**
 * Convert a Firebase Storage URL to a GCS URI for zero-copy processing.
 */
export function convertToGcsUri(url: string): string | null {
    if (!url || typeof url !== 'string') return null;

    // Already a GCS URI
    if (url.startsWith('gs://')) return url;

    try {
        // Parse Firebase Storage URL format:
        // https://firebasestorage.googleapis.com/v0/b/{bucket}/o/{encodedPath}?alt=media&token=...
        const match = url.match(/firebasestorage\.googleapis\.com\/v0\/b\/([^/]+)\/o\/([^?]+)/);
        if (match) {
            const bucket = match[1];
            const encodedPath = match[2];
            const path = decodeURIComponent(encodedPath);
            return `gs://${bucket}/${path}`;
        }
    } catch (error: any) {
        logger.warn('[AIService] Failed to convert URL to GCS URI:', error.message);
    }

    return null;
}

interface GenerateContentOptions {
    model: string;
    contents: string | Part[];
    config?: GenerateContentConfig;
    systemInstruction?: string;
}

/**
 * Generate text content using the specified model.
 */
export async function generateContent({
    model,
    contents,
    config = {},
    systemInstruction,
}: GenerateContentOptions): Promise<string> {
    const client = getGenAIClient();

    const request: GenerateContentParameters = {
        model,
        contents,
        config: {
            ...config,
            systemInstruction: systemInstruction
                ? { parts: [{ text: systemInstruction }] }
                : undefined,
        },
    };

    const response = await client.models.generateContent(request);
    return response.text || '';
}

/**
 * generateContent, also returning why the model stopped ('STOP', 'MAX_TOKENS', ...),
 * so a caller can tell a complete answer from one cut off at the output limit.
 */
export async function generateContentWithFinishReason({
    model,
    contents,
    config = {},
    systemInstruction,
}: GenerateContentOptions): Promise<{ text: string; finishReason: string | undefined }> {
    const client = getGenAIClient();
    const response = await client.models.generateContent({
        model,
        contents,
        config: {
            ...config,
            systemInstruction: systemInstruction
                ? { parts: [{ text: systemInstruction }] }
                : undefined,
        },
    });
    return {
        text: response.text || '',
        finishReason: response.candidates?.[0]?.finishReason as string | undefined,
    };
}

interface GenerateMultimodalOptions {
    model: string;
    parts: any[]; // Using any[] to simplify Part handling for now, can be strict Part[] later
    config?: GenerateContentConfig;
    systemInstruction?: string;
}

/**
 * Generate content with multimodal input (text + audio/image).
 * Automatically converts Firebase Storage URLs to GCS URIs for efficiency.
 */
export async function generateMultimodalContent({
    model,
    parts,
    config = {},
    systemInstruction,
}: GenerateMultimodalOptions): Promise<string> {
    const client = getGenAIClient();

    // Process parts to convert URLs to GCS URIs where possible
    const processedParts = parts.map((part) => {
        // If it's a fileData part with a URL, try to convert to GCS URI
        if (part.fileData?.fileUri) {
            const gcsUri = convertToGcsUri(part.fileData.fileUri);
            if (gcsUri) {
                return {
                    fileData: {
                        ...part.fileData,
                        fileUri: gcsUri,
                    },
                };
            }
        }
        return part;
    });

    const response = await client.models.generateContent({
        model,
        contents: {
            role: 'user',
            parts: processedParts,
        },
        config: {
            ...config,
            systemInstruction: systemInstruction
                ? { parts: [{ text: systemInstruction }] }
                : undefined,
        },
    });

    return response.text || '';
}

interface GenerateImageOptions {
    model: string;
    prompt: string;
    aspectRatio?: string;
}

/**
 * Generate an image from a text prompt with a Gemini image model (generateContent with
 * image output). Imagen models use a different call (generateImages) and don't work here.
 */
export async function generateImage({
    model,
    prompt,
    aspectRatio = '4:3',
}: GenerateImageOptions): Promise<{ mimeType: string; data: string }> {
    const client = getGenAIClient();

    const response = await client.models.generateContent({
        model,
        contents: prompt,
        config: {
            responseModalities: ['IMAGE'],
            imageConfig: {
                aspectRatio,
                // The SDK rejects this field outside Vertex mode
                ...(isVertexMode() ? { outputMimeType: 'image/jpeg' } : {}),
            },
        },
    });

    const candidate = response.candidates?.[0];
    const image = candidate?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
    if (!image?.data) {
        logger.warn('[AIService] The image model returned no image', {
            model,
            finishReason: candidate?.finishReason,
            blockReason: response.promptFeedback?.blockReason,
        });
        throw new Error('No image generated');
    }

    return { mimeType: image.mimeType || 'image/jpeg', data: image.data };
}

interface EditImageOptions {
    model: string;
    image: { mimeType?: string; data: string };
    instruction: string;
}

/**
 * Edit an image using the specified model.
 */
export async function editImage({
    model,
    image,
    instruction,
}: EditImageOptions): Promise<{ mimeType: string; data: string }> {
    const client = getGenAIClient();

    const response = await client.models.generateContent({
        model,
        contents: {
            role: 'user',
            parts: [
                {
                    inlineData: {
                        mimeType: image.mimeType || 'image/jpeg',
                        data: image.data,
                    },
                },
                { text: instruction },
            ],
        },
    });

    // Extract image from response
    if (response.candidates?.[0]?.content?.parts) {
        for (const part of response.candidates[0].content.parts) {
            if (part.inlineData) {
                return {
                    mimeType: part.inlineData.mimeType || 'image/jpeg',
                    data: part.inlineData.data || '',
                };
            }
        }
    }

    throw new Error('No image generated from edit');
}

interface ChatOptions {
    model: string;
    history: any[]; // Content[]
    systemInstruction?: string;
    config?: any;
    /** Only for the log line when the reply is empty. */
    uid?: string;
}

/**
 * Run a multi-turn conversation. Returns '' when the reply was blocked or empty (the
 * reason is logged); the caller decides what to show instead.
 */
export async function chat({
    model,
    history,
    systemInstruction,
    config = {},
    uid,
}: ChatOptions): Promise<string> {
    const client = getGenAIClient();

    const response = await client.models.generateContent({
        model,
        contents: history,
        config: {
            ...config,
            systemInstruction: systemInstruction
                ? { parts: [{ text: systemInstruction }] }
                : undefined,
        },
    });

    logIfEmptyReply(response, 'mentor', uid);
    return response.text || '';
}

interface EmbedTextOptions {
    model: string;
    text: string;
    /** 'RETRIEVAL_DOCUMENT' for stored entries, 'RETRIEVAL_QUERY' for what is searched. */
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';
    outputDimensionality: number;
}

/**
 * Embed one text (a list of numbers that captures its meaning), for search by meaning.
 * One text per call: some Vertex embedding models accept only one input per request.
 */
export async function embedText({
    model,
    text,
    taskType,
    outputDimensionality,
}: EmbedTextOptions): Promise<number[]> {
    const client = getGenAIClient();

    const response = await client.models.embedContent({
        model,
        contents: text,
        config: { taskType, outputDimensionality },
    });

    const values = response.embeddings?.[0]?.values;
    if (!values || values.length === 0) {
        throw new Error('No embedding returned');
    }
    return values;
}

interface TranscribeAudioOptions {
    model: string;
    audioData: Buffer | string;
    mimeType?: string;
}

/**
 * Transcribe audio data to text.
 * Useful for pipeline architectures where STT is separate from the LLM.
 */
export async function transcribeAudio({
    model,
    audioData,
    mimeType = 'audio/webm',
}: TranscribeAudioOptions): Promise<string> {
    const client = getGenAIClient();

    const response = await client.models.generateContent({
        model: model,
        contents: {
            role: 'user',
            parts: [
                {
                    inlineData: {
                        mimeType: mimeType,
                        data:
                            typeof audioData === 'string'
                                ? audioData
                                : audioData.toString('base64'),
                    },
                },
                {
                    text: 'Transcribe this audio exactly as spoken. Do not summarize. Ignore background noise. Return ONLY the transcription.',
                },
            ],
        },
    });

    return response.text || '';
}

// TODO: Refactor generateCoreProfile to use DSPy/Ax later
interface CoreProfileOptions {
    model: string;
    entries: any[];
    config?: any;
}

/**
 * Generate a Core Profile from journal entries.
 * This unified analysis powers Mentor, Biographer, and Legacy features.
 */
export async function generateCoreProfile({
    model,
    entries,
    config = {},
}: CoreProfileOptions): Promise<any> {
    const client = getGenAIClient();

    // Build context from entries
    const entriesContext = entries
        .slice(0, 50)
        .map(
            (e, i) =>
                `Entry ${i + 1} [${new Date(e.createdAt).toLocaleDateString()}]: ${e.title}\nSummary: ${e.summary || 'N/A'}\nMood: ${e.mood}\nTags: ${(e.tags || []).join(', ')}\nContent: ${e.transcription?.substring(0, 500) || 'N/A'}`
        )
        .join('\n\n---\n\n');

    const prompt = `Analyze these journal entries and create a unified profile. Write ALL generated text fields directly to the journal owner using "You" (second person). NEVER use "The author", "He", "She", or third-person references of any kind.

ENTRIES:
${entriesContext}

Return a JSON object with this EXACT structure (no markdown, no code blocks):
{
  "lifeThemes": [
    {"topic": "Theme Name", "context": "1-2 sentence description of this theme in their life"}
  ],
  "coreValues": ["value1", "value2", "value3"],
  "keyPeople": ["person1", "person2"],
  "writingStyle": "A 1-2 sentence description of their writing/speaking style",
  "emotionalBaseline": "A 1-2 sentence description of their general emotional tone",
  "pillars": [
    {"id": "origins", "label": "Origins", "status": "empty|partial|strong"},
    {"id": "identity", "label": "Identity", "status": "empty|partial|strong"},
    {"id": "relationships", "label": "Relationships", "status": "empty|partial|strong"},
    {"id": "vocation", "label": "Vocation", "status": "empty|partial|strong"},
    {"id": "wisdom", "label": "Wisdom", "status": "empty|partial|strong"}
  ],
  "suggestedPrompts": [
    {"id": "p1", "text": "A thoughtful question", "category": "biography", "pillarId": "origins", "gapIdentified": "Short gap label"}
  ],
  "connections": [
    {"entryA": "Jan 12, 2024", "entryB": "Feb 3, 2024", "insight": "A specific, concrete insight linking these events."}
  ],
  "values": [
    {"value": "Family", "strength": 85, "evidence": "A specific quote or detail supporting this value."}
  ],
  "sentimentTrend": "Description of emotional trajectory over time"
}

Rules:
- lifeThemes: 3-5 major recurring themes, each with a topic name AND context description
- coreValues: 3-5 values evident from their entries (simple strings)
- keyPeople: Important people mentioned (max 5)
- pillars.status: "strong" if well-documented, "partial" if mentioned but shallow, "empty" if missing. Do NOT include description field - descriptions are static.
- suggestedPrompts: EXACTLY 3 prompts targeting the weakest pillars. gapIdentified should be a SHORT label (2-4 words max) like "Childhood Memories" or "Career Path"
- connections: 2-3 unexpected connections between entries. Use actual dates for entryA/entryB. Make the insight highly specific to the context.
- values: Up to 10 core life values with strength score (0-100) based on frequency/depth in entries, and concrete 'evidence' from their journal.`;

    const response = await client.models.generateContent({
        model,
        contents: { role: 'user', parts: [{ text: prompt }] },
        config: {
            ...config,
            responseMimeType: 'application/json',
        },
    });

    const text = response.text || '{}';

    // Parse JSON, handling potential markdown wrapping
    let jsonStr = text;
    const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) {
        jsonStr = jsonMatch[1].trim();
    }

    // A profile that does not parse (or is not an object) must not be saved as a fresh
    // rebuild, so throw. Log the size only: the raw output quotes journal entries.
    let profile: any;
    try {
        profile = JSON.parse(jsonStr);
    } catch {
        logger.error('Failed to parse CoreProfile JSON', { length: text?.length ?? 0 });
        throw new Error('Core profile generation returned invalid JSON');
    }
    if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) {
        logger.error('CoreProfile JSON is not an object', { length: text?.length ?? 0 });
        throw new Error('Core profile generation returned an unexpected shape');
    }

    // Add metadata
    profile.entryCount = entries.length;
    profile.lastAnalyzedAt = Date.now();
    profile.version = 1;

    return profile;
}

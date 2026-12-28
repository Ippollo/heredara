import {
    AiResponse,
    JournalEntry,
    LifeThemes,
    BiographerResponse,
    MemoryScapeOptions,
    CoreProfile,
    CloudFunctionResult,
    Base64Data,
    MemoryScapeMedium,
    WritingVoiceProfile,
    TranscriptAnalysis,
} from '../types';
import { getProfilePhoto } from './dbService';
import { blobToBase64 } from './audioUtils';
import { processAIRequest } from './firebaseConfig';
import { HttpsCallableResult } from 'firebase/functions';
import { isNoResponseError, isUsageLimitError } from './usageLimitMessage';
import { reportFailure } from './failureReport';

// Every action that runs a model waits as long as the function may run (540 s). Giving up sooner leaves the server call
// running and counted against the daily cap, and Try again would pay for a second one.
const AI_CALL_TIMEOUT_MS = 540000;

// Helper to call Cloud Function and handle errors.
export const callCloudFunction = async <T>(
    action: string,
    data: Record<string, unknown>,
    timeoutMs: number = 15000
): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    // Names the failures that carry no error code of their own, for the report.
    let failureCode: string | undefined;
    try {
        // Create a timeout promise
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                failureCode = 'client-timeout';
                reject(
                    new Error(
                        'This is taking too long. Check your connection and try again in a moment.'
                    )
                );
            }, timeoutMs);
        });

        // Race between the actual request and the timeout
        const response = (await Promise.race([
            processAIRequest({ action, ...data }),
            timeout,
        ])) as HttpsCallableResult<CloudFunctionResult<T>>;

        const result = response.data;
        if (!result.success) {
            failureCode = 'unsuccessful-result';
            throw new Error(result.error || 'Cloud Function returned error');
        }
        return result.data;
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        console.error(`Cloud Function Error (${action}):`, message);
        if (isNoResponseError(error)) failureCode = 'no-response';
        // The one report of an AI failure: callers must not report it again.
        reportFailure('AI call', action, error, {
            code: failureCode,
            durationSeconds: Math.round((Date.now() - startedAt) / 1000),
        });
        throw error;
    } finally {
        clearTimeout(timer);
    }
};

/**
 * Send a mentor chat turn. Runs server-side so the API key never reaches the
 * browser; returns the complete reply (not streamed). The server builds the Mentor's
 * prompt from the signed-in user's own data and may add older related entries; the time
 * zone is only for writing their dates.
 */
export const mentorChat = async (
    history: Array<{ role: string; text: string }>,
    message: string
): Promise<string> => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return await callCloudFunction<string>(
        'mentorChat',
        { history, message, timeZone },
        AI_CALL_TIMEOUT_MS
    );
};

/**
 * Analyze a text entry in one step. Recordings use transcribeEntry and then
 * analyzeTranscript, so no audio is ever sent in a request.
 */
export const analyzeEntry = async (text: string, promptContext?: string): Promise<AiResponse> => {
    try {
        return await callCloudFunction<AiResponse>(
            'analyzeEntry',
            { input: text, isAudio: false, promptContext: promptContext || '' },
            AI_CALL_TIMEOUT_MS
        );
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unknown error';

        // Throw so callers never mistake a failure for a real analysis result.
        throw new Error(`Entry analysis failed: ${message}`, { cause: error });
    }
};

/**
 * Step 1 for a recording: the server transcribes the audio this entry already has in
 * Storage (the first save uploaded it) and returns plain text. Only the entry id is
 * sent; the server builds the path from the signed-in user. Errors keep their code
 * ('functions/not-found' when no recording is stored).
 */
export const transcribeEntry = async (entryId: string): Promise<string> => {
    const result = await callCloudFunction<{ transcription: string }>(
        'transcribeEntry',
        { entryId },
        540000 // the function's own limit: long recordings take a while
    );
    return result.transcription;
};

/** Step 2 for a recording: title, summary, mood, tags and insights from its transcript. */
export const analyzeTranscript = async (
    transcription: string,
    promptContext?: string
): Promise<TranscriptAnalysis> => {
    try {
        return await callCloudFunction<TranscriptAnalysis>(
            'analyzeTranscript',
            { transcription, promptContext: promptContext || '' },
            AI_CALL_TIMEOUT_MS
        );
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        throw new Error(`Entry analysis failed: ${message}`, { cause: error });
    }
};

/**
 * Asks the AI for new prompts and life pillars. Throws when the call fails, so the
 * caller never mistakes a failure for a new set of prompts.
 */
export const getBiographerAnalysis = async (
    entries: JournalEntry[]
): Promise<BiographerResponse> => {
    return callCloudFunction<BiographerResponse>(
        'biographerAnalysis',
        { entries: entries as unknown as Record<string, unknown>[] },
        AI_CALL_TIMEOUT_MS
    );
};

export const generateMemoryScape = async (
    entry: JournalEntry,
    medium: MemoryScapeMedium = '35mm film'
): Promise<Blob> => {
    // The one profile photo, when there is one
    const photo = await getProfilePhoto();
    let identityImage = undefined;

    if (photo) {
        identityImage = {
            mimeType: photo.blob.type || 'image/jpeg',
            data: await blobToBase64(photo.blob),
        };
    }

    // The style is the only choice. The server uses fixed defaults for everything else.
    const styleOptions: MemoryScapeOptions = { medium };

    const result = await callCloudFunction<Base64Data>(
        'generateMemoryScape',
        {
            // The server reads only these three fields for the prompt
            entry: { title: entry.title, summary: entry.summary, mood: entry.mood },
            identityImage: identityImage as unknown as Record<string, unknown>,
            styleOptions: styleOptions as unknown as Record<string, unknown>,
        },
        AI_CALL_TIMEOUT_MS
    );

    const byteCharacters = atob(result.data);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    const blob = new Blob([byteArray], { type: result.mimeType });

    return blob;
};

export const extractLifeThemes = async (entries: JournalEntry[]): Promise<LifeThemes> => {
    // Send only essential data to minimize token usage
    const entrySummaries = entries.map((e) => ({
        tags: e.tags,
        summary: e.summary,
        mood: e.mood,
        createdAt: e.createdAt,
    }));

    const result = await callCloudFunction<Partial<LifeThemes>>(
        'extractLifeThemes',
        { entries: entrySummaries as unknown as Record<string, unknown>[] },
        AI_CALL_TIMEOUT_MS
    );
    return {
        themes: result.themes || [],
        connections: result.connections || [],
        values: result.values || [],
        sentimentTrend: result.sentimentTrend || null,
        lastUpdated: Date.now(),
        entryCount: entries.length,
    };
};

/** Search by meaning. Throws when the call fails, so the caller can say so. */
export const semanticSearch = async (
    query: string,
    entries: { id: string; title: string; summary: string; mood: string }[]
): Promise<string[]> => {
    const result = await callCloudFunction<{ matchingIds: string[] }>(
        'semanticSearch',
        {
            query,
            entries: entries as unknown as Record<string, unknown>[],
        },
        AI_CALL_TIMEOUT_MS
    );
    return result.matchingIds || [];
};

/**
 * Refresh the Core Profile for the current user.
 * This is the client-triggered version that sends the loaded entries.
 */
export const refreshCoreProfile = async (entries: JournalEntry[]): Promise<CoreProfile | null> => {
    if (entries.length < 3) {
        if (import.meta.env.DEV) console.log('[CoreProfile] Not enough entries for analysis');
        return null;
    }

    try {
        // Send condensed entry data to minimize payload size
        const entrySummaries = entries.slice(0, 50).map((e) => ({
            title: e.title,
            summary: e.summary,
            transcription: e.transcription?.substring(0, 500), // First 500 chars
            mood: e.mood,
            tags: e.tags,
            createdAt: e.createdAt,
        }));

        const result = await callCloudFunction<CoreProfile>(
            'refreshCoreProfile',
            {
                entries: entrySummaries as unknown as Record<string, unknown>[],
            },
            AI_CALL_TIMEOUT_MS
        );

        return result;
    } catch (error) {
        // A usage limit is not a failed refresh: the caller shows its message.
        if (isUsageLimitError(error)) throw error;
        console.error('Core profile refresh failed:', error);
        return null;
    }
};

/**
 * Analyze entry samples to propose a WritingVoiceProfile.
 * Used by the Voice Profile Wizard during onboarding.
 */
export const analyzeWritingStyle = async (
    entries: JournalEntry[]
): Promise<{
    formality: WritingVoiceProfile['formality'];
    tone: WritingVoiceProfile['tone'];
    vocabulary: WritingVoiceProfile['vocabulary'];
    examplePhrases: string[];
    rationale: {
        formality: string;
        tone: string;
        vocabulary: string;
    };
} | null> => {
    if (entries.length < 3) {
        if (import.meta.env.DEV) console.log('[WritingStyle] Not enough entries for analysis');
        return null;
    }

    try {
        const entrySamples = entries.slice(0, 5).map((e) => ({
            transcription: e.transcription?.substring(0, 800) || '',
            title: e.title,
            mood: e.mood,
        }));

        const result = await callCloudFunction<{
            formality: WritingVoiceProfile['formality'];
            tone: WritingVoiceProfile['tone'];
            vocabulary: WritingVoiceProfile['vocabulary'];
            examplePhrases: string[];
            rationale: {
                formality: string;
                tone: string;
                vocabulary: string;
            };
        }>(
            'analyzeWritingStyle',
            {
                entries: entrySamples as unknown as Record<string, unknown>[],
            },
            AI_CALL_TIMEOUT_MS
        );

        return result;
    } catch (error) {
        if (isUsageLimitError(error)) throw error;
        console.error('Writing style analysis failed:', error);
        return null;
    }
};

/** One group's count for today (or this month) and its cap. */
export interface UsageCount {
    used: number;
    cap: number;
}

/** What the `getUsage` action returns (calls no model and is not counted). */
export interface UsageSummary {
    day: string;
    resetsAt: string;
    groups: Record<string, UsageCount>;
    month: { resetsAt: string; groups: Record<string, UsageCount> };
}

/** The signed-in user's AI usage today and this month, for Settings. */
export const getUsage = async (): Promise<UsageSummary> =>
    callCloudFunction<UsageSummary>('getUsage', {}, 15000);

/** What the `getAiAccess` action returns (calls no model and is not counted). */
export interface AiAccess {
    allowed: boolean;
    enforced: boolean;
}

/** Whether the signed-in user is on the AI allowlist, and whether it is enforced. */
export const getAiAccess = async (): Promise<AiAccess> =>
    callCloudFunction<AiAccess>('getAiAccess', {}, 15000);

/**
 * Entry Handlers
 *
 * Single-entry AI work. A recording is handled in two steps, so a long one cannot fail
 * as a whole and its transcript can be shown before the rest is ready:
 * - transcribeEntry: the stored recording -> plain text (no JSON, so nothing to cut off)
 * - analyzeTranscript: transcript text -> title, summary, mood, tags, insights
 * analyzeEntry is the one-step path: text entries use it, and it still accepts inline
 * audio from app versions released before the split.
 */

import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import * as logger from 'firebase-functions/logger';
import { CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { GenerateContentConfig, Part, Type } from '@google/genai';
import * as aiService from '../aiService';
import { getRemoteConfigValue, getThinkingLevel, DEFAULT_CONFIG } from '../src/config';
import { supportsThinkingLevel, thinkingBudgetFor } from '../src/modelCapabilities';
import type {
    AnalyzeEntryRequest,
    AnalyzeTranscriptRequest,
    TranscribeEntryRequest,
} from '../types';
import { getTitleSystemInstruction } from '../src/prompts';
import { MOODS } from '../src/moods';
import { parseJsonResponse, normalizeAnalysis, readTranscription } from './analysisJson';

/** Entry ids are uuids made by the client. Anything else is refused before it reaches a path. */
export const ENTRY_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Output limit for a transcript. Speech runs at roughly 200 tokens a minute, so this
 * covers several hours; a 30 minute recording needs about 6,000.
 */
export const TRANSCRIPT_MAX_OUTPUT_TOKENS = 65536;

/**
 * Largest recording sent inline (downloaded here, then base64 in the model request):
 * only when Vertex cannot read the gs:// URI, or outside Vertex mode. At the recorder's
 * 64 kbit/s this is about 30 minutes.
 */
export const INLINE_AUDIO_MAX_BYTES = 15 * 1024 * 1024;

/**
 * Most transcript characters given to the analysis step (about 100,000 tokens, several
 * hours of speech, far inside the model's input window). A longer transcript is analyzed
 * from its start; the full transcript is still what the entry keeps.
 */
export const MAX_ANALYSIS_TRANSCRIPT_CHARS = 400_000;

/**
 * The Storage path of an entry's recording, built here from the signed-in uid and a
 * checked entry id. The client never supplies a path or URL: reading a client-chosen
 * location would let any signed-in caller have this function read other users' files
 * or request arbitrary hosts.
 */
export function entryAudioPath(uid: string, entryId: unknown): string {
    if (typeof entryId !== 'string' || !ENTRY_ID_PATTERN.test(entryId)) {
        throw new HttpsError('invalid-argument', 'A valid entry id is required.');
    }
    return `users/${uid}/audio/${entryId}`;
}

/** Refuses any field this action does not take (a path, a URL, someone else's uid, ...). */
function rejectUnknownFields(data: unknown, allowed: readonly string[]) {
    if (!data || typeof data !== 'object') return;
    const extra = Object.keys(data).filter((key) => !allowed.includes(key));
    if (extra.length > 0) {
        throw new HttpsError('invalid-argument', `Unexpected fields: ${extra.join(', ')}`);
    }
}

function requireUid(request: CallableRequest): string {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'You must be signed in to use this feature.');
    return uid;
}

/** The media type stored with the recording, without codec parameters. */
export function normalizeAudioMimeType(contentType: unknown): string {
    if (typeof contentType !== 'string') return 'audio/webm';
    const base = contentType.split(';')[0].trim().toLowerCase();
    return /^(audio|video)\/[a-z0-9.+-]+$/.test(base) ? base : 'audio/webm';
}

/** Response schema for the analysis; `mood` can only be one of the fixed list. */
export function buildAnalysisResponseSchema({ includeTranscription = true } = {}) {
    const fields = ['title', 'summary', 'mood', 'tags', 'insights'];
    return {
        type: Type.OBJECT,
        properties: {
            ...(includeTranscription ? { transcription: { type: Type.STRING } } : {}),
            title: { type: Type.STRING },
            summary: { type: Type.STRING },
            mood: { type: Type.STRING, enum: [...MOODS] },
            tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            insights: {
                type: Type.ARRAY,
                items: {
                    type: Type.OBJECT,
                    properties: {
                        type: {
                            type: Type.STRING,
                            enum: ['philosophy', 'memory', 'advice', 'observation', 'question'],
                        },
                        title: { type: Type.STRING },
                        content: { type: Type.STRING },
                    },
                    required: ['type', 'title', 'content'],
                },
            },
        },
        required: includeTranscription ? ['transcription', ...fields] : fields,
    };
}

// In-memory cache for writing voice profiles (avoids extra Firestore read per entry)
const voiceProfileCache = new Map<string, { data: Record<string, unknown>; expires: number }>();
const VOICE_PROFILE_TTL = 5 * 60 * 1000; // 5 minutes
export const VOICE_PROFILE_CACHE_MAX = 1000; // hard cap on cached users

async function getCachedVoiceProfile(uid: string): Promise<Record<string, unknown> | null> {
    const cached = voiceProfileCache.get(uid);
    if (cached && cached.expires > Date.now()) {
        return cached.data;
    }

    try {
        const userDoc = await getFirestore().collection('users').doc(uid).get();
        const profile = userDoc.data()?.writingVoiceProfile || null;
        // Cache both positive and null results to avoid repeated reads
        // Bounded like the rate-limit maps in legacyPublicApi: evict the oldest-inserted keys
        voiceProfileCache.delete(uid);
        while (voiceProfileCache.size >= VOICE_PROFILE_CACHE_MAX) {
            const oldest = voiceProfileCache.keys().next().value;
            if (oldest === undefined) break;
            voiceProfileCache.delete(oldest);
        }
        voiceProfileCache.set(uid, {
            data: profile as Record<string, unknown>,
            expires: Date.now() + VOICE_PROFILE_TTL,
        });
        return profile;
    } catch (err) {
        logger.warn('[VoiceProfile] Failed to fetch writing voice profile', {
            uid,
            error: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
}

/** Recent titles (to avoid repeats) and the writing-voice lines for the analysis prompt. */
async function loadAnalysisContext(uid: string | undefined) {
    let recentTitles: string[] = [];
    let voiceStyleInstruction = '';
    if (uid) {
        try {
            const entriesSnapshot = await getFirestore()
                .collection('users')
                .doc(uid)
                .collection('entries')
                .orderBy('createdAt', 'desc')
                .limit(5)
                .get();
            recentTitles = entriesSnapshot.docs.map((doc) => doc.data().title).filter(Boolean);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            logger.warn('[AnalyzeEntry] Could not fetch recent titles', { error: message });
        }

        // Writing voice profile (cached in function memory)
        const writingVoiceProfile = await getCachedVoiceProfile(uid);
        if (writingVoiceProfile) {
            const examplePhrases = writingVoiceProfile.examplePhrases as string[] | undefined;
            const avoidPhrases = writingVoiceProfile.avoidPhrases as string[] | undefined;
            const phrases = examplePhrases?.length
                ? `Use phrases like: "${examplePhrases.join('", "')}".`
                : '';
            const avoid = avoidPhrases?.length
                ? `Avoid these words/phrases: "${avoidPhrases.join('", "')}".`
                : '';
            const voiceLines = [
                `WRITING VOICE: Match the user's preferred voice in summaries and insights:`,
                `- Formality: ${writingVoiceProfile.formality}`,
                `- Tone: ${writingVoiceProfile.tone}`,
                `- Vocabulary: ${writingVoiceProfile.vocabulary}`,
                ...(phrases ? [phrases] : []),
                ...(avoid ? [avoid] : []),
            ];
            voiceStyleInstruction = '\n    ' + voiceLines.join('\n    ');
        }
    }
    const recentTitlesText = recentTitles.length > 0 ? recentTitles.join(', ') : 'None yet';
    return { recentTitlesText, voiceStyleInstruction };
}

function promptContextLine(promptContext: unknown): string {
    return typeof promptContext === 'string' && promptContext
        ? `The user was responding to this prompt: "${promptContext}".`
        : '';
}

/** The analysis tasks shared by analyzeEntry and analyzeTranscript. */
function deepAnalysisTasks(recentTitlesText: string): string {
    return `- Title: Create a title following the memoir guidelines above. Recent titles used: [${recentTitlesText}]. Avoid repeating vocabulary.
       - Summary: Write a compassionate 2-3 sentence summary addressed directly to the person who made this journal entry (the original author). Use second person ("You...") to speak TO THEM, reflecting their thoughts and values back to them. Do NOT address any future recipients, beneficiaries, or other people mentioned in the content - always speak directly to the journaler themselves.
       - Mood: Choose the one mood from this list that best fits the primary emotional tone: ${MOODS.join(', ')}. Use exactly one of these words, spelled as shown.
       - Tags: 3-5 relevant thematic tags.
       - Insights: Extract 3-6 distinct insights (philosophy, memory, advice, observation, question). These should be valuable takeaways from the entry.
       - Language: Write the title, summary, tags and insights in the language the entry is written or spoken in. The mood is always one of the English words listed above.`;
}

/** Model id and generation config for the analysis of one entry. */
async function analysisModelConfig() {
    const modelId = await getRemoteConfigValue(
        'ai_model_single_entry',
        DEFAULT_CONFIG.ai_model_single_entry
    );
    const thinkingLevel = await getThinkingLevel('singleEntry');
    // This step passes a token budget, where the other handlers pass a thinkingLevel. The
    // budget is kept so the main recording pipeline's cost and output do not change.
    const thinkingConfig =
        thinkingLevel && supportsThinkingLevel(modelId)
            ? { thinkingBudget: thinkingBudgetFor(thinkingLevel) }
            : undefined;
    return { modelId, thinkingConfig };
}

/**
 * Largest inline audio, as base64 text: the same 15 MB of audio that transcribeEntry
 * will send inline, which is about 30 minutes of recording.
 */
export const MAX_INLINE_AUDIO_BASE64_CHARS = Math.ceil(INLINE_AUDIO_MAX_BYTES / 3) * 4;

/** Refuses input of the wrong shape or size before any model is called. */
function validateAnalyzeEntryInput(input: unknown, isAudio: unknown) {
    if (isAudio) {
        const audio = input as { data?: unknown; mimeType?: unknown } | null;
        if (
            typeof input !== 'object' ||
            !audio ||
            typeof audio.data !== 'string' ||
            audio.data.length === 0 ||
            (audio.mimeType !== undefined && typeof audio.mimeType !== 'string')
        ) {
            throw new HttpsError('invalid-argument', 'The audio input is not valid.');
        }
        if (audio.data.length > MAX_INLINE_AUDIO_BASE64_CHARS) {
            throw new HttpsError('invalid-argument', 'This recording is too large to analyze.');
        }
        return;
    }
    if (typeof input !== 'string') {
        throw new HttpsError('invalid-argument', 'The entry text must be a string.');
    }
    if (input.length > MAX_ANALYSIS_TRANSCRIPT_CHARS) {
        throw new HttpsError('invalid-argument', 'This entry is too long to analyze.');
    }
}

/**
 * Analyze a journal entry in one step (text, or inline audio from older app versions).
 */
export async function handleAnalyzeEntry(data: AnalyzeEntryRequest, request: CallableRequest) {
    const { input, isAudio, promptContext } = data;
    if (!input) throw new HttpsError('invalid-argument', 'Input is required');
    validateAnalyzeEntryInput(input, isAudio);

    const { recentTitlesText, voiceStyleInstruction } = await loadAnalysisContext(
        request.auth?.uid
    );
    const promptText = promptContextLine(promptContext);
    const { modelId, thinkingConfig } = await analysisModelConfig();

    const systemPrompt = `
    ${isAudio ? 'You are a dedicated personal archivist. Listen to this audio journal entry' : 'You are a dedicated personal archivist. Analyze this written journal entry'}. ${promptText}

    ${getTitleSystemInstruction()}

    Task 1: Transcription
       - ${isAudio ? "Transcribe the audio in the language spoken; do not translate it. Write it as clear, natural text. Preserve the speaker's unique voice, cadence, and emotion. Fix stuttering or non-speech fillers (um, ah) unless they add meaning, but do NOT rewrite or summarize the speech. It must be a faithful transcription. Use natural paragraph breaks to separate thoughts, topics, or distinct pauses." : 'Proofread the text for clarity while maintaining the original voice. Ensure natural paragraph breaks are used.'}
       - Return this as 'transcription'.

    Task 2: Deep Analysis
       ${deepAnalysisTasks(recentTitlesText)}
    ${voiceStyleInstruction}

    Return strictly JSON with this structure:
    {
        "transcription": "...",
        "title": "...",
        "summary": "...",
        "mood": "${MOODS.join('|')}",
        "tags": ["...", "..."],
        "insights": [{"type": "philosophy|memory|advice|observation|question", "title": "...", "content": "..."}, ...]
    }`;

    // Build content parts
    const parts: any[] = [];

    if (isAudio) {
        // Inline base64 audio, kept only for app versions from before transcribeEntry.
        // There is deliberately no URL option: a server-side fetch of a client-supplied
        // URL lets any signed-in caller make this function request arbitrary hosts.
        const audioInput = input as import('../types').AudioInput;
        parts.push({
            inlineData: {
                mimeType: audioInput.mimeType || 'audio/webm',
                data: audioInput.data,
            },
        });
    } else {
        parts.push({ text: `Journal Entry Text:\n\n${input}` });
    }

    const config: GenerateContentConfig = {
        responseMimeType: 'application/json',
        responseSchema: buildAnalysisResponseSchema(),
    };
    if (thinkingConfig) config.thinkingConfig = thinkingConfig;

    const response = await aiService.generateContent({
        model: modelId,
        contents: parts,
        systemInstruction: systemPrompt,
        config,
    });

    const parsed = parseJsonResponse(response);
    const result = {
        transcription:
            readTranscription(parsed) || (isAudio ? 'Transcription unavailable' : String(input)),
        ...normalizeAnalysis(parsed),
    };

    logger.info('[AnalyzeEntry] Complete', {
        titleLength: result.title.length,
        transcriptionLength: result.transcription.length,
    });

    return { success: true, data: result };
}

const TRANSCRIPTION_INSTRUCTION = `You are a careful transcriber of personal audio journal entries.
Transcribe the audio in the language spoken; do not translate it. Write it as clear, natural text. Preserve the speaker's unique voice, cadence, and emotion. Fix stuttering or non-speech fillers (um, ah) unless they add meaning, but do NOT rewrite or summarize the speech. It must be a faithful transcription of the whole recording, from start to finish. Use natural paragraph breaks to separate thoughts, topics, or distinct pauses.
Return only the transcription as plain text: no title, no heading, no labels, no JSON, no markdown.`;

/** The model's plain-text transcript, without a stray code fence around it. */
function cleanTranscript(text: string): string {
    const trimmed = text.trim();
    const fenced = trimmed.match(/^```[a-z]*\s*\n([\s\S]*?)\n?```$/i);
    return (fenced ? fenced[1] : trimmed).trim();
}

/**
 * Step 1 for a recording: transcribe the audio already stored at
 * users/{uid}/audio/{entryId} and return plain text. Takes only the entry id; the uid
 * comes from the auth token.
 */
export async function handleTranscribeEntry(
    data: TranscribeEntryRequest,
    request: CallableRequest
) {
    const uid = requireUid(request);
    rejectUnknownFields(data, ['entryId']);
    const path = entryAudioPath(uid, data?.entryId);

    const bucket = getStorage().bucket();
    const file = bucket.file(path);
    const [exists] = await file.exists();
    if (!exists) {
        throw new HttpsError('not-found', 'The recording for this entry was not found.');
    }
    const [metadata] = await file.getMetadata();
    const sizeBytes = Number(metadata.size) || 0;
    if (sizeBytes === 0) throw new HttpsError('failed-precondition', 'The recording is empty.');
    const mimeType = normalizeAudioMimeType(metadata.contentType);

    const modelId = await getRemoteConfigValue(
        'ai_model_single_entry',
        DEFAULT_CONFIG.ai_model_single_entry
    );
    const config: Record<string, unknown> = { maxOutputTokens: TRANSCRIPT_MAX_OUTPUT_TOKENS };
    // A small thinking budget: transcribing needs little, and it counts against the limit.
    if (supportsThinkingLevel(modelId)) config.thinkingConfig = { thinkingBudget: 1024 };

    const transcribe = (audioPart: Part) =>
        aiService.generateContentWithFinishReason({
            model: modelId,
            contents: [audioPart, { text: 'Transcribe this recording.' }],
            systemInstruction: TRANSCRIPTION_INSTRUCTION,
            config,
        });

    const inlinePart = async (): Promise<Part> => {
        if (sizeBytes > INLINE_AUDIO_MAX_BYTES) {
            throw new HttpsError(
                'failed-precondition',
                'This recording is too large to transcribe without Cloud Storage access.'
            );
        }
        const [bytes] = await file.download();
        return { inlineData: { mimeType, data: bytes.toString('base64') } };
    };

    let source: 'gcs' | 'inline' = 'inline';
    let result: { text: string; finishReason: string | undefined };
    if (aiService.isVertexMode()) {
        // Vertex reads the object itself: nothing large passes through this function.
        source = 'gcs';
        try {
            result = await transcribe({
                fileData: { fileUri: `gs://${bucket.name}/${path}`, mimeType },
            });
        } catch (err) {
            if (sizeBytes > INLINE_AUDIO_MAX_BYTES) throw err;
            // Most likely Vertex may not read the bucket (see the deploy notes); a recording
            // small enough is sent inline instead.
            logger.warn('[TranscribeEntry] Cloud Storage read failed; sending the audio inline', {
                sizeBytes,
                error: err instanceof Error ? err.message : String(err),
            });
            source = 'inline';
            result = await transcribe(await inlinePart());
        }
    } else {
        // The Gemini Developer API cannot read gs:// URIs.
        result = await transcribe(await inlinePart());
    }

    const transcription = cleanTranscript(result.text);
    if (!transcription) throw new Error('No transcription was returned for this recording.');
    if (result.finishReason === 'MAX_TOKENS') {
        logger.warn('[TranscribeEntry] Transcript reached the output limit and may be cut short', {
            sizeBytes,
            transcriptionLength: transcription.length,
        });
    }

    logger.info('[TranscribeEntry] Complete', {
        sizeBytes,
        source,
        finishReason: result.finishReason,
        transcriptionLength: transcription.length,
    });
    return { success: true, data: { transcription } };
}

/**
 * Step 2 for a recording: analyze transcript text into title, summary, mood, tags and
 * insights. The transcript itself is not returned; the client already has it.
 */
export async function handleAnalyzeTranscript(
    data: AnalyzeTranscriptRequest,
    request: CallableRequest
) {
    const uid = requireUid(request);
    rejectUnknownFields(data, ['transcription', 'promptContext']);
    const transcription = typeof data?.transcription === 'string' ? data.transcription.trim() : '';
    if (!transcription) throw new HttpsError('invalid-argument', 'A transcription is required.');

    const shortened = transcription.length > MAX_ANALYSIS_TRANSCRIPT_CHARS;
    const forPrompt = shortened
        ? `${transcription.slice(0, MAX_ANALYSIS_TRANSCRIPT_CHARS)}\n\n[The transcript continues; it was shortened for this analysis.]`
        : transcription;

    const { recentTitlesText, voiceStyleInstruction } = await loadAnalysisContext(uid);
    const promptText = promptContextLine(data.promptContext);
    const { modelId, thinkingConfig } = await analysisModelConfig();

    const systemPrompt = `
    You are a dedicated personal archivist. Analyze this transcript of an audio journal entry. ${promptText}

    ${getTitleSystemInstruction()}

    Task: Deep Analysis
       ${deepAnalysisTasks(recentTitlesText)}
    ${voiceStyleInstruction}

    Return strictly JSON with this structure:
    {
        "title": "...",
        "summary": "...",
        "mood": "${MOODS.join('|')}",
        "tags": ["...", "..."],
        "insights": [{"type": "philosophy|memory|advice|observation|question", "title": "...", "content": "..."}, ...]
    }`;

    const config: GenerateContentConfig = {
        responseMimeType: 'application/json',
        responseSchema: buildAnalysisResponseSchema({ includeTranscription: false }),
    };
    if (thinkingConfig) config.thinkingConfig = thinkingConfig;

    const response = await aiService.generateContent({
        model: modelId,
        contents: [{ text: `Journal Entry Transcript:\n\n${forPrompt}` }],
        systemInstruction: systemPrompt,
        config,
    });

    const result = normalizeAnalysis(parseJsonResponse(response));
    logger.info('[AnalyzeTranscript] Complete', {
        transcriptionLength: transcription.length,
        shortened,
        titleLength: result.title.length,
    });
    return { success: true, data: result };
}

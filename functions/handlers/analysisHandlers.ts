/**
 * Analysis Handlers
 *
 * Handles multi-entry analysis: biographer, life themes, core profile.
 */

import { getFirestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { Type } from '@google/genai';
import * as aiService from '../aiService';
import { userAccountExists } from '../accountDeletion';
import { getRemoteConfigValue, getThinkingLevel, DEFAULT_CONFIG } from '../src/config';
import { supportsThinkingLevel } from '../src/modelCapabilities';
import type {
    BiographerAnalysisRequest,
    ExtractLifeThemesRequest,
    RefreshCoreProfileRequest,
    AnalyzeWritingStyleRequest,
} from '../types';
import { LIFE_PILLARS } from '../src/prompts';
import { boundEntries } from './inputLimits';
import { normalizeBiographer, normalizeLifeThemes, parseJsonResponse } from './analysisJson';

/**
 * Biographer analysis - analyzes entries to identify life story gaps and generate prompts.
 */
export async function handleBiographerAnalysis(data: BiographerAnalysisRequest) {
    if (!Array.isArray(data.entries)) {
        throw new HttpsError('invalid-argument', 'Invalid request: entries must be an array');
    }
    // Bounded: the entries come from the client.
    // Newest first, so the ones kept are the newest.
    const sortedEntries = boundEntries(
        [...data.entries].sort((a: any, b: any) => b.createdAt - a.createdAt)
    );
    const entries = sortedEntries;

    const lifeSummary = sortedEntries
        .map((e: any, idx: number) => {
            const content =
                idx < 5 && e.transcription
                    ? `, Text: "${e.transcription.substring(0, 500)}${e.transcription.length > 500 ? '...' : ''}"`
                    : `, Summary: ${e.summary}`;

            return `Title: ${e.title}${content}, Tags: ${e.tags ? e.tags.join(', ') : ''}, Mood: ${e.mood}, Date: ${new Date(e.createdAt).toLocaleDateString()}`;
        })
        .join('\n');

    if (entries.length === 0) {
        return {
            success: true,
            data: {
                prompts: [
                    {
                        id: 'bio-start',
                        text: 'Every story has a beginning. Tell me about where you were born and your earliest memory.',
                        category: 'biography',
                        gapIdentified: 'The Beginning',
                        pillarId: 'origins',
                    },
                ],
                pillars: LIFE_PILLARS.map((p) => ({ ...p, status: 'empty' })),
            },
        };
    }

    const [modelId, thinkingLevel] = await Promise.all([
        getRemoteConfigValue('ai_model_multi_entry', DEFAULT_CONFIG.ai_model_multi_entry),
        getThinkingLevel('biographer'),
    ]);

    const config: any = {
        responseMimeType: 'application/json',
        responseSchema: {
            type: Type.OBJECT,
            properties: {
                pillars: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            id: { type: Type.STRING },
                            status: { type: Type.STRING, enum: ['empty', 'partial', 'strong'] },
                        },
                        required: ['id', 'status'],
                    },
                },
                prompts: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            text: { type: Type.STRING },
                            pillarId: { type: Type.STRING },
                            rationale: {
                                type: Type.STRING,
                                enum: ['Gap Filler', 'Deep Dive', 'Connection'],
                            },
                        },
                        required: ['text', 'pillarId', 'rationale'],
                    },
                },
            },
            required: ['pillars', 'prompts'],
        },
    };

    if (thinkingLevel && supportsThinkingLevel(modelId)) {
        config.thinkingConfig = { thinkingLevel };
    }

    const text = await aiService.generateContent({
        model: modelId,
        contents: `You are a biographer building a "Life Map" for this user. Analyze their journal entries to understand which areas of their life story are well-documented vs. unexplored.

THE 5 PILLARS OF LIFE:
- origins: Childhood, parents, grandparents, where you grew up, early memories
- identity: Values, beliefs, personality traits, turning points, self-discovery
- relationships: Spouse, children, friends, family bonds, love stories, community
- vocation: Career, jobs, skills, passions, professional achievements, impact
- wisdom: Life lessons, advice, philosophy, reflections, guidance for others

USER'S JOURNAL ENTRIES:
${lifeSummary}

=== TASK 1: CLASSIFY EACH PILLAR ===

For EACH of the 5 pillars, assign a status based on DEPTH and RECENCY:

STATUS DEFINITIONS:
- "strong": This theme appears in detail in recent entries (last 5 entries) OR is a major recurring focus throughout the journal.
- "partial": This theme was mentioned but either coverage is superficial OR it was detailed in the past but hasn't been mentioned in the last 5 entries.
- "empty": No mention of this theme anywhere in the journal.

CRITICAL RULE: When in doubt between "partial" and "empty", choose "partial" if there's ANY mention at all.

=== TASK 2: GENERATE 3 PROMPTS ===

Based on your classification, create 3 prompts that will help fill gaps and deepen their story:

1. GAP FILLER: Target the weakest pillar (empty > partial > strong). Ask an inviting, warm opening question.
2. DEEP DIVE: Find something specific they mentioned and ask a follow-up that goes deeper.
3. CONNECTION: Link two pillars if there's a natural bridge. If NO natural connection exists, ask another Deep Dive question instead.

Keep questions warm, personal, conversational. Use "you" and "your". No therapy-speak.`,
        config: config,
    });

    if (!text) throw new Error('No response');
    // A reply that is not JSON throws a plain Error: the usage slot is refunded and the
    // client gets the generic message. The text quotes entries, so only its length is logged.
    let result;
    try {
        result = normalizeBiographer(parseJsonResponse(text));
    } catch (error) {
        logger.error('Biographer reply could not be read', { length: text.length });
        throw error;
    }

    const finalPillars = LIFE_PILLARS.map((staticP) => {
        const aiP = result.pillars.find((p) => p.id === staticP.id);
        return {
            ...staticP,
            status: aiP ? aiP.status : 'empty',
        };
    });

    const finalPrompts = result.prompts.map((p, idx) => ({
        id: `bio-gen-${Date.now()}-${idx}`,
        text: p.text,
        category: 'biography',
        gapIdentified: p.rationale,
        pillarId: p.pillarId,
        isGenerated: true,
    }));

    return {
        success: true,
        data: {
            pillars: finalPillars,
            prompts: finalPrompts,
        },
    };
}

/**
 * Extract life themes, connections, and values from entries.
 */
export async function handleExtractLifeThemes(data: ExtractLifeThemesRequest) {
    if (!Array.isArray(data.entries)) {
        throw new HttpsError('invalid-argument', 'Invalid request: entries must be an array');
    }
    // Bounded: the entries come from the client.
    const entries = boundEntries(data.entries);

    if (entries.length < 3) {
        return {
            success: true,
            data: {
                themes: [],
                connections: [],
                values: [],
                sentimentTrend: entries?.length
                    ? 'Not enough entries yet to identify patterns. Keep journaling!'
                    : null,
            },
        };
    }

    const entryCount = entries.length;
    const themeCount = Math.min(4, Math.max(2, Math.floor(entryCount / 3)));
    const connectionCount = entryCount >= 10 ? 2 : Math.min(1, Math.floor(entryCount / 5));

    const entrySummary = entries
        .map(
            (e: any, idx: number) =>
                `[Entry ${idx + 1}] Date: ${new Date(e.createdAt).toLocaleDateString()} | Tags: ${e.tags?.join(', ') || 'none'} | Mood: ${e.mood} | ${e.summary}`
        )
        .join('\n');

    const [modelId, thinkingLevel] = await Promise.all([
        getRemoteConfigValue('ai_model_multi_entry', DEFAULT_CONFIG.ai_model_multi_entry),
        getThinkingLevel('themes'),
    ]);

    const config: any = {
        responseMimeType: 'application/json',
        responseSchema: {
            type: Type.OBJECT,
            properties: {
                themes: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            topic: { type: Type.STRING },
                            context: { type: Type.STRING },
                        },
                        required: ['topic', 'context'],
                    },
                },
                connections: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            entryA: { type: Type.STRING },
                            entryB: { type: Type.STRING },
                            insight: { type: Type.STRING },
                        },
                        required: ['entryA', 'entryB', 'insight'],
                    },
                },
                values: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            value: { type: Type.STRING },
                            strength: { type: Type.NUMBER },
                            evidence: { type: Type.STRING },
                        },
                        required: ['value', 'strength', 'evidence'],
                    },
                },
                sentimentTrend: { type: Type.STRING },
            },
            required: ['themes', 'connections', 'values', 'sentimentTrend'],
        },
    };

    if (thinkingLevel && supportsThinkingLevel(modelId)) {
        config.thinkingConfig = { thinkingLevel };
    }

    const text = await aiService.generateContent({
        model: modelId,
        contents: `You are the Backend Intelligence Engine for a personal journaling app.
Your job is to analyze the user's journal entries and return a structured JSON object to power the "Insights Dashboard."

INPUT DATA (${entryCount} entries):
${entrySummary}

=== VOICE RULE ===
STRICTLY use "You" (second person) in ALL generated text.
NEVER use "The author", "He", "She", "They", or any third-person references.
Write as if speaking directly to the journal owner. This applies to themes, connections, values evidence, AND sentimentTrend.

=== ANALYSIS TASKS ===

1. DEEP THEMES (Target: ${themeCount} themes):
   - Identify ${themeCount} distinct recurring themes from the entries
   - topic: 2-4 words, specific and grounded
   - context: 2 sentences capturing their specific experience. BE CONCRETE. Mention specific names, places, or exact situations from the entries. Avoid vague platitudes completely.
   - METAPHOR BAN: Avoid "architecture," "tapestry," "symphony," "journey," "canvas"

2. UNEXPECTED CONNECTIONS (Target: ${connectionCount} connections):
   - Find ${connectionCount} non-obvious links between entries separated by time
   - Use dates from entries for entryA and entryB
   - insight: Must be a highly specific, idiosyncratic observation linking the specific events. Do NOT use generic language.
   - If no genuine connections exist, return empty array

3. EMOTIONAL TRAJECTORY (sentimentTrend):
   - Analyze the chronological emotional arc (40-60 words)

4. CORE VALUES (10 values):
   - Identify up to 10 core values with differentiated strength scores (0-100)
   - evidence: A brief, specific sentence or direct quote from the entries demonstrating this exact value in action. Must be concrete.`,
        config: config,
    });

    if (!text) throw new Error('Failed to extract themes');
    let result;
    try {
        result = normalizeLifeThemes(parseJsonResponse(text));
    } catch (error) {
        logger.error('Life themes reply could not be read', { length: text.length });
        throw error;
    }

    logger.info(
        `Extracted ${result.themes.length} themes, ${result.connections.length} connections, ${result.values.length} values`
    );
    return { success: true, data: result };
}

/**
 * Build the core profile from entries and save it. The one code path for both the manual
 * refresh and the onEntryChange trigger. generateCoreProfile sets entryCount (the number
 * of entries passed in) and lastAnalyzedAt on the profile.
 */
export async function buildAndSaveCoreProfile(uid: string, entries: any[]) {
    const modelId = await getRemoteConfigValue(
        'ai_model_multi_entry',
        DEFAULT_CONFIG.ai_model_multi_entry
    );
    const thinkingLevel = await getThinkingLevel('archivist');

    const config: any = {};
    if (thinkingLevel && supportsThinkingLevel(modelId)) {
        config.thinkingConfig = { thinkingLevel };
    }

    const profile = await aiService.generateCoreProfile({
        model: modelId,
        entries,
        config,
    });

    // Generating takes a while. If the account was deleted meanwhile (deleting its
    // entries is what fires onEntryChange), don't recreate its profile.
    if (!(await userAccountExists(uid))) {
        logger.info('[Archivist] Account deleted; profile not saved', { uid });
        return profile;
    }

    await getFirestore()
        .collection('user_profiles')
        .doc(uid)
        .set({ coreProfile: profile }, { merge: true });

    return profile;
}

/**
 * Handle manual Core Profile refresh request.
 */
export async function handleRefreshCoreProfile(
    data: RefreshCoreProfileRequest,
    context: CallableRequest
) {
    const uid = context.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'You must be signed in to use this feature.');

    // Bounded: the entries come from the client.
    const entries = Array.isArray(data.entries) ? boundEntries(data.entries) : [];

    if (entries.length < 3) {
        logger.info('[Archivist] Not enough entries for profile', {
            uid,
            count: entries.length,
        });
        return { success: true, data: null };
    }

    logger.info('[Archivist] Client-triggered refresh', { uid, entryCount: entries.length });

    const profile = await buildAndSaveCoreProfile(uid, entries);

    logger.info('[Archivist] Profile generated and saved', {
        uid,
        entryCount: entries.length,
        themes: profile.lifeThemes?.length || 0,
    });

    return { success: true, data: profile };
}

/**
 * Analyze a user's writing style from sample entries.
 * Returns a proposed WritingVoiceProfile with rationale.
 */
export async function handleAnalyzeWritingStyle(data: AnalyzeWritingStyleRequest) {
    const { entries } = data;

    // Only entries with real text count: the client can send entries without a transcription.
    const withText = Array.isArray(entries)
        ? entries.filter(
              (e) =>
                  typeof e === 'object' &&
                  e !== null &&
                  typeof e.transcription === 'string' &&
                  e.transcription.trim() !== ''
          )
        : [];
    if (withText.length < 3) {
        throw new HttpsError(
            'invalid-argument',
            'At least 3 entries with transcriptions are required for style analysis'
        );
    }

    const entrySamples = withText
        .slice(0, 5)
        .map(
            (e, idx) =>
                `[Entry ${idx + 1}]${e.title ? ` Title: ${e.title}` : ''}${e.mood ? ` | Mood: ${e.mood}` : ''}\n${e.transcription.substring(0, 800)}`
        )
        .join('\n\n');

    const [modelId, thinkingLevel] = await Promise.all([
        getRemoteConfigValue('ai_model_single_entry', DEFAULT_CONFIG.ai_model_single_entry),
        getThinkingLevel('singleEntry'),
    ]);

    const config: any = {
        responseMimeType: 'application/json',
        responseSchema: {
            type: Type.OBJECT,
            properties: {
                formality: {
                    type: Type.STRING,
                    enum: ['casual', 'balanced', 'formal'],
                },
                tone: {
                    type: Type.STRING,
                    enum: ['warm', 'direct', 'reflective', 'encouraging'],
                },
                vocabulary: {
                    type: Type.STRING,
                    enum: ['simple', 'moderate', 'expressive'],
                },
                examplePhrases: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                },
                rationale: {
                    type: Type.OBJECT,
                    properties: {
                        formality: { type: Type.STRING },
                        tone: { type: Type.STRING },
                        vocabulary: { type: Type.STRING },
                    },
                    required: ['formality', 'tone', 'vocabulary'],
                },
            },
            required: ['formality', 'tone', 'vocabulary', 'examplePhrases', 'rationale'],
        },
    };

    if (thinkingLevel && supportsThinkingLevel(modelId)) {
        config.thinkingConfig = { thinkingLevel };
    }

    const text = await aiService.generateContent({
        model: modelId,
        contents: `You are a linguistics expert analyzing someone's personal writing style from their journal entries.

SAMPLE ENTRIES:
${entrySamples}

=== ANALYSIS TASK ===

Analyze these entries and classify the writer's natural voice along three dimensions:

1. FORMALITY:
   - "casual": Uses contractions, slang, sentence fragments. Writes like they talk.
   - "balanced": Mix of casual and proper. Natural but structured.
   - "formal": Complete sentences, careful word choice, structured paragraphs.

2. TONE:
   - "warm": Empathetic, personal, emotionally open. Uses "I feel" language.
   - "direct": Gets to the point. Short sentences. Action-oriented.
   - "reflective": Thoughtful, asks questions, explores ideas. Uses "I wonder" language.
   - "encouraging": Optimistic, forward-looking, solution-focused.

3. VOCABULARY:
   - "simple": Everyday words, short sentences, accessible.
   - "moderate": Mix of common and specific words. Some domain language.
   - "expressive": Rich vocabulary, metaphors, vivid descriptions.

4. EXAMPLE PHRASES: Extract 3-5 characteristic phrases or expressions this person actually uses repeatedly. These should be exact phrases from their entries, not paraphrases.

5. RATIONALE: For each dimension, write a 1-sentence explanation of WHY you chose that classification, citing specific evidence from the entries.

Be precise. Base your analysis on actual patterns in the text, not assumptions.`,
        config: config,
    });

    if (!text) throw new Error('No response from AI for writing style analysis');
    const result = JSON.parse(text);

    logger.info('[WritingStyle] Analysis complete', {
        formality: result.formality,
        tone: result.tone,
        vocabulary: result.vocabulary,
        phraseCount: result.examplePhrases?.length || 0,
    });

    return { success: true, data: result };
}

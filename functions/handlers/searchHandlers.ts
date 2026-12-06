/**
 * Search and Token Handlers
 *
 * Handles semantic search and token operations.
 */

import { Type, GoogleGenAI } from '@google/genai';
import { getRemoteConfigValue, getThinkingLevel, DEFAULT_CONFIG } from '../src/config';
import { supportsThinkingLevel } from '../src/modelCapabilities';
import { boundEntries } from './inputLimits';
import type { SemanticSearchRequest } from '../types';

// Global AI client reference (set by index.ts)
let genAI: GoogleGenAI | null = null;

export function setGenAI(client: GoogleGenAI) {
    genAI = client;
}

/**
 * Semantic search across journal entries.
 */
export async function handleSemanticSearch(data: SemanticSearchRequest) {
    const { query } = data;
    // Bounded: the entry list comes from the client.
    const entries = Array.isArray(data.entries) ? boundEntries(data.entries) : [];
    if (!query || typeof query !== 'string' || entries.length === 0) {
        return { success: true, data: { matchingIds: [] } };
    }

    const entrySummaryList = entries
        .map(
            (e: any, i: number) =>
                `[${i}] ID:${e.id} | Title:"${e.title || 'Untitled'}" | Mood:${e.mood || 'Unknown'} | Summary:"${(e.summary || '').substring(0, 200)}"`
        )
        .join('\n');

    const [modelId, thinkingLevel] = await Promise.all([
        getRemoteConfigValue('ai_model_single_entry', DEFAULT_CONFIG.ai_model_single_entry),
        getThinkingLevel('search'),
    ]);

    const config: any = {
        responseMimeType: 'application/json',
        responseSchema: {
            type: Type.OBJECT,
            properties: {
                matchingIds: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Array of entry IDs that match the query',
                },
            },
            required: ['matchingIds'],
        },
    };

    if (thinkingLevel && supportsThinkingLevel(modelId)) {
        config.thinkingConfig = { thinkingLevel };
    }

    if (!genAI) throw new Error('AI not initialized');

    const response = await genAI.models.generateContent({
        model: modelId,
        contents: `You are searching through a personal journal. Find entries that match this query:

QUERY: "${query.slice(0, 1000)}"

ENTRIES:
${entrySummaryList}

Return the IDs of the 1-10 most relevant entries. Consider semantic meaning, themes, emotions, and context - not just keyword matches.
If no entries are relevant, return an empty array.`,
        config: config,
    });

    const text = response.text;
    if (!text) {
        return { success: true, data: { matchingIds: [] } };
    }

    const result = JSON.parse(text);
    return { success: true, data: result };
}

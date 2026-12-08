/**
 * Search and Token Handlers
 *
 * Handles semantic search and token operations.
 */

import { Type } from '@google/genai';
import * as aiService from '../aiService';
import { getRemoteConfigValue, getThinkingLevel, DEFAULT_CONFIG } from '../src/config';
import { supportsThinkingLevel } from '../src/modelCapabilities';
import * as logger from 'firebase-functions/logger';
import { boundEntries } from './inputLimits';
import { normalizeMatchingIds, parseJsonResponse } from './analysisJson';
import type { SemanticSearchRequest } from '../types';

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

    const response = await aiService.getInitializedGenAIClient().models.generateContent({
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

    // Not JSON: a plain Error (usage refunded, generic message). Only the length is logged.
    let matchingIds: string[];
    try {
        matchingIds = normalizeMatchingIds(parseJsonResponse(text));
    } catch (error) {
        logger.error('Search reply could not be read', { length: text.length });
        throw error;
    }
    // Only ids that were in the request can match.
    const known = new Set(entries.map((e: any) => e.id));
    return { success: true, data: { matchingIds: matchingIds.filter((id) => known.has(id)) } };
}

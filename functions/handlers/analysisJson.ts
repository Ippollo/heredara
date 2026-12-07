/**
 * Parsing and checking of the model's analysis JSON (title, summary, mood, tags, insights).
 * The model is asked for strict JSON but can still add prose, fences or the wrong types.
 */

import { Mood, normalizeMood } from '../src/moods';

export const INSIGHT_TYPES = ['philosophy', 'memory', 'advice', 'observation', 'question'] as const;

export interface AnalysisInsight {
    type: (typeof INSIGHT_TYPES)[number];
    title: string;
    content: string;
}

export interface AnalysisPayload {
    title: string;
    summary: string;
    mood: Mood;
    tags: string[];
    insights: AnalysisInsight[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryParseObject(text: string): Record<string, unknown> | undefined {
    try {
        const value: unknown = JSON.parse(text);
        return isRecord(value) ? value : undefined;
    } catch {
        return undefined;
    }
}

/** Returns the first balanced {...} block at or after `from`, ignoring braces inside strings. */
function balancedObjectAt(text: string, from: number): string | undefined {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = from; i < text.length; i++) {
        const ch = text[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') inString = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return text.slice(from, i + 1);
        }
    }
    return undefined;
}

/**
 * Parses the model's reply into a JSON object. Tries the whole text, then a ``` fence,
 * then each balanced {...} block in turn. Throws if none is an object.
 */
export function parseJsonResponse(response: string): unknown {
    const text = typeof response === 'string' ? response.trim() : '';
    if (!text) throw new Error('AI response was empty');

    const whole = tryParseObject(text);
    if (whole) return whole;

    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
    if (fence) {
        const fenced = tryParseObject(fence[1].trim());
        if (fenced) return fenced;
    }

    let from = text.indexOf('{');
    while (from !== -1) {
        const block = balancedObjectAt(text, from);
        if (!block) break;
        const parsed = tryParseObject(block);
        if (parsed) return parsed;
        from = text.indexOf('{', from + 1);
    }

    throw new Error('Failed to parse AI response as a JSON object');
}

function cleanString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function stringList(value: unknown): string[] {
    const items = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
    return items
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
}

function insightList(value: unknown): AnalysisInsight[] {
    const items = Array.isArray(value)
        ? value
        : value === undefined || value === null
          ? []
          : [value];
    const out: AnalysisInsight[] = [];
    for (const item of items) {
        if (typeof item === 'string') {
            const content = item.trim();
            if (content) out.push({ type: 'observation', title: '', content });
        } else if (isRecord(item)) {
            const content = cleanString(item.content);
            if (!content) continue;
            const type = INSIGHT_TYPES.find((t) => t === item.type) ?? 'observation';
            out.push({ type, title: cleanString(item.title), content });
        }
    }
    return out;
}

/** Checks the parsed reply, fills in missing fields and coerces safe type slips. */
export function normalizeAnalysis(raw: unknown): AnalysisPayload {
    if (!isRecord(raw)) throw new Error('AI analysis was not a JSON object');
    return {
        title: cleanString(raw.title) || 'Untitled Entry',
        summary: cleanString(raw.summary),
        mood: normalizeMood(raw.mood),
        tags: stringList(raw.tags),
        insights: insightList(raw.insights),
    };
}

/** The transcription field of a parsed reply, or '' if absent or not a string. */
export function readTranscription(raw: unknown): string {
    return isRecord(raw) ? cleanString(raw.transcription) : '';
}

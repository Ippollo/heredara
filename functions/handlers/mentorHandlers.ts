/**
 * Mentor and Chat Handlers
 *
 * Handles conversational AI: mentor chat.
 *
 * In a journal larger than what the Mentor's own context covers, each turn also looks up
 * the older entries closest to what the user just said (mentorMemory.ts) and appends
 * them to the system instruction. The lookup runs under the uid from the auth token and
 * can never block the reply: on any failure or timeout the turn uses the normal context.
 */

import * as logger from 'firebase-functions/logger';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import * as aiService from '../aiService';
import { getRemoteConfigValue, getThinkingLevel, DEFAULT_CONFIG } from '../src/config';
import { replyOrFallback } from '../src/chatSafety';
import { supportsThinkingLevel } from '../src/modelCapabilities';
import { findRelatedEntries, RelatedEntriesResult, RelatedEntry } from './mentorMemory';
import { buildMentorSystemInstruction, formatEntryDate } from './mentorContext';
import { boundChatHistory, MAX_CHAT_TEXT } from './inputLimits';
import type { MentorChatRequest } from '../types';

export { formatEntryDate };

/** The related-entry lookup gets this long before the turn goes on without it. */
export const MEMORY_TIMEOUT_MS = 8000;
const SHORT_MESSAGE_CHARS = 60;
const PREVIOUS_REPLY_CHARS = 300;

/**
 * What the lookup searches for: the user's words this turn, plus the Mentor's last
 * reply when the message is short ("yes, tell me more about that").
 */
export function buildMemoryQuery(
    history: Array<{ role: string; text: string }>,
    userText: string
): string {
    const text = userText.trim();
    const last = history[history.length - 1];
    if (text.length < SHORT_MESSAGE_CHARS && last?.role === 'model' && last.text) {
        return `${String(last.text).slice(0, PREVIOUS_REPLY_CHARS)}\n${text}`.trim();
    }
    return text;
}

/** The block added to the system instruction, or '' when there is nothing to add. */
export function formatRelatedEntries(entries: RelatedEntry[], timeZone?: string): string {
    if (entries.length === 0) return '';
    const items = entries.map((e) => {
        const summary = e.summary ? ` ${e.summary}` : '';
        const text = e.text ? `\n  Their words: ${e.text}` : '';
        return `- ${formatEntryDate(e.createdAt, timeZone)}, titled "${e.title}":${summary}${text}`;
    });
    const example = formatEntryDate(entries[0].createdAt, timeZone);
    return [
        'RELATED ENTRIES FROM EARLIER IN THEIR JOURNAL (found by searching their whole journal for what they just said; they may not be in the context above):',
        ...items,
        `Use these only if they truly relate to what they are saying now. You may refer to one by its date or title (for example, "what you wrote on ${example}"). "Their words" is the entry itself (cut short when long): when they ask about a name, a place or a detail, look for it there and use it. Paraphrase rather than quoting at length.`,
    ].join('\n');
}

const noRelatedEntries = (reason: RelatedEntriesResult['reason']): RelatedEntriesResult => ({
    entries: [],
    reason,
    backfill: null,
});

/** findRelatedEntries with a time limit; never throws. */
async function findRelatedEntriesSafely(uid: string, query: string): Promise<RelatedEntriesResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const search = findRelatedEntries(uid, query);
        search.catch((): void => undefined); // a failure after the time limit is not unhandled
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('timed out')), MEMORY_TIMEOUT_MS);
        });
        return await Promise.race([search, timeout]);
    } catch (error: any) {
        logger.warn('[MentorMemory] Related-entry lookup failed; replying without it', {
            uid,
            error: error?.message,
        });
        return noRelatedEntries('error');
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Handle mentor chat conversation. The uid comes only from the auth token; any uid in
 * `data` is ignored. So is any `systemInstruction` (old clients still send one): the
 * prompt is built here from the user's own data (mentorContext.ts). History is bounded
 * to the last 40 turns of 8,000 characters each, and so is the new message.
 */
export async function handleMentorChat(data: MentorChatRequest, request?: CallableRequest) {
    const { history: rawHistory, message, timeZone } = data;
    const uid = request?.auth?.uid;

    if (!Array.isArray(rawHistory)) {
        throw new HttpsError('invalid-argument', 'Invalid request: history must be an array');
    }

    const timestamp = Date.now();
    const history = boundChatHistory(rawHistory);

    const contents = history.map((msg) => ({
        role: msg.role,
        parts: [{ text: msg.text }],
    }));

    if (typeof message !== 'string' || !message.trim()) {
        throw new HttpsError('invalid-argument', 'Message is required');
    }
    const userText = message.slice(0, MAX_CHAT_TEXT);
    contents.push({ role: 'user', parts: [{ text: userText }] });

    const zone = typeof timeZone === 'string' ? timeZone.slice(0, 64) : undefined;
    const configStart = Date.now();
    const [modelId, thinkingLevel, memory, baseInstruction] = await Promise.all([
        getRemoteConfigValue('ai_model_chat', DEFAULT_CONFIG.ai_model_chat),
        getThinkingLevel('chat'),
        uid
            ? findRelatedEntriesSafely(uid, buildMemoryQuery(history, userText))
            : Promise.resolve(noRelatedEntries('no-query')),
        uid ? buildMentorSystemInstruction(uid, zone) : Promise.resolve(''),
    ]);
    const configDuration = Date.now() - configStart;

    const memoryBlock = formatRelatedEntries(memory.entries, zone);
    const fullSystemInstruction =
        [baseInstruction, memoryBlock].filter(Boolean).join('\n\n') || undefined;

    const config: any = {};
    if (fullSystemInstruction) {
        config.systemInstruction = {
            parts: [{ text: fullSystemInstruction }],
        };
    }

    if (thinkingLevel && supportsThinkingLevel(modelId)) {
        config.thinkingConfig = { thinkingLevel };
    }

    const chatStart = Date.now();
    // A backfill started by the lookup runs alongside the reply and is awaited with it,
    // so it is not cut off when the function returns. It never rejects.
    const [reply] = await Promise.allSettled([
        aiService.chat({
            model: modelId,
            history: contents,
            systemInstruction: fullSystemInstruction,
            config: config,
            uid,
        }),
        memory.backfill ?? Promise.resolve(),
    ]);
    if (reply.status === 'rejected') throw reply.reason;
    // A reply blocked by the model's safety filter is empty; never show an empty bubble.
    const responseText = replyOrFallback(reply.value);
    const chatDuration = Date.now() - chatStart;

    logger.info('[Perf] MentorChat Timing', {
        configDuration,
        chatDuration,
        totalDuration: Date.now() - timestamp,
        modelId,
        historyLength: history.length,
        relatedEntries: memory.entries.length,
        memoryReason: memory.reason,
    });

    return { success: true, data: responseText };
}

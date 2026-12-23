/**
 * Mentor context: builds the Mentor's system instruction on the server.
 *
 * It used to be built in the browser (components/MentorChat.tsx) and sent with every
 * turn, so a client could send any prompt, of any size. Now it is built here under the
 * uid from the auth token, from:
 *   - user_profiles/{uid}.coreProfile
 *   - users/{uid}.writingVoiceProfile
 *   - the 30 newest entries, only when there is no core profile with life themes
 * Each read can fail on its own; a failure leaves that part out (the turn still goes
 * ahead, as it did when the browser could not load a profile).
 */

import { getFirestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { MENTOR_SAFETY_BLOCK } from '../src/chatSafety';

export const CONTEXT_ENTRY_COUNT = 30;
export const CONTEXT_ENTRY_TEXT_CHARS = 500;

/** A date such as "March 3, 2024" in the user's time zone (UTC if it is not valid). */
export function formatEntryDate(createdAt: number, timeZone?: string): string {
    if (!createdAt) return 'an unknown date';
    const options = { year: 'numeric', month: 'long', day: 'numeric' } as const;
    try {
        return new Date(createdAt).toLocaleDateString('en-US', {
            ...options,
            timeZone: timeZone || 'UTC',
        });
    } catch {
        return new Date(createdAt).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
    }
}

/** A short date such as "3/3/2024" in the user's time zone (UTC if it is not valid). */
function formatShortDate(createdAt: number, timeZone?: string): string {
    try {
        return new Date(createdAt).toLocaleDateString('en-US', { timeZone: timeZone || 'UTC' });
    } catch {
        return new Date(createdAt).toLocaleDateString('en-US', { timeZone: 'UTC' });
    }
}

export interface MentorContextInput {
    coreProfile?: any;
    writingVoiceProfile?: any;
    /** Newest first. Only used when there is no core profile with life themes. */
    entries?: any[];
    timeZone?: string;
}

const PERSONA_WITH_HISTORY = `You are the user's wise, compassionate mentor. You know them well from reading their journal, but you don't need to prove it in every sentence.

YOUR APPROACH:
- Respond naturally to what they're saying RIGHT NOW
- Let the conversation flow like a real friendship
- Match their depth: if they're casual, be casual; if they're processing something heavy, go deeper

HARD RULES:
- Be concise (2-4 sentences usually)
- NEVER speak as if you ARE the user
- NO QUOTES: Never use quotation marks from entries
- Always paraphrase naturally. Conversation, not analysis.`;

const PERSONA_NEW_USER = `You are a warm, curious listener meeting someone new. The user hasn't journaled much yet, so be welcoming and encouraging.`;

/** Whether the core profile is rich enough to stand in for the entries. */
export function hasUsableProfile(coreProfile: any): boolean {
    return Boolean(coreProfile && coreProfile.lifeThemes?.length > 0);
}

/** The pure prompt text from what was read. Same content the browser used to build. */
export function buildMentorPrompt({
    coreProfile,
    writingVoiceProfile,
    entries = [],
    timeZone,
}: MentorContextInput): string {
    const hasProfile = hasUsableProfile(coreProfile);

    let contextText: string;
    if (hasProfile) {
        const themes =
            coreProfile.lifeThemes?.map((t: any) => `${t.topic} (${t.context})`).join(', ') ||
            'No themes identified';
        const values = coreProfile.coreValues?.join(', ') || 'No values identified';
        const people = coreProfile.keyPeople?.join(', ') || 'No key people identified';
        const style = coreProfile.writingStyle || 'Unknown';
        const emotional = coreProfile.emotionalBaseline || 'Unknown';
        const connections =
            coreProfile.connections
                ?.slice(0, 3)
                .map((c: any) => c.insight)
                .join('\n') || '';

        contextText = `LIFE THEMES: ${themes}
CORE VALUES: ${values}
IMPORTANT PEOPLE: ${people}
EMOTIONAL BASELINE: ${emotional}
WRITING STYLE: ${style}
${connections ? `\nKEY INSIGHTS:\n${connections}` : ''}`;
    } else {
        const recent = entries.slice(0, CONTEXT_ENTRY_COUNT);
        contextText =
            recent.length > 0
                ? recent
                      .map(
                          (e) =>
                              `[${formatShortDate(e.createdAt, timeZone)}] Title: ${e.title}\nSummary: ${e.summary || ''}\nContent: ${String(e.transcription || '').substring(0, CONTEXT_ENTRY_TEXT_CHARS)}...`
                      )
                      .join('\n---\n')
                : 'No entries yet.';
    }

    let voiceBlock = '';
    if (writingVoiceProfile) {
        const v = writingVoiceProfile;
        const phrases = v.examplePhrases?.length
            ? `Characteristic phrases: "${v.examplePhrases.join('", "')}"`
            : '';
        const avoid = v.avoidPhrases?.length
            ? `Avoid these words/phrases: "${v.avoidPhrases.join('", "')}"`
            : '';
        voiceBlock = `\n\nWRITING VOICE PREFERENCES (match this style in your responses):
- Formality: ${v.formality}
- Tone: ${v.tone}
- Vocabulary: ${v.vocabulary}
${phrases ? `- ${phrases}` : ''}
${avoid ? `- ${avoid}` : ''}`;
    }

    const hasHistory = hasProfile || entries.length > 0;
    const persona = hasHistory ? PERSONA_WITH_HISTORY : PERSONA_NEW_USER;

    // The safety block is always there, and comes before anything taken from the user's data.
    return `${persona}\n\n${MENTOR_SAFETY_BLOCK}${voiceBlock}\n\nCONTEXT (their journal — use thoughtfully, not constantly):\n${contextText}`;
}

async function readOrNull<T>(what: string, uid: string, read: () => Promise<T>): Promise<T | null> {
    try {
        return await read();
    } catch (error: any) {
        logger.warn(`[MentorContext] Could not read ${what}; leaving it out`, {
            uid,
            error: error?.message,
        });
        return null;
    }
}

/**
 * The Mentor's system instruction for `uid` (from the auth token only). Never throws.
 */
export async function buildMentorSystemInstruction(
    uid: string,
    timeZone?: string
): Promise<string> {
    const db = getFirestore();

    const [coreProfile, writingVoiceProfile] = await Promise.all([
        readOrNull('core profile', uid, async () => {
            const snap = await db.collection('user_profiles').doc(uid).get();
            return snap.data()?.coreProfile ?? null;
        }),
        readOrNull('writing voice profile', uid, async () => {
            const snap = await db.collection('users').doc(uid).get();
            return snap.data()?.writingVoiceProfile ?? null;
        }),
    ]);

    let entries: any[] = [];
    if (!hasUsableProfile(coreProfile)) {
        entries =
            (await readOrNull('recent entries', uid, async () => {
                const snap = await db
                    .collection('users')
                    .doc(uid)
                    .collection('entries')
                    .orderBy('createdAt', 'desc')
                    .limit(CONTEXT_ENTRY_COUNT)
                    .get();
                return snap.docs
                    .map((d: any) => d.data())
                    .filter((data: any) => data && data.isEncrypted !== true && !data.cipherText);
            })) ?? [];
    }

    return buildMentorPrompt({ coreProfile, writingVoiceProfile, entries, timeZone });
}

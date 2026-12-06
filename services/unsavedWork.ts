/**
 * Local copies of unsaved work: the half-written text entry and the current Mentor
 * conversation. Kept in this browser only (never sent anywhere). Every key contains
 * the uid, so sign-out and Delete Account clear them with the other device data
 * (`clearLocalAccountData` in accountService.ts).
 */

const TEXT_DRAFT_PREFIX = 'heredara_textDraft_';
const MENTOR_CHAT_PREFIX = 'heredara_mentorChat_';

/** The most recent messages kept for a Mentor conversation. */
export const MAX_STORED_MENTOR_MESSAGES = 50;

export interface StoredMentorMessage {
    id: string;
    role: 'user' | 'model';
    text: string;
}

export const textDraftKey = (uid: string) => `${TEXT_DRAFT_PREFIX}${uid}`;
export const mentorChatKey = (uid: string) => `${MENTOR_CHAT_PREFIX}${uid}`;

const readKey = (key: string): string | null => {
    try {
        const value = localStorage.getItem(key);
        return typeof value === 'string' ? value : null;
    } catch {
        return null;
    }
};

const writeKey = (key: string, value: string | null) => {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
    } catch {
        // Storage full or unavailable: the draft just isn't kept.
    }
};

export const loadTextDraft = (uid: string | undefined): string => {
    if (!uid) return '';
    return readKey(textDraftKey(uid)) ?? '';
};

/** Saves the draft; an empty or whitespace-only draft removes the stored copy. */
export const saveTextDraft = (uid: string | undefined, text: string) => {
    if (!uid) return;
    writeKey(textDraftKey(uid), text.trim() ? text : null);
};

export const clearTextDraft = (uid: string | undefined) => {
    if (uid) writeKey(textDraftKey(uid), null);
};

export const loadMentorChat = (uid: string | undefined): StoredMentorMessage[] => {
    if (!uid) return [];
    const raw = readKey(mentorChatKey(uid));
    if (!raw) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter(
                (m): m is StoredMentorMessage =>
                    !!m &&
                    typeof m.id === 'string' &&
                    typeof m.text === 'string' &&
                    (m.role === 'user' || m.role === 'model')
            )
            .map((m) => ({ id: m.id, role: m.role, text: m.text }))
            .slice(-MAX_STORED_MENTOR_MESSAGES);
    } catch {
        return [];
    }
};

/** Stores text only, the last MAX_STORED_MENTOR_MESSAGES messages. */
export const saveMentorChat = (uid: string | undefined, messages: StoredMentorMessage[]) => {
    if (!uid) return;
    if (messages.length === 0) {
        writeKey(mentorChatKey(uid), null);
        return;
    }
    const trimmed = messages
        .slice(-MAX_STORED_MENTOR_MESSAGES)
        .map((m) => ({ id: m.id, role: m.role, text: m.text }));
    writeKey(mentorChatKey(uid), JSON.stringify(trimmed));
};

export const clearMentorChat = (uid: string | undefined) => {
    if (uid) writeKey(mentorChatKey(uid), null);
};

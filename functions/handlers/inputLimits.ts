/**
 * Bounds for client-supplied input, so one request cannot carry an unbounded amount of
 * text to a model. Applied inside the handlers.
 */

export const MAX_CLIENT_ENTRIES = 500;
export const MAX_ENTRY_TEXT_CHARS = 4000;
export const MAX_ENTRY_SHORT_CHARS = 500;
export const MAX_ENTRY_TAGS = 20;

const SHORT_FIELDS = ['title', 'summary', 'mood'] as const;

function clipString(value: unknown, max: number): unknown {
    return typeof value === 'string' && value.length > max ? value.slice(0, max) : value;
}

/**
 * At most `max` entries (callers send newest first, so the first ones are kept) with
 * long text fields shortened. Fields are shortened, never dropped; other fields pass
 * through. Does not mutate the input.
 */
export function boundEntries<T = any>(entries: T[], max: number = MAX_CLIENT_ENTRIES): T[] {
    return entries.slice(0, max).map((entry: any) => {
        if (!entry || typeof entry !== 'object') return entry;
        const out: any = { ...entry };
        if ('transcription' in out) {
            out.transcription = clipString(out.transcription, MAX_ENTRY_TEXT_CHARS);
        }
        for (const field of SHORT_FIELDS) {
            if (field in out) out[field] = clipString(out[field], MAX_ENTRY_SHORT_CHARS);
        }
        if (Array.isArray(out.tags)) {
            out.tags = out.tags.slice(0, MAX_ENTRY_TAGS).map((t: unknown) => clipString(t, 60));
        }
        return out;
    }) as T[];
}

export const MAX_CHAT_TURNS = 40;
export const MAX_CHAT_TEXT = 8000;

/**
 * The last MAX_CHAT_TURNS valid turns of a chat history, each cut to MAX_CHAT_TEXT
 * characters. Same rules as the portal clone chat in legacyPublicApi.ts.
 */
export function boundChatHistory(
    history: unknown
): Array<{ role: 'user' | 'model'; text: string }> {
    return (Array.isArray(history) ? history : [])
        .filter(
            (msg: any) =>
                (msg?.role === 'user' || msg?.role === 'model') &&
                typeof msg.text === 'string' &&
                msg.text.trim() !== ''
        )
        .slice(-MAX_CHAT_TURNS)
        .map((msg: any) => ({
            role: msg.role as 'user' | 'model',
            text: msg.text.slice(0, MAX_CHAT_TEXT),
        }));
}

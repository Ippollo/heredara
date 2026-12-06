/**
 * Rules for the background core-profile refresh (the onEntryChange trigger).
 * Pure functions, so they can be tested without Firestore.
 */

export const MIN_USABLE_ENTRIES = 3;
export const MIN_TRANSCRIPTION_LENGTH = 50;
export const COUNT_DIFFERENCE_THRESHOLD = 2;
export const MAX_PROFILE_AGE_MS = 24 * 60 * 60 * 1000;
export const DEBOUNCE_MS = 5 * 60 * 1000;

type EntryData = Record<string, any> | undefined | null;

/**
 * Fields generateCoreProfile reads from an entry (createdAt, title, summary, mood, tags,
 * transcription), plus the fields that decide whether the entry is usable at all.
 * Images, audio paths, insights, durations and other metadata are not here on purpose.
 */
export const PROFILE_FIELDS = [
    'createdAt',
    'title',
    'summary',
    'mood',
    'tags',
    'transcription',
    'isProcessing',
    'processingStatus',
    'isEncrypted',
    'cipherText',
] as const;

/**
 * An entry the model may see: analysis finished, not failed, not an old encrypted
 * document (unreadable), and with real text. Mirrors the client's isAnalyzedEntry
 * plus the old client rule of more than 50 characters of transcription.
 */
export function isUsableEntry(entry: EntryData): boolean {
    if (!entry) return false;
    if (entry.isProcessing === true) return false;
    if (entry.processingStatus === 'failed') return false;
    if (entry.isEncrypted === true || entry.cipherText) return false;
    return (
        typeof entry.transcription === 'string' &&
        entry.transcription.length > MIN_TRANSCRIPTION_LENGTH
    );
}

/**
 * Whether a write to an entry document can change the profile. It does when the entry
 * becomes usable or stops being usable (finished processing, created final, deleted), or
 * when a usable entry changes a field the profile is built from. Writes to entries that
 * are not usable before or after, and edits to other fields, do not.
 */
export function isProfileRelevantChange(before: EntryData, after: EntryData): boolean {
    // Still processing after the write: not final yet, wait for the finishing update.
    if (after?.isProcessing === true) return false;
    // Neither side is usable: nothing the profile sees has changed.
    if (!isUsableEntry(before) && !isUsableEntry(after)) return false;
    // A delete, a create, or a processing -> done transition changes usability.
    if (isUsableEntry(before) !== isUsableEntry(after)) return true;
    // Both usable: compare only the profile fields.
    return PROFILE_FIELDS.some(
        (field) => JSON.stringify(before?.[field]) !== JSON.stringify(after?.[field])
    );
}

export interface ProfileRefreshDecision {
    run: boolean;
    reason: 'too-few-entries' | 'no-profile' | 'count-changed' | 'stale' | 'up-to-date';
}

/** Rebuild only if there is no profile, the usable count moved by 2+, or it is over 24 hours old. */
export function decideProfileRefresh(
    usableCount: number,
    existingProfile: { entryCount?: number; lastAnalyzedAt?: number } | undefined | null,
    now: number
): ProfileRefreshDecision {
    if (usableCount < MIN_USABLE_ENTRIES) return { run: false, reason: 'too-few-entries' };
    if (!existingProfile) return { run: true, reason: 'no-profile' };
    const profileCount = existingProfile.entryCount || 0;
    if (Math.abs(usableCount - profileCount) >= COUNT_DIFFERENCE_THRESHOLD) {
        return { run: true, reason: 'count-changed' };
    }
    if (now - (existingProfile.lastAnalyzedAt || 0) > MAX_PROFILE_AGE_MS) {
        return { run: true, reason: 'stale' };
    }
    return { run: false, reason: 'up-to-date' };
}

/** True while the last rebuild is under the burst-absorbing debounce window. */
export function isDebounced(
    existingProfile: { lastAnalyzedAt?: number } | undefined | null,
    now: number
): boolean {
    return now - (existingProfile?.lastAnalyzedAt || 0) < DEBOUNCE_MS;
}

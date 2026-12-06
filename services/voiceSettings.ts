import { UserVoiceSettings } from '../types';

/**
 * Stored voice settings (Firestore profile or localStorage) may still carry the
 * fields of the removed voice features (isClonedVoiceEnabled, useClonedVoiceForMentor,
 * useClonedVoiceForLegacy, matchedVoiceName, elevenLabsVoiceId). Keep only the fields
 * we still use, so stale values are never read and never written back. Tolerates
 * missing or partial input.
 */
export const normalizeVoiceSettings = (
    stored: Partial<UserVoiceSettings> | null | undefined
): UserVoiceSettings => {
    const result: UserVoiceSettings = { authorName: stored?.authorName ?? '' };
    if (stored?.firstName !== undefined) result.firstName = stored.firstName;
    if (stored?.lastName !== undefined) result.lastName = stored.lastName;
    return result;
};

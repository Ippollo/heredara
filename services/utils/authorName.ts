import type { UserVoiceSettings } from '../../types';

/**
 * The first and last name to show and edit. Accounts made through the onboarding tour before
 * 2026-12-23 have only `authorName`, so it is split when neither part was ever saved.
 */
export function nameParts(settings: UserVoiceSettings): { first: string; last: string } {
    const first = settings.firstName || '';
    const last = settings.lastName || '';
    if (first || last) return { first, last };
    const [head = '', ...rest] = (settings.authorName || '').trim().split(/\s+/);
    return { first: head, last: rest.join(' ') };
}

/** Settings with a new first name (the onboarding tour asks for only that); the last name stays. */
export function withFirstName(settings: UserVoiceSettings, first: string): UserVoiceSettings {
    const { last } = nameParts(settings);
    return {
        ...settings,
        firstName: first,
        lastName: last,
        authorName: `${first} ${last}`.trim(),
    };
}

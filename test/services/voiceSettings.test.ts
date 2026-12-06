import { describe, it, expect } from 'vitest';
import { normalizeVoiceSettings } from '../../services/voiceSettings';
import type { UserVoiceSettings } from '../../types';

describe('normalizeVoiceSettings', () => {
    it('drops fields left behind by the removed voice features', () => {
        const stored = {
            authorName: 'Grandma Rose',
            firstName: 'Rose',
            lastName: 'Smith',
            isClonedVoiceEnabled: true,
            useClonedVoiceForMentor: true,
            useClonedVoiceForLegacy: true,
            matchedVoiceName: 'Aoede',
            elevenLabsVoiceId: 'old-voice-id',
        } as unknown as Partial<UserVoiceSettings>;

        expect(normalizeVoiceSettings(stored)).toEqual({
            authorName: 'Grandma Rose',
            firstName: 'Rose',
            lastName: 'Smith',
        });
    });

    it('does not throw on missing or partial input', () => {
        expect(normalizeVoiceSettings(undefined)).toEqual({ authorName: '' });
        expect(normalizeVoiceSettings(null)).toEqual({ authorName: '' });
        expect(normalizeVoiceSettings({})).toEqual({ authorName: '' });
    });
});

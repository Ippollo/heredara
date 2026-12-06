import { describe, it, expect } from 'vitest';
import { profileToLifeThemes } from '../../services/utils/lifeThemes';
import type { CoreProfile } from '../../types';

describe('profileToLifeThemes', () => {
    it('turns older plain-string themes and values into objects', () => {
        const profile = {
            lifeThemes: ['Family'],
            coreValues: ['Honesty'],
            lastAnalyzedAt: 123,
            entryCount: 7,
            sentimentTrend: 'steady',
        } as unknown as CoreProfile;

        expect(profileToLifeThemes(profile)).toEqual({
            themes: [{ topic: 'Family', context: '' }],
            connections: [],
            values: [{ value: 'Honesty', strength: 50 }],
            sentimentTrend: 'steady',
            lastUpdated: 123,
            entryCount: 7,
        });
    });

    it('prefers the newer values list over coreValues', () => {
        const profile = {
            lifeThemes: [{ topic: 'Work', context: 'career' }],
            values: [{ value: 'Courage', strength: 80 }],
            coreValues: ['Ignored'],
            connections: [{ from: 'a', to: 'b' }],
        } as unknown as CoreProfile;

        const result = profileToLifeThemes(profile);
        expect(result.themes).toEqual([{ topic: 'Work', context: 'career' }]);
        expect(result.values).toEqual([{ value: 'Courage', strength: 80 }]);
        expect(result.connections).toEqual([{ from: 'a', to: 'b' }]);
    });
});

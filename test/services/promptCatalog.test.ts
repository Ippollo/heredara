import { describe, it, expect } from 'vitest';
import {
    DEFAULT_PILLARS,
    STATIC_PROMPTS,
    fromBiographerResponse,
    fromCoreProfile,
    normalizePillars,
    pickDailyPrompt,
} from '../../services/promptCatalog';
import type { LifePillar, Prompt } from '../../types';

const prompt = (id: string, pillarId?: string): Prompt => ({
    id,
    text: `Prompt ${id}`,
    category: 'biography',
    pillarId,
});

describe('normalizePillars', () => {
    it('always returns the five pillars in order, with their status where known', () => {
        const fromAi: LifePillar[] = [
            { id: 'wisdom', label: 'wisdom!', status: 'strong', description: '' },
            { id: 'origins', label: 'x', status: 'partial', description: '' },
            { id: 'unknown', label: 'Other', status: 'strong', description: '' },
        ];
        const result = normalizePillars(fromAi);
        expect(result.map((p) => p.id)).toEqual(DEFAULT_PILLARS.map((p) => p.id));
        expect(result.map((p) => p.status)).toEqual([
            'partial',
            'empty',
            'empty',
            'empty',
            'strong',
        ]);
        expect(result[4].label).toBe('Wisdom');
    });

    it('treats missing pillars as empty', () => {
        expect(normalizePillars(undefined)).toEqual(DEFAULT_PILLARS);
    });
});

describe('fromBiographerResponse', () => {
    it('uses the AI prompts and pillars', () => {
        const set = fromBiographerResponse({ prompts: [prompt('a')], pillars: [] });
        expect(set?.source).toBe('ai');
        expect(set?.prompts.map((p) => p.id)).toEqual(['a']);
    });

    it('ignores an empty response', () => {
        expect(fromBiographerResponse(null)).toBeNull();
        expect(fromBiographerResponse({ prompts: [], pillars: [] })).toBeNull();
    });
});

describe('fromCoreProfile', () => {
    it('uses the saved suggested prompts and pillars', () => {
        const set = fromCoreProfile({
            suggestedPrompts: [prompt('p1')],
            pillars: [{ id: 'origins', label: 'Origins', status: 'strong', description: '' }],
        });
        expect(set?.source).toBe('profile');
        expect(set?.prompts.map((p) => p.id)).toEqual(['p1']);
        expect(set?.pillars[0].status).toBe('strong');
    });

    it('keeps the built-in prompts when the profile only has pillars', () => {
        const set = fromCoreProfile({
            pillars: [{ id: 'origins', label: 'Origins', status: 'partial', description: '' }],
            suggestedPrompts: [],
        });
        expect(set?.prompts).toBe(STATIC_PROMPTS);
    });

    it('returns null without a profile or with an empty one', () => {
        expect(fromCoreProfile(null)).toBeNull();
        expect(fromCoreProfile({ pillars: [], suggestedPrompts: [] })).toBeNull();
    });
});

describe('pickDailyPrompt', () => {
    it('is the same all day and changes the next day', () => {
        const list = [prompt('a'), prompt('b'), prompt('c')];
        const morning = pickDailyPrompt(list, new Date(2026, 10, 16, 7));
        const evening = pickDailyPrompt(list, new Date(2026, 10, 16, 22));
        const tomorrow = pickDailyPrompt(list, new Date(2026, 10, 17, 7));
        expect(evening).toBe(morning);
        expect(tomorrow).not.toBe(morning);
    });

    it('falls back to the built-in prompts for an empty list', () => {
        expect(STATIC_PROMPTS).toContain(pickDailyPrompt([], new Date(2026, 0, 1)));
    });
});

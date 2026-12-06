import { describe, it, expect } from 'vitest';
import { MOODS, FALLBACK_MOOD, normalizeMood } from '../../functions/src/moods';
import { buildAnalysisResponseSchema } from '../../functions/handlers/entryHandlers';

describe('normalizeMood', () => {
    it('has 12 distinct moods', () => {
        expect(MOODS).toHaveLength(12);
        expect(new Set(MOODS).size).toBe(12);
    });
    it('passes list moods through', () => {
        for (const m of MOODS) expect(normalizeMood(m)).toBe(m);
    });
    it('matches case-insensitively and trims', () => {
        expect(normalizeMood('joyful')).toBe('Joyful');
        expect(normalizeMood('  ANXIOUS ')).toBe('Anxious');
    });
    it('maps synonyms', () => {
        expect(normalizeMood('Contemplative')).toBe('Reflective');
        expect(normalizeMood('pensive')).toBe('Reflective');
        expect(normalizeMood('Happy')).toBe('Joyful');
        expect(normalizeMood('Stressed')).toBe('Anxious');
        expect(normalizeMood('worried.')).toBe('Anxious');
        expect(normalizeMood('Exhausted')).toBe('Tired');
    });
    it('maps every synonym to a list mood and falls back for unknowns', () => {
        expect(normalizeMood('Zesty')).toBe(FALLBACK_MOOD);
        expect(normalizeMood('')).toBe(FALLBACK_MOOD);
        expect(normalizeMood(undefined)).toBe(FALLBACK_MOOD);
        expect(normalizeMood(42)).toBe(FALLBACK_MOOD);
        expect(MOODS).toContain(FALLBACK_MOOD);
    });
});

describe('analysis schema', () => {
    it('limits mood to the list', () => {
        const schema: any = buildAnalysisResponseSchema();
        expect(schema.properties.mood.enum).toEqual([...MOODS]);
        expect(schema.required).toContain('mood');
    });
});

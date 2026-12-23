import { describe, it, expect } from 'vitest';
import { supportsThinkingLevel, thinkingBudgetFor } from '../../functions/src/modelCapabilities';

describe('supportsThinkingLevel', () => {
    it.each([
        'gemini-3-flash-preview',
        'gemini-3.1-pro-preview',
        'gemini-3.8-flash',
        'gemini-4-argon',
        'gemini-10-flash',
        'models/gemini-4-argon',
        'Gemini-4-Argon',
    ])('is true for %s', (id) => {
        expect(supportsThinkingLevel(id)).toBe(true);
    });

    it.each([
        'gemini-2.5-flash',
        'gemini-2.0-flash',
        'gemini-1.5-pro',
        'gemini-2.5-flash-image',
        'gemini-3.1-flash-lite-image',
        'gemini-3-pro-image-preview',
        'gemini-2.5-flash-tts',
        'gemini-3.1-flash-live',
        'imagen-4.0-fast-generate-001',
        'gpt-4',
        'xgemini-3-flash',
        '',
    ])('is false for %s', (id) => {
        expect(supportsThinkingLevel(id)).toBe(false);
    });

    it('is false for non-strings', () => {
        expect(supportsThinkingLevel(undefined)).toBe(false);
        expect(supportsThinkingLevel(null)).toBe(false);
    });
});

describe('thinkingBudgetFor', () => {
    it.each([
        ['minimal', 1024],
        ['low', 1024],
        ['medium', 4096],
        ['high', 8192],
        ['HIGH', 8192],
        [' Low ', 1024],
        ['unknown', 4096],
        ['', 4096],
        [null, 4096],
        [undefined, 4096],
        ['constructor', 4096],
    ])('maps %j to %d', (level, budget) => {
        expect(thinkingBudgetFor(level)).toBe(budget);
    });
});

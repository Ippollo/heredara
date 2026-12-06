import { describe, it, expect } from 'vitest';
import {
    isUsableEntry,
    isProfileRelevantChange,
    decideProfileRefresh,
    isDebounced,
    MAX_PROFILE_AGE_MS,
    DEBOUNCE_MS,
} from '../../functions/handlers/profileRefreshRules';

const text = 'I walked along the river with my father and we talked for hours.';
const done = (over: Record<string, any> = {}) => ({
    title: 'River Walk',
    summary: 'A walk.',
    mood: 'Calm',
    tags: ['walk'],
    transcription: text,
    createdAt: 1,
    isProcessing: false,
    ...over,
});
const processing = done({ title: 'Analyzing...', mood: '...', isProcessing: true });

describe('isUsableEntry', () => {
    it('accepts a finished entry with real text', () => {
        expect(isUsableEntry(done())).toBe(true);
    });
    it('excludes processing, failed, encrypted and too-short entries', () => {
        expect(isUsableEntry(processing)).toBe(false);
        expect(isUsableEntry(done({ processingStatus: 'failed' }))).toBe(false);
        expect(isUsableEntry(done({ isEncrypted: true }))).toBe(false);
        expect(isUsableEntry(done({ cipherText: 'abc' }))).toBe(false);
        expect(isUsableEntry(done({ transcription: 'short' }))).toBe(false);
        expect(isUsableEntry(undefined)).toBe(false);
    });
});

describe('isProfileRelevantChange', () => {
    it('skips while the entry is still processing', () => {
        expect(isProfileRelevantChange(undefined, processing)).toBe(false);
        expect(isProfileRelevantChange(processing, { ...processing, transcription: text })).toBe(
            false
        );
    });
    it('runs on the processing -> done transition', () => {
        expect(isProfileRelevantChange(processing, done())).toBe(true);
    });
    it('skips a metadata-only edit', () => {
        expect(
            isProfileRelevantChange(done(), done({ hasGeneratedImage: true, imageUrl: 'x' }))
        ).toBe(false);
        expect(isProfileRelevantChange(done(), done({ insights: ['new'], duration: 9 }))).toBe(
            false
        );
    });
    it('runs when a profile field changes', () => {
        expect(isProfileRelevantChange(done(), done({ title: 'New title' }))).toBe(true);
        expect(isProfileRelevantChange(done(), done({ tags: ['a', 'b'] }))).toBe(true);
    });
    it('counts the delete of an analysed entry', () => {
        expect(isProfileRelevantChange(done(), undefined)).toBe(true);
    });
    it('ignores a delete of an entry that was never usable', () => {
        expect(isProfileRelevantChange(processing, undefined)).toBe(false);
        expect(isProfileRelevantChange(done({ processingStatus: 'failed' }), undefined)).toBe(
            false
        );
    });
    it('ignores edits to failed entries', () => {
        const failed = done({ processingStatus: 'failed' });
        expect(isProfileRelevantChange(failed, { ...failed, title: 'x' })).toBe(false);
    });
});

describe('decideProfileRefresh', () => {
    const now = 10 * MAX_PROFILE_AGE_MS;
    const fresh = { entryCount: 10, lastAnalyzedAt: now - 1000 };

    it('skips with fewer than 3 usable entries', () => {
        expect(decideProfileRefresh(2, undefined, now)).toEqual({
            run: false,
            reason: 'too-few-entries',
        });
    });
    it('runs when there is no profile', () => {
        expect(decideProfileRefresh(3, undefined, now)).toEqual({
            run: true,
            reason: 'no-profile',
        });
    });
    it('skips when the count differs by less than 2 and the profile is fresh', () => {
        expect(decideProfileRefresh(11, fresh, now).run).toBe(false);
        expect(decideProfileRefresh(10, fresh, now).run).toBe(false);
    });
    it('runs when the count differs by 2 or more, up or down', () => {
        expect(decideProfileRefresh(12, fresh, now).reason).toBe('count-changed');
        expect(decideProfileRefresh(8, fresh, now).run).toBe(true);
    });
    it('runs when the profile is over 24 hours old', () => {
        const old = { entryCount: 10, lastAnalyzedAt: now - MAX_PROFILE_AGE_MS - 1 };
        expect(decideProfileRefresh(10, old, now)).toEqual({ run: true, reason: 'stale' });
        const edge = { entryCount: 10, lastAnalyzedAt: now - MAX_PROFILE_AGE_MS };
        expect(decideProfileRefresh(10, edge, now).run).toBe(false);
    });
});

describe('isDebounced', () => {
    it('is true inside the 5 minute window only', () => {
        const now = 1_000_000_000;
        expect(isDebounced({ lastAnalyzedAt: now - DEBOUNCE_MS + 1 }, now)).toBe(true);
        expect(isDebounced({ lastAnalyzedAt: now - DEBOUNCE_MS }, now)).toBe(false);
        expect(isDebounced(undefined, now)).toBe(false);
    });
});

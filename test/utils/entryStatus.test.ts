import { describe, it, expect } from 'vitest';
import { isAnalyzedEntry, isFailedEntry } from '../../services/utils';
import type { JournalEntry } from '../../types';

const base: JournalEntry = {
    id: '1',
    createdAt: 1,
    transcription: 'x',
    title: 't',
    mood: 'Calm',
    tags: [],
    insights: [],
    isProcessing: false,
};

describe('entry status helpers', () => {
    it('counts only entries with a real analysis', () => {
        const entries: JournalEntry[] = [
            base,
            { ...base, id: '2', processingStatus: 'failed' },
            { ...base, id: '3', isProcessing: true },
            { ...base, id: '4', unreadable: true },
            { ...base, id: '5', processingStatus: null },
        ];
        expect(entries.filter(isAnalyzedEntry).map((e) => e.id)).toEqual(['1', '5']);
    });

    it('detects failed entries', () => {
        expect(isFailedEntry({ ...base, processingStatus: 'failed' })).toBe(true);
        expect(isFailedEntry({ ...base, processingStatus: null })).toBe(false);
        expect(isFailedEntry(base)).toBe(false);
    });

    it('mood stats built from analyzed entries never include a failed entry', () => {
        const entries: JournalEntry[] = [
            base,
            { ...base, id: '2', mood: '', processingStatus: 'failed' },
        ];
        const moods = entries.filter(isAnalyzedEntry).map((e) => e.mood);
        expect(moods).toEqual(['Calm']);
    });
});

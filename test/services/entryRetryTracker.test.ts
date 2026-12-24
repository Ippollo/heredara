import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { JournalEntry } from '../../types';

vi.mock('../../services/dbService', () => ({ saveEntry: vi.fn(), getEntryAudio: vi.fn() }));
vi.mock('../../services/geminiService', () => ({
    analyzeEntry: vi.fn(),
    transcribeEntry: vi.fn(),
    analyzeTranscript: vi.fn(),
}));

import { isRetryInFlight, subscribeToRetries, trackRetry } from '../../services/entryRetryTracker';
import { retryFailedEntry } from '../../services/entryProcessor';
import { saveEntry } from '../../services/dbService';
import { analyzeEntry } from '../../services/geminiService';

const entry = (id: string): JournalEntry => ({
    id,
    createdAt: 1,
    transcription: 'some text',
    title: '',
    mood: '',
    tags: [],
    insights: [],
    inputType: 'text',
    isProcessing: false,
    processingStatus: 'failed',
    processingError: 'x',
});

describe('entryRetryTracker', () => {
    beforeEach(() => vi.clearAllMocks());

    it('tells subscribers when a retry starts and ends, and forgets it after a failure', async () => {
        const seen: boolean[] = [];
        const unsubscribe = subscribeToRetries(() => seen.push(isRetryInFlight('a')));
        await expect(trackRetry('a', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
        expect(seen).toEqual([true, false]);
        expect(isRetryInFlight('a')).toBe(false);

        unsubscribe();
        await trackRetry('a', () => Promise.resolve(entry('a')));
        expect(seen).toHaveLength(2);
    });

    it('runs retries of different entries side by side', async () => {
        const starts = { a: vi.fn(), b: vi.fn() };
        const a = trackRetry('a', async () => (starts.a(), entry('a')));
        const b = trackRetry('b', async () => (starts.b(), entry('b')));
        expect([(await a).id, (await b).id]).toEqual(['a', 'b']);
        expect(starts.a).toHaveBeenCalledTimes(1);
        expect(starts.b).toHaveBeenCalledTimes(1);
    });

    it('two retries of one entry share one AI call and one save', async () => {
        vi.mocked(saveEntry).mockResolvedValue(undefined);
        vi.mocked(analyzeEntry).mockResolvedValue({
            transcription: 'some text',
            title: 'Done',
            summary: 's',
            mood: 'Calm',
            tags: [],
            insights: [],
        } as never);

        const first = retryFailedEntry(entry('a'));
        const second = retryFailedEntry(entry('a'));
        expect(second).toBe(first);
        expect((await second).title).toBe('Done');
        expect(analyzeEntry).toHaveBeenCalledTimes(1);
        expect(saveEntry).toHaveBeenCalledTimes(1);

        // Once it has ended, a new retry starts again.
        await retryFailedEntry(entry('a'));
        expect(analyzeEntry).toHaveBeenCalledTimes(2);
    });
});

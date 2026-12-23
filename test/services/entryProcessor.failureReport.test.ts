import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import * as Sentry from '@sentry/react';
import type { AiResponse, JournalEntry } from '../../types';
import { captured, reportsOf, SECRET } from '../utils/sentryCapture';

vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));
vi.mock('../../services/dbService', () => ({ saveEntry: vi.fn() }));
vi.mock('../../services/geminiService', () => ({
    analyzeEntry: vi.fn(),
    transcribeEntry: vi.fn(),
    analyzeTranscript: vi.fn(),
}));

import {
    processNewEntry,
    retryFailedEntry,
    clearPendingResults,
    SAVE_RETRY_DELAYS_MS,
} from '../../services/entryProcessor';
import { saveEntry } from '../../services/dbService';
import { analyzeEntry } from '../../services/geminiService';

const capture = Sentry.captureException as unknown as Mock;
const save = vi.mocked(saveEntry);

const saveError = () => Object.assign(new Error(SECRET), { code: 'unavailable' });

const analyzed: AiResponse = {
    transcription: SECRET,
    summary: SECRET,
    title: SECRET,
    mood: 'Calm',
    tags: [],
    insights: [],
};

let entries: JournalEntry[] = [];
const callbacks = {
    setEntries: (updater: (prev: JournalEntry[]) => JournalEntry[]) => {
        entries = updater(entries);
    },
    onProcessingComplete: vi.fn(),
};

/** Runs a promise through the save retry waits. */
async function throughRetries<T>(promise: Promise<T>): Promise<T> {
    for (const delay of SAVE_RETRY_DELAYS_MS) await vi.advanceTimersByTimeAsync(delay);
    return promise;
}

const messages = () => reportsOf(capture).map((r) => r.message);

describe('entryProcessor failure reports', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        save.mockReset();
        clearPendingResults();
        entries = [];
        vi.useFakeTimers();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('reports the first save failing', async () => {
        save.mockRejectedValueOnce(saveError()).mockResolvedValue(undefined);
        vi.mocked(analyzeEntry).mockResolvedValue(analyzed);

        await throughRetries(processNewEntry(SECRET, 0, callbacks));

        expect(messages()).toEqual(['Save failed: initialSave (unavailable)']);
        expect(captured(capture)).not.toContain(SECRET);
    });

    it('leaves an AI failure to geminiService and reports only the failed state not storing', async () => {
        save.mockResolvedValueOnce(undefined).mockRejectedValue(saveError());
        vi.mocked(analyzeEntry).mockRejectedValue(new Error(SECRET));

        await throughRetries(processNewEntry(SECRET, 0, callbacks));

        expect(messages()).toEqual(['Save failed: failedState (unavailable)']);
        expect(captured(capture)).not.toContain(SECRET);
    });

    it('reports the final save failing, and again when Try again cannot save', async () => {
        save.mockResolvedValueOnce(undefined).mockRejectedValue(saveError());
        vi.mocked(analyzeEntry).mockResolvedValue(analyzed);

        await throughRetries(processNewEntry(SECRET, 0, callbacks));
        expect(messages()).toEqual(['Save failed: finalSave (unavailable)']);

        const retried = expect(retryFailedEntry(entries[0])).rejects.toThrow(SECRET);
        await throughRetries(retried);

        expect(messages()).toHaveLength(2);
        expect(reportsOf(capture)[1].extra.retry).toBe(true);
        expect(captured(capture)).not.toContain(SECRET);
    });
});

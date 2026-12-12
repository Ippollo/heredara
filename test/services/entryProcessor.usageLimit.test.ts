/**
 * At a usage cap the recording and the transcript are never lost: the entry ends in the
 * existing failed state with Try again, and its error text is the limit message.
 */
process.env.TZ = 'America/New_York';

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { JournalEntry } from '../../types';

vi.mock('../../services/dbService', () => ({
    saveEntry: vi.fn(),
    getEntryAudio: vi.fn(),
}));
vi.mock('../../services/geminiService', () => ({
    analyzeEntry: vi.fn(),
    transcribeEntry: vi.fn(),
    analyzeTranscript: vi.fn(),
}));

import {
    processNewEntry,
    retryFailedEntry,
    ANALYSIS_FAILED_MESSAGE,
} from '../../services/entryProcessor';
import { saveEntry } from '../../services/dbService';
import { analyzeEntry, analyzeTranscript, transcribeEntry } from '../../services/geminiService';

const capError = (group: string, cap: number) =>
    Object.assign(new Error('server text'), {
        code: 'functions/resource-exhausted',
        details: { group, cap, period: 'day', resetsAt: '2099-01-01T00:00:00.000Z' },
    });

const makeCallbacks = () => {
    let entries: JournalEntry[] = [];
    return {
        get entries() {
            return entries;
        },
        callbacks: {
            setEntries: (updater: (prev: JournalEntry[]) => JournalEntry[]) => {
                entries = updater(entries);
            },
            onProcessingComplete: vi.fn(),
        },
    };
};
const savedDocs = () => vi.mocked(saveEntry).mock.calls.map((c) => c[0]);

describe('entry pipeline at a usage cap', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.mocked(saveEntry).mockResolvedValue(undefined);
    });
    afterEach(() => vi.restoreAllMocks());

    it('saves the recording first, then fails with the limit message when transcription is capped', async () => {
        vi.mocked(transcribeEntry).mockRejectedValue(capError('transcribe', 10));
        const state = makeCallbacks();
        const audio = new Blob(['audio'], { type: 'audio/webm' });

        const id = await processNewEntry(audio, 12, state.callbacks);

        // The first save carried the audio, before anything was transcribed.
        expect(savedDocs()[0].audioBlob).toBe(audio);
        const last = savedDocs().at(-1)!;
        expect(last.id).toBe(id);
        expect(last.processingStatus).toBe('failed');
        expect(last.isProcessing).toBe(false);
        expect(last.processingError).toContain(
            "You've reached today's limit for transcriptions (10)"
        );
        expect(last.processingError).toContain('Tap Try again');
        expect(last.processingError).not.toBe(ANALYSIS_FAILED_MESSAGE);
        expect(analyzeTranscript).not.toHaveBeenCalled();
        expect(state.entries.find((e) => e.id === id)!.processingStatus).toBe('failed');
        expect(state.callbacks.onProcessingComplete).toHaveBeenCalledTimes(1);
    });

    it('sends the audio with the failed write when the first save failed too', async () => {
        vi.mocked(transcribeEntry).mockRejectedValue(capError('transcribe', 10));
        vi.mocked(saveEntry).mockRejectedValueOnce(new Error('offline'));
        const audio = new Blob(['audio']);

        await processNewEntry(audio, 5, makeCallbacks().callbacks);

        const last = savedDocs().at(-1)!;
        expect(last.processingStatus).toBe('failed');
        expect(last.audioBlob).toBe(audio);
    });

    it('keeps the transcript when analysis is capped after transcription', async () => {
        vi.mocked(transcribeEntry).mockResolvedValue('I walked along the river.');
        // The analysis step wraps the error, as geminiService does, and keeps the cause.
        vi.mocked(analyzeTranscript).mockRejectedValue(
            new Error('Entry analysis failed: server text', { cause: capError('analyze', 20) })
        );
        const state = makeCallbacks();

        const id = await processNewEntry(new Blob(['audio']), 9, state.callbacks);

        const last = savedDocs().at(-1)!;
        expect(last.processingStatus).toBe('failed');
        expect(last.transcription).toBe('I walked along the river.');
        expect(last.processingError).toContain("today's limit for entry analyses (20)");
        expect(last.processingError).toContain('Your transcript is saved');
        expect(state.entries.find((e) => e.id === id)!.transcription).toBe(
            'I walked along the river.'
        );
    });

    it('keeps the typed text of a text entry at the analysis cap', async () => {
        vi.mocked(analyzeEntry).mockRejectedValue(
            new Error('Entry analysis failed: x', { cause: capError('analyze', 20) })
        );

        await processNewEntry('My own words', 0, makeCallbacks().callbacks);

        const last = savedDocs().at(-1)!;
        expect(last.processingStatus).toBe('failed');
        expect(last.transcription).toBe('My own words');
        expect(last.processingError).toContain("today's limit for entry analyses (20)");
    });

    it('keeps the usual message when the usage check itself failed', async () => {
        vi.mocked(transcribeEntry).mockRejectedValue(
            Object.assign(new Error('Try again in a moment.'), { code: 'functions/unavailable' })
        );

        await processNewEntry(new Blob(['audio']), 3, makeCallbacks().callbacks);

        expect(savedDocs().at(-1)!.processingError).toBe(ANALYSIS_FAILED_MESSAGE);
    });

    it('keeps the recording and shows the waitlist message when the user is waitlisted', async () => {
        vi.mocked(transcribeEntry).mockRejectedValue(
            Object.assign(new Error('server text'), {
                code: 'functions/permission-denied',
                details: { reason: 'ai-waitlist' },
            })
        );
        const state = makeCallbacks();
        const audio = new Blob(['audio'], { type: 'audio/webm' });

        const id = await processNewEntry(audio, 12, state.callbacks);

        expect(savedDocs()[0].audioBlob).toBe(audio);
        const last = savedDocs().at(-1)!;
        expect(last.id).toBe(id);
        expect(last.processingStatus).toBe('failed');
        expect(last.processingError).toContain("You're on the waitlist");
        expect(last.processingError).toContain('Your entry is saved');
        expect(last.processingError).toContain('Tap Try again');
        expect(analyzeTranscript).not.toHaveBeenCalled();
    });

    it('Try again at the cap throws the limit error and changes nothing stored', async () => {
        vi.mocked(analyzeTranscript).mockRejectedValue(
            new Error('Entry analysis failed: x', { cause: capError('analyze', 20) })
        );
        const failed = {
            id: 'e1',
            createdAt: 1,
            duration: 5,
            transcription: 'Kept words',
            title: '',
            mood: '',
            tags: [],
            insights: [],
            isProcessing: false,
            processingStatus: 'failed',
            inputType: 'audio',
        } as unknown as JournalEntry;

        await expect(retryFailedEntry(failed)).rejects.toThrow();
        expect(saveEntry).not.toHaveBeenCalled();
        expect(transcribeEntry).not.toHaveBeenCalled();
    });
});

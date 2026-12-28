import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { AiResponse, JournalEntry, TranscriptAnalysis } from '../../types';

vi.mock('../../services/dbService', () => ({
    saveEntry: vi.fn(),
    getEntryAudio: vi.fn(),
}));

vi.mock('../../services/geminiService', () => ({
    analyzeEntry: vi.fn(),
    transcribeEntry: vi.fn(),
    analyzeTranscript: vi.fn(),
}));

import { isActivityInProgress } from '../../services/activityTracker';
import {
    processNewEntry,
    retryFailedEntry,
    reanalyzeEntry,
    toFailedEntry,
    saveWithRetry,
    clearPendingResults,
    ANALYSIS_FAILED_MESSAGE,
    SAVE_FAILED_MESSAGE,
    TRANSCRIPT_KEPT_MESSAGE,
} from '../../services/entryProcessor';
import { saveEntry, getEntryAudio } from '../../services/dbService';
import { analyzeEntry, analyzeTranscript, transcribeEntry } from '../../services/geminiService';
import {
    beginSession,
    createMemoryBackend,
    expectEntrySave,
    setRecordingSessionBackend,
} from '../../services/recordingSessionStore';

const aiResult: AiResponse = {
    transcription: 'I walked along the river.',
    summary: 'A walk.',
    title: 'River Walk',
    mood: 'Calm',
    tags: ['walk'],
    insights: [],
};
const { transcription: spokenWords, ...analysisResult } = aiResult;
const analysis: TranscriptAnalysis = analysisResult;

function makeCallbacks() {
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
}

/** A promise with its resolve and reject handed out. */
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (err: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const notFound = () => Object.assign(new Error('not found'), { code: 'functions/not-found' });

/** All documents written, in order. */
const savedDocs = () => vi.mocked(saveEntry).mock.calls.map((c) => c[0]);

describe('entryProcessor recording backup', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        setRecordingSessionBackend(undefined);
        vi.restoreAllMocks();
    });

    it('notes the entry id on the backup session before the first save', async () => {
        const backend = createMemoryBackend();
        setRecordingSessionBackend(backend);
        await beginSession({ id: 's1', uid: 'user-a', mimeType: 'audio/webm', startedAt: 1 });
        const audio = new Blob(['audio'], { type: 'audio/webm' });
        expectEntrySave(audio, 's1');

        let idAtFirstSave: string | undefined;
        vi.mocked(saveEntry).mockImplementation(async () => {
            idAtFirstSave ??= (await backend.getSession('s1'))?.entryId;
        });
        vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
        vi.mocked(analyzeTranscript).mockResolvedValue(analysis);

        const id = await processNewEntry(audio, 5, makeCallbacks().callbacks);

        expect(idAtFirstSave).toBe(id);
        expect((await backend.getSession('s1'))?.entryId).toBe(id);
    });
});

describe('entryProcessor recordings in two steps', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.mocked(saveEntry).mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('starts transcription only after the first save (the upload) finished', async () => {
        const firstSave = deferred<void>();
        vi.mocked(saveEntry).mockReturnValueOnce(firstSave.promise);
        vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
        vi.mocked(analyzeTranscript).mockResolvedValue(analysis);
        const audio = new Blob(['audio'], { type: 'audio/webm' });

        const pending = processNewEntry(audio, 5, makeCallbacks().callbacks);
        await flush();
        expect(saveEntry).toHaveBeenCalledTimes(1);
        expect(savedDocs()[0].audioBlob).toBe(audio);
        expect(transcribeEntry).not.toHaveBeenCalled();

        firstSave.resolve();
        const id = await pending;

        // Only the entry id goes to the server: no audio in the request.
        expect(transcribeEntry).toHaveBeenCalledWith(id);
        expect(analyzeTranscript).toHaveBeenCalledWith(spokenWords, undefined);
        expect(analyzeEntry).not.toHaveBeenCalled();
    });

    it('counts as activity from start to finish, so the app does not reload in between', async () => {
        const analysisCall = deferred<TranscriptAnalysis>();
        vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
        vi.mocked(analyzeTranscript).mockReturnValue(analysisCall.promise);
        const audio = new Blob(['audio'], { type: 'audio/webm' });

        expect(isActivityInProgress()).toBe(false);
        const pending = processNewEntry(audio, 5, makeCallbacks().callbacks);
        expect(isActivityInProgress()).toBe(true);
        await flush();
        expect(analyzeTranscript).toHaveBeenCalled();
        expect(isActivityInProgress()).toBe(true);

        analysisCall.resolve(analysis);
        await pending;
        expect(isActivityInProgress()).toBe(false);
    });

    it('shows and saves the transcript before the analysis completes', async () => {
        const analysisCall = deferred<TranscriptAnalysis>();
        vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
        vi.mocked(analyzeTranscript).mockReturnValue(analysisCall.promise);
        const state = makeCallbacks();

        const pending = processNewEntry(new Blob(['a']), 5, state.callbacks, {
            promptText: 'A walk?',
        });
        await flush();

        const shown = state.entries[0];
        expect(shown.transcription).toBe(spokenWords);
        expect(shown.isProcessing).toBe(true);
        expect(shown.processingStage).toBe('reflecting');
        // Stored while still processing, without the audio (already uploaded)
        const transcriptDoc = savedDocs()[1];
        expect(transcriptDoc).toMatchObject({ transcription: spokenWords, isProcessing: true });
        expect(transcriptDoc.audioBlob).toBeUndefined();
        expect(analyzeTranscript).toHaveBeenCalledWith(spokenWords, 'A walk?');

        analysisCall.resolve(analysis);
        const id = await pending;

        const done = state.entries.find((e) => e.id === id)!;
        expect(done).toMatchObject({
            transcription: spokenWords,
            title: 'River Walk',
            isProcessing: false,
            processingStatus: null,
        });
        expect(savedDocs().at(-1)).toMatchObject({ title: 'River Walk', isProcessing: false });
    });

    it('keeps the transcript with a failed state when the analysis fails, and Try again only re-runs the analysis', async () => {
        vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
        vi.mocked(analyzeTranscript).mockRejectedValueOnce(new Error('cut off'));
        const state = makeCallbacks();

        const id = await processNewEntry(new Blob(['a']), 5, state.callbacks);

        const failedDoc = savedDocs().at(-1)!;
        expect(failedDoc).toMatchObject({
            id,
            transcription: spokenWords,
            title: '',
            mood: '',
            isProcessing: false,
            processingStatus: 'failed',
            processingError: TRANSCRIPT_KEPT_MESSAGE,
        });
        expect(failedDoc.audioBlob).toBeUndefined();
        const shown = state.entries.find((e) => e.id === id)!;
        expect(shown.transcription).toBe(spokenWords);
        expect(shown.processingStatus).toBe('failed');

        // Try again
        vi.mocked(transcribeEntry).mockClear();
        vi.mocked(analyzeTranscript).mockResolvedValue(analysis);
        const result = await retryFailedEntry(shown);

        expect(transcribeEntry).not.toHaveBeenCalled();
        expect(analyzeTranscript).toHaveBeenLastCalledWith(spokenWords, undefined);
        expect(result).toMatchObject({
            transcription: spokenWords,
            title: 'River Walk',
            processingStatus: null,
        });
        expect(savedDocs().at(-1)).toMatchObject({ title: 'River Walk', processingStatus: null });
    });
});

describe('entryProcessor failure handling', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.mocked(saveEntry).mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('writes a failed state, never a fake entry, when transcription fails for a recording', async () => {
        vi.mocked(transcribeEntry).mockRejectedValue(new Error('boom'));
        const state = makeCallbacks();
        const audio = new Blob(['audio'], { type: 'audio/webm' });

        const id = await processNewEntry(audio, 12, state.callbacks);

        const last = savedDocs().at(-1)!;
        expect(last.id).toBe(id);
        expect(last.isProcessing).toBe(false);
        expect(last.processingStatus).toBe('failed');
        expect(last.processingError).toBe(ANALYSIS_FAILED_MESSAGE);
        // No placeholder or made-up values
        expect(last.title).toBe('');
        expect(last.mood).toBe('');
        expect(last.transcription).toBe('');
        expect(JSON.stringify(savedDocs())).not.toMatch(/Error Entry|Analysis Failed|"Error"/);
        expect(last.audioBlob).toBeUndefined(); // already stored by the first save
        expect(analyzeTranscript).not.toHaveBeenCalled();

        const shown = state.entries.find((e) => e.id === id)!;
        expect(shown.processingStatus).toBe('failed');
        expect(shown.isProcessing).toBe(false);
        expect(state.callbacks.onProcessingComplete).toHaveBeenCalledTimes(1);
    });

    it('keeps the typed text of a text entry when analysis fails', async () => {
        vi.mocked(analyzeEntry).mockRejectedValue(new Error('down'));
        const state = makeCallbacks();

        await processNewEntry('My own words about today', 0, state.callbacks);

        const last = savedDocs().at(-1)!;
        expect(last.processingStatus).toBe('failed');
        expect(last.transcription).toBe('My own words about today');
    });

    it('sends the audio with the failed write when the first save failed', async () => {
        vi.mocked(transcribeEntry).mockRejectedValue(notFound());
        vi.mocked(saveEntry).mockRejectedValueOnce(new Error('offline'));
        const state = makeCallbacks();
        const audio = new Blob(['audio'], { type: 'audio/webm' });

        await processNewEntry(audio, 5, state.callbacks);

        const last = savedDocs().at(-1)!;
        expect(last.processingStatus).toBe('failed');
        expect(last.audioBlob).toBe(audio);
    });

    it('does not resend the audio once the server has read it, even if the first save failed', async () => {
        vi.mocked(saveEntry).mockRejectedValueOnce(new Error('database write timed out'));
        vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
        vi.mocked(analyzeTranscript).mockResolvedValue(analysis);

        await processNewEntry(new Blob(['audio']), 5, makeCallbacks().callbacks);

        expect(savedDocs().at(-1)!.audioBlob).toBeUndefined();
        expect(savedDocs().at(-1)!.title).toBe('River Walk');
    });

    it('reports the new entry id before analysis finishes, and it is the id returned', async () => {
        const transcribing = deferred<string>();
        vi.mocked(transcribeEntry).mockReturnValue(transcribing.promise);
        vi.mocked(analyzeTranscript).mockResolvedValue(analysis);
        const state = makeCallbacks();
        const onCreated = vi.fn();

        const pending = processNewEntry(new Blob(['a']), 5, state.callbacks, { onCreated });

        expect(onCreated).toHaveBeenCalledTimes(1);
        const [createdId] = onCreated.mock.calls[0];
        // The placeholder is already in the list under that id, still processing.
        expect(state.entries.find((e) => e.id === createdId)?.isProcessing).toBe(true);

        transcribing.resolve(spokenWords);
        expect(await pending).toBe(createdId);
        expect(state.entries.find((e) => e.id === createdId)?.isProcessing).toBe(false);
    });

    it('saves a good analysis normally', async () => {
        vi.mocked(analyzeEntry).mockResolvedValue(aiResult);
        const state = makeCallbacks();

        const id = await processNewEntry('text', 0, state.callbacks);

        expect(analyzeEntry).toHaveBeenCalledWith('text', undefined);
        expect(transcribeEntry).not.toHaveBeenCalled();
        const last = savedDocs().at(-1)!;
        expect(last.title).toBe('River Walk');
        expect(last.processingStatus).toBeNull();
        expect(state.entries.find((e) => e.id === id)!.title).toBe('River Walk');
    });

    describe('final save failing after a good analysis', () => {
        it('retries the save and succeeds without showing Analysis Failed', async () => {
            vi.useFakeTimers();
            vi.mocked(analyzeEntry).mockResolvedValue(aiResult);
            // initial save ok, then final save fails twice and succeeds on the third try
            vi.mocked(saveEntry)
                .mockResolvedValueOnce(undefined)
                .mockRejectedValueOnce(new Error('timeout'))
                .mockRejectedValueOnce(new Error('timeout'))
                .mockResolvedValueOnce(undefined);
            const state = makeCallbacks();

            const promise = processNewEntry('text', 0, state.callbacks);
            await vi.advanceTimersByTimeAsync(10000);
            const id = await promise;

            expect(saveEntry).toHaveBeenCalledTimes(4);
            expect(analyzeEntry).toHaveBeenCalledTimes(1);
            const shown = state.entries.find((e) => e.id === id)!;
            expect(shown.title).toBe('River Walk');
            expect(shown.processingStatus).toBeNull();
        });

        it('keeps the result retryable when every attempt fails, and Try again does not re-run AI', async () => {
            vi.useFakeTimers();
            vi.mocked(analyzeEntry).mockResolvedValue(aiResult);
            vi.mocked(saveEntry)
                .mockResolvedValueOnce(undefined) // initial save
                .mockRejectedValue(new Error('timeout')); // final save, all attempts
            const state = makeCallbacks();

            const promise = processNewEntry('text', 0, state.callbacks);
            await vi.advanceTimersByTimeAsync(10000);
            const id = await promise;

            const shown = state.entries.find((e) => e.id === id)!;
            expect(shown.processingStatus).toBe('failed');
            expect(shown.processingError).toBe(SAVE_FAILED_MESSAGE);
            expect(shown.processingError).not.toMatch(/Analysis Failed/i);
            // The AI result is kept in memory
            expect(shown.title).toBe('River Walk');
            expect(shown.transcription).toBe('I walked along the river.');

            // Try again: the connection is back; the kept result is saved, no new AI call
            vi.mocked(saveEntry).mockReset();
            vi.mocked(saveEntry).mockResolvedValue(undefined);
            const result = await retryFailedEntry(shown);

            expect(analyzeEntry).toHaveBeenCalledTimes(1);
            expect(saveEntry).toHaveBeenCalledTimes(1);
            expect(result.title).toBe('River Walk');
            expect(result.processingStatus).toBeNull();
            expect(result.processingError).toBeNull();
        });

        it('forgets the kept result after clearPendingResults (sign-out), so Try again re-runs AI', async () => {
            vi.useFakeTimers();
            vi.mocked(analyzeEntry).mockResolvedValue(aiResult);
            vi.mocked(saveEntry)
                .mockResolvedValueOnce(undefined)
                .mockRejectedValue(new Error('timeout'));
            const state = makeCallbacks();
            const promise = processNewEntry('text', 0, state.callbacks);
            await vi.advanceTimersByTimeAsync(10000);
            const id = await promise;
            const shown = state.entries.find((e) => e.id === id)!;

            clearPendingResults();

            vi.mocked(saveEntry).mockReset();
            vi.mocked(saveEntry).mockResolvedValue(undefined);
            await retryFailedEntry(shown);
            expect(analyzeEntry).toHaveBeenCalledTimes(2);
        });
    });

    describe('toFailedEntry (stuck processing documents)', () => {
        const stuck: JournalEntry = {
            id: 's',
            createdAt: 1,
            transcription: 'Transcribing...',
            title: 'Analyzing...',
            mood: '...',
            tags: [],
            insights: [],
            isProcessing: true,
        };

        it('clears only the placeholders and marks the entry failed', () => {
            const failed = toFailedEntry(stuck, 'Interrupted');
            expect(failed).toMatchObject({
                isProcessing: false,
                processingStatus: 'failed',
                processingError: 'Interrupted',
                title: '',
                mood: '',
                transcription: '',
            });
        });

        it('does not overwrite content the stuck document already has', () => {
            const withContent = {
                ...stuck,
                title: 'My real title',
                mood: 'Calm',
                transcription: 'Real words',
                summary: 'Real summary',
            };
            const failed = toFailedEntry(withContent, 'Interrupted');
            expect(failed).toMatchObject({
                title: 'My real title',
                mood: 'Calm',
                transcription: 'Real words',
                summary: 'Real summary',
                processingStatus: 'failed',
            });
        });
    });

    describe('saveWithRetry', () => {
        it('throws the last error after the attempts are used up', async () => {
            vi.useFakeTimers();
            vi.mocked(saveEntry).mockRejectedValue(new Error('nope'));
            const entry = { id: 'x' } as JournalEntry;

            const assertion = expect(saveWithRetry(entry)).rejects.toThrow('nope');
            await vi.advanceTimersByTimeAsync(10000);
            await assertion;
            expect(saveEntry).toHaveBeenCalledTimes(3);
        });
    });

    describe('retryFailedEntry', () => {
        const failedAudio: JournalEntry = {
            id: 'e1',
            createdAt: 1,
            transcription: '',
            title: '',
            mood: '',
            tags: [],
            insights: [],
            isProcessing: false,
            processingStatus: 'failed',
            processingError: ANALYSIS_FAILED_MESSAGE,
            inputType: 'audio',
        };

        it('transcribes the stored recording, then analyzes it, and clears the failed state', async () => {
            vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
            vi.mocked(analyzeTranscript).mockResolvedValue(analysis);

            const result = await retryFailedEntry(failedAudio);

            expect(transcribeEntry).toHaveBeenCalledWith('e1');
            expect(analyzeTranscript).toHaveBeenCalledWith(spokenWords, undefined);
            expect(getEntryAudio).not.toHaveBeenCalled(); // nothing downloaded to the device
            expect(result.title).toBe('River Walk');
            expect(result.transcription).toBe(spokenWords);
            expect(result.processingStatus).toBeNull();
            const written = savedDocs().at(-1)!;
            expect(written.processingStatus).toBeNull();
            expect(written.processingError).toBeNull();
            expect(written.audioBlob).toBeUndefined(); // already stored
        });

        it('saves a new transcript before the analysis, so a second failure keeps it', async () => {
            vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
            vi.mocked(analyzeTranscript).mockRejectedValue(new Error('still down'));
            const onTranscript = vi.fn();

            await expect(retryFailedEntry(failedAudio, { onTranscript })).rejects.toThrow(
                'still down'
            );

            expect(savedDocs()).toHaveLength(1);
            expect(savedDocs()[0]).toMatchObject({
                transcription: spokenWords,
                processingStatus: 'failed',
                processingError: TRANSCRIPT_KEPT_MESSAGE,
            });
            expect(onTranscript).toHaveBeenCalledWith(
                expect.objectContaining({ transcription: spokenWords, processingStatus: 'failed' })
            );
        });

        it('uploads a recording still only in memory before transcribing it', async () => {
            const audio = new Blob(['a'], { type: 'audio/webm' });
            vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
            vi.mocked(analyzeTranscript).mockResolvedValue(analysis);

            const result = await retryFailedEntry({ ...failedAudio, audioBlob: audio });

            expect(savedDocs()[0].audioBlob).toBe(audio);
            expect(vi.mocked(saveEntry).mock.invocationCallOrder[0]).toBeLessThan(
                vi.mocked(transcribeEntry).mock.invocationCallOrder[0]
            );
            expect(savedDocs().at(-1)!.audioBlob).toBeUndefined();
            expect(result.audioBlob).toBeUndefined();
        });

        it('keeps the failed state (writes nothing) when transcription fails again', async () => {
            vi.mocked(transcribeEntry).mockRejectedValue(new Error('still down'));

            await expect(retryFailedEntry(failedAudio)).rejects.toThrow('still down');
            expect(saveEntry).not.toHaveBeenCalled();
        });

        it('fails clearly when the saved recording cannot be found', async () => {
            vi.mocked(transcribeEntry).mockRejectedValue(notFound());

            await expect(retryFailedEntry(failedAudio)).rejects.toThrow(/recording/);
            expect(analyzeTranscript).not.toHaveBeenCalled();
            expect(saveEntry).not.toHaveBeenCalled();
        });

        it('re-analyzes a text entry from its saved text', async () => {
            vi.mocked(analyzeEntry).mockResolvedValue(aiResult);
            const text: JournalEntry = {
                ...failedAudio,
                id: 'e2',
                inputType: 'text',
                transcription: 'Words I typed',
            };

            await retryFailedEntry(text);

            expect(analyzeEntry).toHaveBeenCalledWith('Words I typed', undefined);
            expect(transcribeEntry).not.toHaveBeenCalled();
        });
    });

    describe('reanalyzeEntry', () => {
        const done: JournalEntry = {
            id: 'e3',
            createdAt: 1,
            transcription: 'Old transcript',
            title: 'Old',
            mood: 'Calm',
            tags: [],
            insights: [],
            isProcessing: false,
            inputType: 'audio',
            prompt: 'A walk?',
        };

        it('transcribes a recording again and analyzes it, without saving', async () => {
            vi.mocked(transcribeEntry).mockResolvedValue(spokenWords);
            vi.mocked(analyzeTranscript).mockResolvedValue(analysis);

            const result = await reanalyzeEntry(done);

            expect(transcribeEntry).toHaveBeenCalledWith('e3');
            expect(analyzeTranscript).toHaveBeenCalledWith(spokenWords, 'A walk?');
            expect(result).toMatchObject({ transcription: spokenWords, title: 'River Walk' });
            expect(saveEntry).not.toHaveBeenCalled();
        });

        it('keeps the transcript when the entry has no stored recording', async () => {
            vi.mocked(transcribeEntry).mockRejectedValue(notFound());
            vi.mocked(analyzeTranscript).mockResolvedValue(analysis);

            const result = await reanalyzeEntry(done);

            expect(analyzeTranscript).toHaveBeenCalledWith('Old transcript', 'A walk?');
            expect(result.transcription).toBe('Old transcript');
        });

        it('throws on any other transcription failure', async () => {
            vi.mocked(transcribeEntry).mockRejectedValue(new Error('down'));

            await expect(reanalyzeEntry(done)).rejects.toThrow('down');
            expect(analyzeTranscript).not.toHaveBeenCalled();
        });

        it('analyzes a text entry from its text', async () => {
            vi.mocked(analyzeEntry).mockResolvedValue(aiResult);

            await reanalyzeEntry({ ...done, inputType: 'text' });

            expect(analyzeEntry).toHaveBeenCalledWith('Old transcript', 'A walk?');
            expect(transcribeEntry).not.toHaveBeenCalled();
        });
    });
});

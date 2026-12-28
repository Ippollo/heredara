/**
 * entryProcessor.ts - Core entry processing logic extracted from JournalContext.
 *
 * Handles temp entry creation, AI analysis, and final save.
 * State updates are delegated back to the caller via callbacks.
 */

import { v4 as uuidv4 } from 'uuid';
import { AiResponse, JournalEntry, ProcessingStage } from '../types';
import { beginActivity } from './activityTracker';
import { saveEntry } from './dbService';
import { recordEntryIdForBlob } from './recordingSessionStore';
import { reportFailure } from './failureReport';
import { trackRetry } from './entryRetryTracker';
import {
    AI_WAITLIST_BASE_MESSAGE,
    getUsageLimitMessage,
    isAiWaitlistError,
    USAGE_UNAVAILABLE_MESSAGE,
} from './usageLimitMessage';

export interface ProcessEntryCallbacks {
    /** Set entries state (React state setter style) */
    setEntries: (updater: (prev: JournalEntry[]) => JournalEntry[]) => void;
    /** Called when processing completes (sets isProcessing = false) */
    onProcessingComplete: () => void;
}

/**
 * Creates a temporary placeholder entry while processing begins.
 */
function createTempEntry(
    tempId: string,
    input: Blob | string,
    duration: number,
    promptText?: string
): JournalEntry {
    const isAudio = input instanceof Blob;
    return {
        id: tempId,
        createdAt: Date.now(),
        duration,
        transcription: isAudio ? 'Transcribing...' : (input as string),
        title: 'Analyzing...',
        mood: '...',
        tags: [],
        insights: [],
        isProcessing: true,
        processingStage: 'saving',
        prompt: promptText,
        inputType: isAudio ? 'audio' : 'text',
    };
}

/**
 * Advances the processing stage for a specific entry.
 */
function updateStage(
    setEntries: ProcessEntryCallbacks['setEntries'],
    tempId: string,
    stage: ProcessingStage
) {
    setEntries((prev) => prev.map((e) => (e.id === tempId ? { ...e, processingStage: stage } : e)));
}

/** Waits before each save retry: 3 attempts in all. */
export const SAVE_RETRY_DELAYS_MS = [1000, 3000];

export const ANALYSIS_FAILED_MESSAGE =
    'The analysis did not finish. Your recording or text is saved. Tap Try again.';
export const TRANSCRIPT_KEPT_MESSAGE =
    'Your transcript is saved, but the rest of the analysis did not finish. Tap Try again.';
export const SAVE_FAILED_MESSAGE =
    'The analysis finished but the entry could not be saved. Check your connection and tap Try again.';

/**
 * The text for a failed entry. At a usage cap it is the limit message (with the reset time)
 * and a note that the entry is kept; the entry is saved either way, only the AI step waits.
 * A waitlist error gets the waitlist text the same way.
 * Any other failure, including a failed usage check, gets the plain fallback.
 */
export function failureMessage(error: unknown, fallback: string, hasTranscript = false): string {
    if (isAiWaitlistError(error)) {
        const saved = hasTranscript ? 'Your transcript is saved.' : 'Your entry is saved.';
        return `${AI_WAITLIST_BASE_MESSAGE} ${saved} Tap Try again once you're invited.`;
    }
    const limit = getUsageLimitMessage(error);
    if (!limit || limit === USAGE_UNAVAILABLE_MESSAGE) return fallback;
    const kept = hasTranscript ? 'Your transcript is saved.' : 'Your entry is saved.';
    return `${limit} ${kept} Tap Try again after it resets.`;
}

/** Analysis results held in memory when the final save failed, so Try again need not re-run AI. */
const pendingResults = new Map<string, JournalEntry>();

/** Drops held analysis results (and any audio with them). Called on sign-out. */
export function clearPendingResults(): void {
    pendingResults.clear();
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A save made by "Try again": reports a failure, then lets the caller handle it. */
async function saveOnRetry(entry: JournalEntry, action: string): Promise<void> {
    try {
        await saveWithRetry(entry);
    } catch (error) {
        reportFailure('Save', action, error, { retry: true });
        throw error;
    }
}

/** Saves an entry, retrying with backoff. Throws the last error if every attempt fails. */
export async function saveWithRetry(entry: JournalEntry): Promise<void> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= SAVE_RETRY_DELAYS_MS.length; attempt++) {
        try {
            await saveEntry(entry);
            return;
        } catch (err) {
            lastError = err;
            if (attempt < SAVE_RETRY_DELAYS_MS.length) await sleep(SAVE_RETRY_DELAYS_MS[attempt]);
        }
    }
    throw lastError;
}

function stripBlobs(entry: JournalEntry): JournalEntry {
    return { ...entry, audioBlob: undefined, snapshotBlob: undefined };
}

/** The entry with a real AI result applied and any failed state cleared. */
function applyAnalysis(base: JournalEntry, aiData: AiResponse): JournalEntry {
    return {
        ...base,
        transcription: aiData.transcription,
        summary: aiData.summary,
        title: aiData.title,
        mood: aiData.mood,
        tags: aiData.tags || [],
        insights: aiData.insights || [],
        isProcessing: false,
        processingStatus: null,
        processingError: null,
    };
}

/**
 * The failed state of an entry: what the user recorded or typed is kept, and the
 * placeholder title, mood and transcript are cleared. No made-up values.
 */
export function toFailedEntry(entry: JournalEntry, message: string): JournalEntry {
    return {
        ...entry,
        title: entry.title === 'Analyzing...' ? '' : entry.title,
        mood: entry.mood === '...' ? '' : entry.mood,
        transcription: entry.transcription === 'Transcribing...' ? '' : entry.transcription,
        isProcessing: false,
        processingStatus: 'failed',
        processingError: message,
    };
}

/** Whether a callable failed because the entry has no stored recording. */
function isRecordingNotFound(error: unknown): boolean {
    return (error as { code?: string } | null)?.code === 'functions/not-found';
}

/** Runs work on an entry as activity, so the app never locks or reloads in the middle. */
async function asActivity<T>(work: () => Promise<T>): Promise<T> {
    const end = beginActivity();
    try {
        return await work();
    } finally {
        end();
    }
}

type GeminiService = typeof import('./geminiService');

/** Transcribes the stored recording; a missing recording gets a clear message. */
async function transcribeStored(gemini: GeminiService, entryId: string): Promise<string> {
    try {
        return await gemini.transcribeEntry(entryId);
    } catch (error) {
        if (isRecordingNotFound(error)) {
            throw new Error('The saved recording could not be loaded.', { cause: error });
        }
        throw error;
    }
}

/**
 * Process a new journal entry: create temp entry, run AI analysis,
 * and persist the final result.
 *
 * A recording goes in two steps. The first save uploads the audio; only then is it
 * transcribed (the server reads it from Storage, so no audio is in the request). The
 * transcript is shown and saved at once, and the title, summary and insights follow.
 * If that second step fails, the transcript stays and Try again only re-runs it.
 * A text entry is analyzed in one step, alongside the first save.
 *
 * @returns The ID of the created entry
 */
export function processNewEntry(
    input: Blob | string,
    duration: number,
    callbacks: ProcessEntryCallbacks,
    options?: ProcessEntryOptions
): Promise<string> {
    return asActivity(() => runNewEntry(input, duration, callbacks, options));
}

interface ProcessEntryOptions {
    promptText?: string;
    /** Called with the new entry's id as soon as it exists, before analysis starts. */
    onCreated?: (id: string) => void;
}

async function runNewEntry(
    input: Blob | string,
    duration: number,
    callbacks: ProcessEntryCallbacks,
    options?: ProcessEntryOptions
): Promise<string> {
    const tempId = uuidv4();
    const isAudio = input instanceof Blob;
    const { promptText, onCreated } = options || {};
    const tempEntry = createTempEntry(tempId, input, duration, promptText);
    onCreated?.(tempId);

    callbacks.setEntries((prev) => [tempEntry, ...prev]);

    // Note the id on the recording backup before the first save, so recovery can tell
    // after a reload whether this entry already reached the database.
    if (isAudio) await recordEntryIdForBlob(input as Blob, tempId);

    // Whether the first save (which stores the audio) reached the database.
    let initialSaved = false;
    let initialSave: Promise<void> = Promise.resolve();
    // Whether the recording is known to be in Storage: the first save finished, or the
    // server read it for the transcript. Until then every write carries the audio.
    let audioStored = false;
    // The entry as far as it got: the placeholder, then the placeholder with its transcript.
    let current = tempEntry;
    let analyzed: JournalEntry;

    try {
        // Lazy-load geminiService to reduce main bundle size
        const gemini = await import('./geminiService');

        initialSave = saveEntry(
            isAudio ? { ...tempEntry, audioBlob: input as Blob } : tempEntry
        ).then(
            () => {
                initialSaved = true;
            },
            (err) => {
                console.warn('Initial save failed, proceeding with analysis', err);
                reportFailure('Save', 'initialSave', err);
            }
        );

        if (isAudio) {
            // The server reads the recording from Storage, so the upload must finish
            // first. If the first save failed, transcription is still tried: the upload
            // may have finished before the database write failed.
            await initialSave;
            audioStored = initialSaved;
            updateStage(callbacks.setEntries, tempId, 'analyzing');

            const transcription = await transcribeStored(gemini, tempId);
            audioStored = true;
            current = { ...tempEntry, transcription, processingStage: 'reflecting' };
            const withTranscript = current;
            callbacks.setEntries((prev) => prev.map((e) => (e.id === tempId ? withTranscript : e)));
            // Store the transcript now (still processing), so it survives a failed analysis
            // or a closed app. Waited for before the final save, so it cannot land after it.
            const transcriptSave = saveEntry(withTranscript).catch((err) =>
                console.warn('Saving the transcript failed; the next save carries it', err)
            );
            try {
                const analysis = await gemini.analyzeTranscript(transcription, promptText);
                analyzed = applyAnalysis(withTranscript, { ...analysis, transcription });
            } finally {
                await transcriptSave;
            }
        } else {
            updateStage(callbacks.setEntries, tempId, 'analyzing');
            // Text: the first save and the analysis are independent, so they run together.
            const [, aiData] = await Promise.all([
                initialSave,
                gemini.analyzeEntry(input as string, promptText),
            ]);
            analyzed = applyAnalysis(tempEntry, aiData);
        }
    } catch (error) {
        console.error('Analysis failed', error);
        await initialSave;
        // Write a real failed state, with the transcript when there is one. The audio is
        // already stored unless the first save failed, in which case it goes with this write.
        const hasTranscript = current !== tempEntry;
        const failed = toFailedEntry(
            current,
            failureMessage(
                error,
                hasTranscript ? TRANSCRIPT_KEPT_MESSAGE : ANALYSIS_FAILED_MESSAGE,
                hasTranscript
            )
        );
        const keepAudio = isAudio && !audioStored && !initialSaved;
        try {
            await saveWithRetry(keepAudio ? { ...failed, audioBlob: input as Blob } : failed);
        } catch (saveError) {
            console.error('Could not store the failed state', saveError);
            reportFailure('Save', 'failedState', saveError);
        }
        callbacks.setEntries((prev) =>
            prev.map((e) =>
                e.id === tempId
                    ? {
                          ...failed,
                          audioBlob: keepAudio ? (input as Blob) : undefined,
                          snapshotBlob: undefined,
                      }
                    : e
            )
        );
        callbacks.onProcessingComplete();
        return tempId;
    }

    const keepAudio = isAudio && !audioStored && !initialSaved;
    try {
        updateStage(callbacks.setEntries, tempId, 'finalizing');
        await saveWithRetry(keepAudio ? { ...analyzed, audioBlob: input as Blob } : analyzed);

        callbacks.setEntries((prev) =>
            prev.map((e) => (e.id === tempId ? stripBlobs(analyzed) : e))
        );

        return tempId;
    } catch (error) {
        // The analysis is good; only the save failed. Keep the result so Try again can
        // save it without running the AI again.
        console.error('Final save failed after analysis', error);
        reportFailure('Save', 'finalSave', error);
        const kept = keepAudio ? { ...analyzed, audioBlob: input as Blob } : analyzed;
        pendingResults.set(tempId, kept);
        const failedSave = toFailedEntry(analyzed, SAVE_FAILED_MESSAGE);
        callbacks.setEntries((prev) =>
            prev.map((e) =>
                e.id === tempId
                    ? {
                          ...failedSave,
                          audioBlob: keepAudio ? (input as Blob) : undefined,
                          snapshotBlob: undefined,
                      }
                    : e
            )
        );
        return tempId;
    } finally {
        callbacks.onProcessingComplete();
    }
}

/**
 * Try again for a failed entry. Saves a kept analysis result if there is one. Otherwise
 * a text entry is analyzed again from its text, and a recording that already has its
 * transcript only has the analysis re-run (it is not transcribed again). A recording
 * without one is transcribed from the stored audio first, and that transcript is saved
 * (with the failed state) before the analysis, so a second failure keeps it; it is also
 * passed to `onTranscript` so the card can show it. Returns the finished entry. Throws
 * if it fails again; apart from that transcript, nothing stored is changed.
 *
 * If this entry is already being retried, nothing new starts: the running retry's promise
 * is returned (and only the first caller's `onTranscript` is called).
 */
export function retryFailedEntry(
    entry: JournalEntry,
    options?: RetryOptions
): Promise<JournalEntry> {
    return trackRetry(entry.id, () => asActivity(() => runRetry(entry, options)));
}

interface RetryOptions {
    onTranscript?: (entry: JournalEntry) => void | Promise<void>;
}

async function runRetry(entry: JournalEntry, options?: RetryOptions): Promise<JournalEntry> {
    const pending = pendingResults.get(entry.id);
    let finalEntry: JournalEntry;
    if (pending) {
        finalEntry = {
            ...pending,
            isProcessing: false,
            processingStatus: null,
            processingError: null,
        };
    } else if (entry.inputType === 'text') {
        if (!entry.transcription) throw new Error('There is no saved text to analyze.');
        const { analyzeEntry } = await import('./geminiService');
        const aiData = await analyzeEntry(entry.transcription, entry.prompt);
        finalEntry = applyAnalysis(entry, aiData);
    } else {
        const gemini = await import('./geminiService');
        let base = entry;
        let transcription = entry.transcription?.trim() ? entry.transcription : '';
        if (!transcription) {
            // A recording still only in memory (its first save failed) is uploaded first.
            if (entry.audioBlob) await saveOnRetry(entry, 'initialSave');
            transcription = await transcribeStored(gemini, entry.id);
            base = toFailedEntry(
                { ...entry, audioBlob: undefined, transcription },
                TRANSCRIPT_KEPT_MESSAGE
            );
            try {
                await saveWithRetry(base);
                await options?.onTranscript?.(stripBlobs(base));
            } catch (saveError) {
                // The final save below carries the transcript too.
                console.warn('Could not store the transcript before the analysis', saveError);
            }
        }
        const analysis = await gemini.analyzeTranscript(transcription, entry.prompt);
        finalEntry = applyAnalysis(base, { ...analysis, transcription });
    }

    await saveOnRetry(finalEntry, 'finalSave');
    pendingResults.delete(entry.id);
    return stripBlobs(finalEntry);
}

/**
 * Re-analyze a finished entry, for the card's Re-analyze action. Nothing is saved here:
 * the caller saves the returned entry. A recording is transcribed again from the stored
 * audio; one with no stored recording keeps its transcript and only the analysis is
 * re-run. A text entry is analyzed again from its text.
 */
export function reanalyzeEntry(entry: JournalEntry): Promise<JournalEntry> {
    return asActivity(() => runReanalysis(entry));
}

async function runReanalysis(entry: JournalEntry): Promise<JournalEntry> {
    const gemini = await import('./geminiService');
    if (entry.inputType === 'text') {
        return applyAnalysis(entry, await gemini.analyzeEntry(entry.transcription, entry.prompt));
    }
    let transcription: string;
    try {
        transcription = await gemini.transcribeEntry(entry.id);
    } catch (error) {
        if (!isRecordingNotFound(error) || !entry.transcription) throw error;
        transcription = entry.transcription;
    }
    const analysis = await gemini.analyzeTranscript(transcription, entry.prompt);
    return applyAnalysis(entry, { ...analysis, transcription });
}

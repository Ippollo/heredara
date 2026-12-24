/**
 * entryBacklog - Processes every saved entry that is still waiting for its AI step, one
 * after the other. Used by "Process them all" on Home, mostly right after someone gets AI
 * access. Holds no state; hooks/useEntryBacklog.ts runs it and keeps the progress.
 */

import type { JournalEntry } from '../types';
import { retryFailedEntry } from './entryProcessor';
import { findByCode, getUsageLimitMessage, isAiWaitlistError } from './usageLimitMessage';

export interface BacklogResult {
    /** Entries finished in this run. */
    done: number;
    /** Entries that failed for a reason other than a limit or the waitlist. */
    failed: number;
    /** Why entries were left waiting, or null when every entry was tried. */
    stopped: 'limit' | 'waitlist' | 'unavailable' | 'failures' | null;
    /** The usage-limit text, when stopped is 'limit'. */
    limitMessage: string | null;
}

export interface BacklogCallbacks {
    /** The entry as it is now, or undefined when it is gone. */
    getEntry: (id: string) => JournalEntry | undefined;
    /** Shows a new version of an entry that is already saved. */
    onUpdate: (entry: JournalEntry) => void | Promise<void>;
    /** Called before each entry, counting from 1. */
    onProgress: (current: number, total: number) => void;
    /** An entry failed for a reason other than a limit or the waitlist. */
    onEntryFailed: (id: string) => void;
    /** True once the run must stop and touch nothing more (sign-out). */
    isCancelled: () => boolean;
}

/** After this many failures in a row (not limits) the run stops: something general is wrong. */
export const MAX_FAILURES_IN_A_ROW = 2;

/** Saved, but its AI step has not finished. */
export const isWaitingEntry = (entry: JournalEntry): boolean =>
    entry.processingStatus === 'failed' && !entry.unreadable && !entry.isProcessing;

const needsTranscript = (entry: JournalEntry): boolean =>
    entry.inputType !== 'text' && !entry.transcription?.trim();

/** Whether the error is the daily cap on transcriptions, which leaves analysis available. */
const isTranscribeCap = (error: unknown): boolean => {
    const details = findByCode(error, 'resource-exhausted')?.details;
    return (details as { group?: string } | null | undefined)?.group === 'transcribe';
};

/**
 * Retries the entries in the given order. A limit leaves an entry as it is, so it stays
 * waiting. The transcription cap only skips recordings that still need a transcript; any
 * other limit, the waitlist or a failed usage check ends the run. Never throws. Returns
 * null when the run was cancelled.
 */
export async function processBacklog(
    ids: string[],
    { getEntry, onUpdate, onProgress, onEntryFailed, isCancelled }: BacklogCallbacks
): Promise<BacklogResult | null> {
    const result: BacklogResult = { done: 0, failed: 0, stopped: null, limitMessage: null };
    let transcribeCapped = false;
    let failuresInARow = 0;

    for (const [index, id] of ids.entries()) {
        if (isCancelled()) return null;
        // Read now, not at the start: it may have been deleted, edited or finished since.
        const entry = getEntry(id);
        if (!entry || !isWaitingEntry(entry)) continue;
        if (transcribeCapped && needsTranscript(entry)) continue;

        onProgress(index + 1, ids.length);
        try {
            const updated = await retryFailedEntry(entry, {
                onTranscript: (withTranscript) =>
                    isCancelled() ? undefined : onUpdate(withTranscript),
            });
            if (isCancelled()) return null;
            await onUpdate(updated);
            result.done++;
            failuresInARow = 0;
        } catch (error) {
            if (isCancelled()) return null;
            if (isAiWaitlistError(error)) return { ...result, stopped: 'waitlist' };
            if (findByCode(error, 'resource-exhausted')) {
                result.stopped = 'limit';
                result.limitMessage = getUsageLimitMessage(error);
                if (!isTranscribeCap(error)) return result;
                transcribeCapped = true;
                continue;
            }
            if (findByCode(error, 'unavailable')) return { ...result, stopped: 'unavailable' };

            console.error('Processing a waiting entry failed', error);
            result.failed++;
            onEntryFailed(id);
            if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) {
                return { ...result, stopped: 'failures' };
            }
        }
    }
    return isCancelled() ? null : result;
}

/**
 * entryRetryTracker - The retries of failed entries running right now, by entry id.
 *
 * An entry can be retried from its card and by "Process them all". Both go through
 * trackRetry, so the same entry is never processed (or counted against a limit) twice at
 * once: the second caller gets the first one's promise. Cards subscribe to show they are busy.
 */

import type { JournalEntry } from '../types';

const inFlight = new Map<string, Promise<JournalEntry>>();
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((listener) => listener());

/** Starts a retry, or returns the promise of the one already running for this entry. */
export function trackRetry(
    entryId: string,
    start: () => Promise<JournalEntry>
): Promise<JournalEntry> {
    const running = inFlight.get(entryId);
    if (running) return running;

    const promise = start();
    const end = () => {
        inFlight.delete(entryId);
        notify();
    };
    inFlight.set(entryId, promise);
    promise.then(end, end);
    notify();
    return promise;
}

export const isRetryInFlight = (entryId: string): boolean => inFlight.has(entryId);

/** Calls back whenever a retry starts or ends. Returns the unsubscribe function. */
export function subscribeToRetries(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

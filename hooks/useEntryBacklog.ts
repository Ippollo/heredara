/**
 * useEntryBacklog - The saved entries waiting for their AI step, and the run that processes
 * them. Lives in JournalContext, so a run carries on when the user leaves Home.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import type { JournalEntry } from '../types';
import { isWaitingEntry, processBacklog, type BacklogResult } from '../services/entryBacklog';

export interface EntryBacklog {
    /** Entries a run would process. */
    waitingCount: number;
    /** The entry being processed (from 1) and how many the run started with; null when idle. */
    progress: { current: number; total: number } | null;
    /** How the last run ended, until it is dismissed or another run starts. */
    result: BacklogResult | null;
    /** Starts a run. Does nothing while one is running. */
    processWaiting: () => Promise<void>;
    dismissResult: () => void;
}

export function useEntryBacklog(
    entries: JournalEntry[],
    updateEntry: (entry: JournalEntry, options: { alreadySaved: true }) => Promise<void>
): { backlog: EntryBacklog; cancelBacklog: () => void } {
    const [progress, setProgress] = useState<EntryBacklog['progress']>(null);
    const [result, setResult] = useState<BacklogResult | null>(null);
    // Failed in a run for their own reason (such as a missing recording). Left out until the
    // app reloads, so one broken entry can't keep the banner up. Their cards keep Try again.
    const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set());

    const waiting = useMemo(
        () => entries.filter((e) => isWaitingEntry(e) && !failedIds.has(e.id)),
        [entries, failedIds]
    );

    // The latest values, for a run that outlives the render it started in.
    const latest = useRef({ entries, waiting, updateEntry });
    latest.current = { entries, waiting, updateEntry };
    // The run in progress. Cancelling replaces it, so the old run knows it is over.
    const currentRun = useRef<object | null>(null);

    const processWaiting = useCallback(async () => {
        if (currentRun.current) return;
        const ids = [...latest.current.waiting]
            .sort((a, b) => a.createdAt - b.createdAt)
            .map((e) => e.id);
        if (ids.length === 0) return;

        const run = {};
        currentRun.current = run;
        setResult(null);
        setProgress({ current: 1, total: ids.length });

        const outcome = await processBacklog(ids, {
            getEntry: (id) => latest.current.entries.find((e) => e.id === id),
            onUpdate: (entry) => latest.current.updateEntry(entry, { alreadySaved: true }),
            onProgress: (current, total) => setProgress({ current, total }),
            onEntryFailed: (id) => setFailedIds((prev) => new Set(prev).add(id)),
            isCancelled: () => currentRun.current !== run,
        });
        if (currentRun.current !== run) return;
        currentRun.current = null;
        setProgress(null);
        setResult(outcome);
    }, []);

    const dismissResult = useCallback(() => setResult(null), []);

    /** Sign-out: ends the run and forgets everything about this account. */
    const cancelBacklog = useCallback(() => {
        currentRun.current = null;
        setProgress(null);
        setResult(null);
        setFailedIds(new Set());
    }, []);

    const waitingCount = waiting.length;
    const backlog = useMemo(
        () => ({ waitingCount, progress, result, processWaiting, dismissResult }),
        [waitingCount, progress, result, processWaiting, dismissResult]
    );
    return { backlog, cancelBacklog };
}

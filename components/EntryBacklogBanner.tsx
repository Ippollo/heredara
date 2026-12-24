/**
 * EntryBacklogBanner - Offers, on Home, to process every saved entry that still waits for
 * its AI step (usually entries recorded before AI access was turned on), in one tap.
 *
 * Shown only when the server said AI is on for this user. Dismissing hides it for the rest
 * of the browser session; it can't be dismissed while it is working.
 */

import React, { useState } from 'react';
import { CheckCircle2, Loader2, Sparkles, X } from 'lucide-react';
import { useJournal } from '../contexts/JournalContext';
import { useAiAccess } from '../hooks/useAiAccess';
import type { BacklogResult } from '../services/entryBacklog';
import { AI_WAITLIST_MESSAGE } from '../services/usageLimitMessage';

export const BACKLOG_DISMISSED_KEY = 'heredara.entryBacklogDismissed';

const wasDismissed = () => {
    try {
        return sessionStorage.getItem(BACKLOG_DISMISSED_KEY) === '1';
    } catch {
        return false;
    }
};

/** How a run ended, in a sentence or two. */
export const backlogResultMessage = (result: BacklogResult): string => {
    const { done, failed, stopped, limitMessage } = result;
    const parts: string[] = [];
    if (done > 0) parts.push(done === 1 ? '1 entry is done.' : `${done} entries are done.`);
    if (stopped === 'failures') {
        parts.push(
            'Processing stopped because something went wrong. Your entries are saved. Check your connection and try again later.'
        );
    } else if (failed > 0) {
        parts.push(
            failed === 1
                ? "1 entry couldn't be finished. It is saved, and you can try it again in the Journal."
                : `${failed} entries couldn't be finished. They are saved, and you can try them again in the Journal.`
        );
    }
    if (stopped === 'limit' && limitMessage) parts.push(limitMessage);
    if (stopped === 'waitlist') parts.push(AI_WAITLIST_MESSAGE);
    if (stopped === 'unavailable') {
        parts.push("The rest couldn't be processed right now. Try again in a moment.");
    }
    // Every entry was deleted or finished elsewhere before its turn.
    return parts.join(' ') || 'There is nothing left to process.';
};

const EntryBacklogBanner: React.FC = () => {
    const { allowed } = useAiAccess();
    const { entriesLoaded, entryBacklog } = useJournal();
    const [dismissed, setDismissed] = useState(wasDismissed);

    if (allowed !== true || !entriesLoaded) return null;

    const { waitingCount, progress, result, processWaiting, dismissResult } = entryBacklog;
    if (!progress && !result && (dismissed || waitingCount === 0)) return null;

    const dismiss = () => {
        dismissResult();
        // Closing "3 entries are done" only closes that message.
        if (waitingCount === 0) return;
        try {
            sessionStorage.setItem(BACKLOG_DISMISSED_KEY, '1');
        } catch {
            // Dismissed for this view only.
        }
        setDismissed(true);
    };

    const Icon = progress ? Loader2 : result && waitingCount === 0 ? CheckCircle2 : Sparkles;
    const message = progress
        ? `Processing ${progress.current} of ${progress.total}...`
        : result
          ? backlogResultMessage(result)
          : waitingCount === 1
            ? '1 saved entry is waiting for a title and summary.'
            : `${waitingCount} saved entries are waiting for a title and summary.`;
    const buttonLabel = result
        ? 'Process the rest'
        : waitingCount === 1
          ? 'Process it'
          : 'Process them all';
    // Without AI access another try can't work.
    const canProcess = !progress && waitingCount > 0 && result?.stopped !== 'waitlist';

    return (
        <div
            role="status"
            className="shrink-0 flex items-start gap-3 p-4 bg-brand-50 border border-brand-100 rounded-2xl text-sm text-brand-900"
        >
            <Icon
                className={`w-5 h-5 shrink-0 mt-0.5 text-brand-600 ${progress ? 'animate-spin' : ''}`}
                aria-hidden="true"
            />
            <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-3">
                <p className="flex-1">{message}</p>
                {canProcess && (
                    <button
                        type="button"
                        onClick={() => void processWaiting()}
                        className="self-start sm:self-auto shrink-0 min-h-11 px-4 bg-brand-600 text-white rounded-full text-xs font-bold hover:bg-brand-700 transition-colors"
                    >
                        {buttonLabel}
                    </button>
                )}
            </div>
            {!progress && (
                <button
                    type="button"
                    onClick={dismiss}
                    aria-label="Dismiss"
                    className="shrink-0 min-h-11 min-w-11 -m-2 flex items-center justify-center rounded-xl text-brand-600 hover:text-brand-800"
                >
                    <X className="w-4 h-4" aria-hidden="true" />
                </button>
            )}
        </div>
    );
};

export default EntryBacklogBanner;

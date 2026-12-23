/**
 * EntryStatusBanner - Progress and failure state shown on an entry card.
 *
 * While work is running (a retry or a re-analysis) it shows progress. A failed entry
 * shows what went wrong and a visible "Try again" button. An entry that only waits for AI
 * access isn't an error: it gets a calm note, and "Try again" once that can work.
 */

import React from 'react';
import { AlertTriangle, Info, Loader2, RefreshCw } from 'lucide-react';

interface EntryStatusBannerProps {
    /** Label while work is running, e.g. "Trying again...". Null when idle. */
    busyLabel: string | null;
    /** The entry is in the failed state. */
    failed: boolean;
    /** Why it failed (short, non-sensitive). */
    message?: string | null;
    /** It failed only because the user has no AI access yet. */
    waitlisted?: boolean;
    /** Whether the user has AI access now; null when not known. */
    aiAllowed?: boolean | null;
    onRetry: () => void;
}

const EntryStatusBanner: React.FC<EntryStatusBannerProps> = ({
    busyLabel,
    failed,
    message,
    waitlisted = false,
    aiAllowed = null,
    onRetry,
}) => {
    if (busyLabel) {
        return (
            <div
                role="status"
                className="flex items-center gap-3 p-3 mb-3 bg-paper-50 border border-paper-200 rounded-xl text-sm text-brand-600"
                onClick={(e) => e.stopPropagation()}
            >
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span className="font-bold">{busyLabel}</span>
            </div>
        );
    }
    if (!failed) return null;
    const tryAgain = (
        <button
            type="button"
            onClick={onRetry}
            className="shrink-0 px-4 py-2 bg-brand-600 text-white rounded-full text-xs font-bold hover:bg-brand-700 transition-colors flex items-center justify-center gap-2 active:scale-95"
        >
            <RefreshCw className="w-3 h-3" /> Try again
        </button>
    );
    if (waitlisted) {
        return (
            <div
                role="status"
                className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 mb-3 bg-brand-50 border border-brand-100 rounded-xl"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-start gap-2 flex-1 text-sm text-brand-800">
                    <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                        {aiAllowed
                            ? 'Your entry is saved. AI features are on for you now: tap Try again to add its title and summary.'
                            : "Your entry is saved. You're on the waitlist for AI features; once you're invited, you can add a title and summary from here."}
                    </span>
                </div>
                {aiAllowed !== false && tryAgain}
            </div>
        );
    }
    return (
        <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 mb-3 bg-red-50 border border-red-200 rounded-xl"
            onClick={(e) => e.stopPropagation()}
        >
            <div className="flex items-start gap-2 flex-1 text-sm text-red-700">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{message || 'This entry was not analyzed. Tap Try again.'}</span>
            </div>
            {tryAgain}
        </div>
    );
};

export default EntryStatusBanner;

/**
 * EntryStatusBanner - Progress and failure state shown on an entry card.
 *
 * While work is running (a retry or a re-analysis) it shows progress. A failed entry
 * shows what went wrong and a visible "Try again" button.
 */

import React from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';

interface EntryStatusBannerProps {
    /** Label while work is running, e.g. "Trying again...". Null when idle. */
    busyLabel: string | null;
    /** The entry is in the failed state. */
    failed: boolean;
    /** Why it failed (short, non-sensitive). */
    message?: string | null;
    onRetry: () => void;
}

const EntryStatusBanner: React.FC<EntryStatusBannerProps> = ({
    busyLabel,
    failed,
    message,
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
            <button
                type="button"
                onClick={onRetry}
                className="shrink-0 px-4 py-2 bg-brand-600 text-white rounded-full text-xs font-bold hover:bg-brand-700 transition-colors flex items-center justify-center gap-2 active:scale-95"
            >
                <RefreshCw className="w-3 h-3" /> Try again
            </button>
        </div>
    );
};

export default EntryStatusBanner;

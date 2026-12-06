/**
 * LoadFailedNotice - Shown where the journal would be when it could not be loaded.
 *
 * A failed load is not an empty journal: this says so, and offers Retry. Use it in
 * place of any "no entries yet" invitation while JournalContext.entriesLoadFailed is true.
 */

import React, { useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';

interface LoadFailedNoticeProps {
    /** Reloads the journal. Resolves when the attempt is over. */
    onRetry: () => void | Promise<void>;
    className?: string;
}

const LoadFailedNotice: React.FC<LoadFailedNoticeProps> = ({ onRetry, className = '' }) => {
    const [isRetrying, setIsRetrying] = useState(false);

    const handleRetry = async () => {
        if (isRetrying) return;
        setIsRetrying(true);
        try {
            await onRetry();
        } finally {
            setIsRetrying(false);
        }
    };

    return (
        <div
            role="alert"
            className={`flex flex-col sm:flex-row sm:items-center gap-3 p-4 bg-red-50 border border-red-200 rounded-2xl ${className}`}
        >
            <div className="flex items-start gap-3 flex-1 text-sm text-red-700">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                    <p className="font-bold">Couldn&rsquo;t load your journal</p>
                    <p className="mt-0.5">
                        Your memories are safe. Check your connection and try again.
                    </p>
                </div>
            </div>
            <button
                type="button"
                onClick={handleRetry}
                disabled={isRetrying}
                className="shrink-0 min-h-11 px-4 rounded-xl bg-red-600 text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-red-700 disabled:opacity-60 transition-colors"
            >
                {isRetrying ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                )}
                Retry
            </button>
        </div>
    );
};

export default LoadFailedNotice;

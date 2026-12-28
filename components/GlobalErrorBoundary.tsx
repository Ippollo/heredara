/**
 * GlobalErrorBoundary - Catches unhandled React errors and provides a recovery UI.
 *
 * Prevents "White Screen of Death" by showing a friendly fallback and logging to Sentry.
 */

import React from 'react';
import { ErrorBoundary } from '@sentry/react';
import { AlertTriangle, RefreshCw, Copy, Check, Mail } from 'lucide-react';
import { feedbackHref } from '../services/utils/feedback';
import { isChunkLoadError, page } from '../services/loadView';

interface GlobalErrorBoundaryProps {
    children: React.ReactNode;
}

interface FallbackComponentProps {
    error: Error;
    resetError: () => void;
}

const ErrorFallback = ({ error, resetError }: FallbackComponentProps) => {
    const [copied, setCopied] = React.useState(false);
    // A file that could not be loaded stays failed until the page is refreshed (React and
    // the browser both remember the failure), so trying the same view again can't work.
    const needsRefresh = isChunkLoadError(error);

    const debugInfo = `
Heredara Error Report
=====================
Time: ${new Date().toISOString()}
Error: ${error?.message || 'Unknown error'}
Stack: ${error?.stack || 'No stack trace'}
URL: ${window.location.href}
UserAgent: ${navigator.userAgent}
    `.trim();

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(debugInfo);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (e) {
            console.error('Failed to copy:', e);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-brand-50 p-6">
            <div className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center">
                {/* Icon */}
                <div className="mx-auto w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mb-6">
                    <AlertTriangle className="w-8 h-8 text-red-500" />
                </div>

                {/* Title */}
                <h1 className="text-2xl font-serif font-bold text-brand-900 mb-2">
                    {needsRefresh ? "This Page Didn't Load" : 'Something Went Wrong'}
                </h1>
                <p className="text-brand-600 mb-6">
                    {needsRefresh
                        ? 'Heredara may have been updated, or your connection dropped. Check your connection, then refresh.'
                        : "We've logged this error and will look into it. Your data is safe."}
                </p>

                {/* Actions */}
                <div className="space-y-3">
                    <button
                        onClick={needsRefresh ? () => page.reload() : resetError}
                        className="w-full flex items-center justify-center gap-2 bg-brand-600 text-white py-3 px-4 rounded-xl font-medium hover:bg-brand-700 transition-colors"
                    >
                        <RefreshCw className="w-4 h-4" />
                        {needsRefresh ? 'Refresh' : 'Try Again'}
                    </button>

                    <button
                        onClick={handleCopy}
                        className="w-full flex items-center justify-center gap-2 bg-brand-100 text-brand-700 py-3 px-4 rounded-xl font-medium hover:bg-brand-200 transition-colors"
                    >
                        {copied ? (
                            <>
                                <Check className="w-4 h-4" />
                                Copied!
                            </>
                        ) : (
                            <>
                                <Copy className="w-4 h-4" />
                                Copy Debug Info
                            </>
                        )}
                    </button>

                    <a
                        href={feedbackHref}
                        className="w-full flex items-center justify-center gap-2 text-brand-700 py-3 px-4 rounded-xl font-medium hover:bg-brand-50 transition-colors"
                    >
                        <Mail className="w-4 h-4" />
                        Send feedback
                    </a>
                </div>

                {/* Error Details (collapsed) */}
                <details className="mt-6 text-left">
                    <summary className="text-xs text-brand-600 cursor-pointer hover:text-brand-800">
                        Technical Details
                    </summary>
                    <pre className="mt-2 p-3 bg-brand-50 rounded-lg text-xs text-brand-600 overflow-auto max-h-40 whitespace-pre-wrap">
                        {error?.message || 'Unknown error'}
                    </pre>
                </details>
            </div>
        </div>
    );
};

export const GlobalErrorBoundary: React.FC<GlobalErrorBoundaryProps> = ({ children }) => {
    return (
        <ErrorBoundary
            fallback={({ error, resetError }) => (
                <ErrorFallback
                    error={
                        error instanceof Error ? error : new Error(String(error) || 'Unknown error')
                    }
                    resetError={resetError}
                />
            )}
            showDialog={false}
        >
            {children}
        </ErrorBoundary>
    );
};

export default GlobalErrorBoundary;

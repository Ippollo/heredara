/**
 * Logging Service - Centralized error and event logging via Sentry.
 *
 * This service wraps Sentry for remote error tracking while providing
 * a unified interface for the rest of the application.
 */

import * as Sentry from '@sentry/react';

// Firestore's WebChannel transport aborts its fetch stream when a listen stream
// closes (tab hide, idle, reconnect). The SDK leaves that AbortError as an
// unhandled promise rejection. firebase 13.4.0 (latest) has no fix. It is
// harmless, but only suppress it when the stack comes from the firebase vendor
// chunk or a Firestore/WebChannel source. Any other AbortError (the app aborts
// its own fetches) must still surface.
const FIRESTORE_FRAME = /firebase[-.][\w-]*\.js|@firebase|webchannel|firestore/i;

const isAbortName = (v: unknown): boolean =>
    !!v && typeof v === 'object' && (v as { name?: unknown }).name === 'AbortError';

/** True for the benign AbortError that Firestore's WebChannel fetch stream leaves unhandled. */
export const isFirestoreStreamAbort = (reason: unknown): boolean => {
    if (!isAbortName(reason)) return false;
    const stack = (reason as { stack?: unknown }).stack;
    return typeof stack === 'string' && FIRESTORE_FRAME.test(stack);
};

/**
 * An address that is safe to report. The query string goes (a Storage download link carries
 * a token that opens the file without signing in), and so does a legacy portal key.
 */
export const scrubUrl = (url: string): string =>
    url.replace(/[?#].*$/s, '').replace(/(\/legacy\/)[^/]+/i, '$1[key]');

/**
 * Drops breadcrumbs that could carry journal text: console output (logged errors quote
 * server messages) and clicks or typing (the recorded element path includes aria-label,
 * title and alt text). Cleans the addresses in the rest (requests and navigation).
 */
export const scrubBreadcrumb = <T extends { category?: string; data?: { [key: string]: unknown } }>(
    breadcrumb: T
): T | null => {
    if (breadcrumb.category === 'console' || breadcrumb.category?.startsWith('ui.')) return null;
    if (!breadcrumb.data) return breadcrumb;
    const data = { ...breadcrumb.data };
    for (const key of ['url', 'from', 'to']) {
        const value = data[key];
        if (typeof value === 'string') data[key] = scrubUrl(value);
    }
    return { ...breadcrumb, data };
};

/** Cleans the page address and referrer that Sentry adds to every event. */
export const scrubRequest = (request?: {
    url?: string;
    query_string?: unknown;
    headers?: { [key: string]: string };
}): void => {
    if (!request) return;
    if (request.url) request.url = scrubUrl(request.url);
    delete request.query_string;
    if (request.headers?.Referer) request.headers.Referer = scrubUrl(request.headers.Referer);
};

// Initialize Sentry - call this ONCE at app startup
export const initLogging = () => {
    if (typeof window !== 'undefined') {
        window.addEventListener('unhandledrejection', (event) => {
            if (isFirestoreStreamAbort(event.reason)) event.preventDefault();
        });
    }

    const dsn = import.meta.env.VITE_SENTRY_DSN;

    if (!dsn) {
        console.warn('[Logging] Sentry DSN not configured - running in local-only mode');
        return;
    }

    Sentry.init({
        dsn,
        environment: import.meta.env.MODE || 'development',

        // Performance: Sample rate for transactions
        tracesSampleRate: 0.1, // 10% of transactions

        // Error sampling
        sampleRate: 1.0, // Capture all errors

        // Privacy: Scrub sensitive data
        beforeSend(event, hint) {
            if (isFirestoreStreamAbort(hint?.originalException)) {
                return null;
            }
            // Remove user email if present (we use UID only)
            if (event.user?.email) {
                delete event.user.email;
            }
            scrubRequest(event.request);
            return event;
        },

        beforeBreadcrumb: scrubBreadcrumb,

        // Ignore noisy errors
        ignoreErrors: [
            'ResizeObserver loop limit exceeded',
            'Non-Error promise rejection captured',
        ],
    });
};

/**
 * Log an error to Sentry with optional context.
 * Use for caught exceptions or known error states.
 */
export const logError = (error: Error | string, context?: Record<string, any>) => {
    const errorObj = typeof error === 'string' ? new Error(error) : error;

    console.error('[Error]', errorObj.message, context);

    // The context goes on this event only, not on every later one.
    Sentry.captureException(errorObj, context ? { contexts: { custom: context } } : undefined);
};

/**
 * Log a warning - less severe than error, but worth tracking.
 */
export const logWarning = (message: string, context?: Record<string, any>) => {
    console.warn('[Warning]', message, context);

    Sentry.captureMessage(message, {
        level: 'warning',
        extra: context,
    });
};

/**
 * Log an informational event (not an error).
 * Use sparingly to avoid noise.
 */
export const logInfo = (message: string, context?: Record<string, any>) => {
    console.info('[Info]', message, context);

    // Only send to Sentry in production to reduce noise
    if (import.meta.env.PROD) {
        Sentry.captureMessage(message, {
            level: 'info',
            extra: context,
        });
    }
};

/**
 * Set user context for all subsequent logs.
 * Call this after authentication.
 */
export const setLogUser = (userId: string | null) => {
    if (userId) {
        Sentry.setUser({ id: userId });
    } else {
        Sentry.setUser(null);
    }
};

/**
 * Add breadcrumb for debugging complex flows.
 */
export const addBreadcrumb = (
    message: string,
    category: string = 'user',
    data?: Record<string, any>
) => {
    Sentry.addBreadcrumb({
        message,
        category,
        level: 'info',
        data,
    });
};

// Re-export Sentry's ErrorBoundary for convenience
export { ErrorBoundary } from '@sentry/react';

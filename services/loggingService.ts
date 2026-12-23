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
 * Drops breadcrumbs that could carry journal text: console output (logged errors quote
 * server messages) and clicks or typing (the recorded element path includes aria-label,
 * title and alt text).
 */
export const scrubBreadcrumb = <T extends { category?: string }>(breadcrumb: T): T | null =>
    breadcrumb.category === 'console' || breadcrumb.category?.startsWith('ui.') ? null : breadcrumb;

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

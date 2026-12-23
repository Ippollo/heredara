/**
 * failureReport - Tells Sentry that something failed, without saying what was in it.
 *
 * This is a private journal, and server messages can quote what was sent. So the report is
 * built from a fixed message (area, action and error code) and never carries the original
 * error, its message, stack, cause or details, or any entry text.
 *
 * Expected cases are left out: usage limits, the invite-only waitlist and a refused
 * microphone permission. Offline failures, the uncounted status calls and a recording that
 * is not stored are warnings.
 */

import * as Sentry from '@sentry/react';
import { findByCode, isAiWaitlistError } from './usageLimitMessage';

export type FailureArea = 'AI call' | 'Save' | 'Microphone' | 'Recording backup' | 'Mentor';

export interface FailureOptions {
    /** Defaults to 'error'. */
    level?: 'error' | 'warning';
    /** A fixed code for a failure whose error carries none. Never text from the error. */
    code?: string;
    /** How long the action ran. */
    durationSeconds?: number;
    /** Whether this was a "Try again". */
    retry?: boolean;
}

/** Calls that run no model; screens ask them on their own, so a failure is only a warning. */
const STATUS_ACTIONS = new Set(['getUsage', 'getAiAccess']);

// Codes and names are short identifiers. Anything else could be a sentence, so it is dropped.
const identifier = (value: unknown): string | undefined =>
    typeof value === 'string' && /^[\w./-]{1,60}$/.test(value) ? value : undefined;

/** The first string `code` in the error's cause chain. */
function errorCode(error: unknown): string | undefined {
    let current: unknown = error;
    for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
        const candidate = current as { code?: unknown; cause?: unknown };
        const code = identifier(candidate.code);
        if (code) return code;
        current = candidate.cause;
    }
    return undefined;
}

/** Reports one failure. Never throws. */
export function reportFailure(
    area: FailureArea,
    action: string,
    error: unknown,
    options: FailureOptions = {}
): void {
    try {
        if (findByCode(error, 'resource-exhausted') || isAiWaitlistError(error)) return;
        const errorName = identifier((error as { name?: unknown } | null)?.name) ?? 'Error';
        if (area === 'Microphone' && errorName === 'NotAllowedError') return;

        const code = options.code ?? errorCode(error);
        const online = typeof navigator === 'undefined' || navigator.onLine !== false;
        const expected =
            !online ||
            STATUS_ACTIONS.has(action) ||
            (action === 'transcribeEntry' && !!findByCode(error, 'not-found'));
        const reason = code ?? errorName;

        Sentry.captureException(new Error(`${area} failed: ${action} (${reason})`), {
            level: expected ? 'warning' : (options.level ?? 'error'),
            fingerprint: ['failure', area, action, reason],
            extra: {
                action,
                code,
                errorName,
                online,
                durationSeconds: options.durationSeconds,
                retry: options.retry,
            },
        });
    } catch {
        // Reporting must never break the app.
    }
}

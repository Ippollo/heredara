import type { Mock } from 'vitest';

/** A marker standing for journal text or a server message; it must never reach Sentry. */
export const SECRET = 'MARKER-journal-text';

export interface Report {
    message: string;
    level: string;
    fingerprint: string[];
    extra: Record<string, unknown>;
}

/** What a mocked `captureException` was given, one item per report. */
export const reportsOf = (capture: Mock): Report[] =>
    capture.mock.calls.map(([error, context]) => ({ message: error.message, ...context }));

/** Everything that was handed to Sentry, including what JSON would leave out of an Error. */
export const captured = (capture: Mock): string =>
    JSON.stringify(
        capture.mock.calls.map(([error, context]) => [
            error.message,
            error.stack,
            String(error.cause),
            { ...error },
            context,
        ])
    );

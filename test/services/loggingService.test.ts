import { describe, it, expect, vi } from 'vitest';

vi.mock('@sentry/react', () => ({
    init: vi.fn(),
    setContext: vi.fn(),
    captureException: vi.fn(),
    captureMessage: vi.fn(),
}));

import { isFirestoreStreamAbort, initLogging } from '../../services/loggingService';

const abort = (stack?: string) => {
    const e = new DOMException('The user aborted a request.', 'AbortError');
    if (stack !== undefined) Object.defineProperty(e, 'stack', { value: stack });
    return e;
};

describe('isFirestoreStreamAbort', () => {
    it('matches an AbortError whose stack is in the firebase chunk', () => {
        expect(
            isFirestoreStreamAbort(
                abort('AbortError: x\n    at https://app.web.app/assets/firebase-Ab12.js:1:100')
            )
        ).toBe(true);
    });

    it('matches a WebChannel source frame', () => {
        expect(
            isFirestoreStreamAbort(
                abort('AbortError\n    at x (node_modules/@firebase/webchannel-wrapper/y.js:1:1)')
            )
        ).toBe(true);
    });

    it('does not match an unrelated AbortError', () => {
        expect(
            isFirestoreStreamAbort(
                abort('AbortError\n    at https://app.web.app/assets/index-Cd34.js:1:1')
            )
        ).toBe(false);
    });

    it('does not match an AbortError with no stack, or other errors', () => {
        expect(isFirestoreStreamAbort(abort(''))).toBe(false);
        expect(isFirestoreStreamAbort(new Error('firebase-Ab12.js'))).toBe(false);
        expect(isFirestoreStreamAbort(undefined)).toBe(false);
    });
});

describe('unhandledrejection handler', () => {
    it('prevents default only for the Firestore abort', () => {
        initLogging();
        const fire = (reason: unknown) => {
            const ev = new Event('unhandledrejection', { cancelable: true }) as any;
            ev.reason = reason;
            window.dispatchEvent(ev);
            return ev.defaultPrevented;
        };
        expect(fire(abort('AbortError\n at /assets/firebase-Ab12.js:1:1'))).toBe(true);
        expect(fire(abort('AbortError\n at /assets/index-Cd34.js:1:1'))).toBe(false);
    });
});

// A fixed time zone, set before any Date is formatted, so the local times are exact.
process.env.TZ = 'America/New_York';

import { describe, it, expect } from 'vitest';
import {
    getUsageLimitMessage,
    isUsageLimitError,
    isAiWaitlistError,
    AI_WAITLIST_MESSAGE,
    usageLimitMessageOr,
    formatResetTime,
    formatResetIn,
    USAGE_UNAVAILABLE_MESSAGE,
} from '../../services/usageLimitMessage';

// 10:00 AM on 2 Dec 2026 in New York. The server resets at midnight UTC = 7:00 PM here.
const NOW = new Date('2026-12-02T15:00:00.000Z');
const DAY_RESET = '2026-12-03T00:00:00.000Z';

/** Like a Firebase FunctionsError. */
const functionsError = (code: string, message: string, details?: unknown) =>
    Object.assign(new Error(message), { code: `functions/${code}`, details });

const limit = (group: string, cap: number, period: 'day' | 'month', resetsAt: string) =>
    functionsError('resource-exhausted', 'server text, resets at midnight UTC', {
        group,
        cap,
        period,
        resetsAt,
    });

const clean = (text: string | null) => text?.replace(/\s/g, ' ') ?? null;

describe('getUsageLimitMessage', () => {
    it('builds the daily message with the reset time in local time', () => {
        expect(clean(getUsageLimitMessage(limit('mentor', 75, 'day', DAY_RESET), NOW))).toBe(
            "You've reached today's limit for Mentor messages (75). It resets at 7:00 PM."
        );
    });

    it('uses the friendly name of each group', () => {
        const names: Record<string, string> = {
            transcribe: 'transcriptions',
            analyze: 'entry analyses',
            mentor: 'Mentor messages',
            search: 'Journal searches',
            insight: 'insights',
            image: 'images',
            portalChat: 'portal chat messages',
        };
        for (const [group, name] of Object.entries(names)) {
            expect(getUsageLimitMessage(limit(group, 3, 'day', DAY_RESET), NOW)).toContain(
                `limit for ${name} (3)`
            );
        }
    });

    it('adds the day when the reset is not today in local time', () => {
        // 7:30 PM on 2 Dec local: the next reset is tomorrow.
        const evening = new Date('2026-12-03T00:30:00.000Z');
        const message = getUsageLimitMessage(
            limit('image', 5, 'day', '2026-12-04T00:00:00.000Z'),
            evening
        );
        expect(clean(message)).toBe(
            "You've reached today's limit for images (5). It resets tomorrow at 7:00 PM."
        );
    });

    it('builds the monthly message with the date', () => {
        // Midnight local on January 1 (5:00 AM UTC).
        const message = getUsageLimitMessage(
            limit('image', 100, 'month', '2027-01-01T05:00:00.000Z'),
            NOW
        );
        expect(message).toBe(
            "You've reached this month's limit for images (100). It resets on January 1."
        );
    });

    it('adds the local time to a monthly reset that is not at local midnight', () => {
        const message = getUsageLimitMessage(
            limit('image', 100, 'month', '2027-01-01T00:00:00.000Z'),
            NOW
        );
        expect(clean(message)).toBe(
            "You've reached this month's limit for images (100). It resets on December 31 at 7:00 PM."
        );
    });

    it("keeps the server's turned-off message when the cap is 0", () => {
        const error = functionsError('resource-exhausted', 'Images are turned off for now.', {
            group: 'image',
            cap: 0,
            period: 'day',
            resetsAt: DAY_RESET,
        });
        expect(getUsageLimitMessage(error, NOW)).toBe('Images are turned off for now.');
    });

    it('answers "Try again in a moment." when the usage check failed', () => {
        const error = functionsError('unavailable', 'Try again in a moment.');
        expect(getUsageLimitMessage(error)).toBe(USAGE_UNAVAILABLE_MESSAGE);
        expect(getUsageLimitMessage({ code: 'unavailable' })).toBe('Try again in a moment.');
    });

    it('returns null for an error that is not a usage limit', () => {
        expect(getUsageLimitMessage(new Error('boom'))).toBeNull();
        expect(getUsageLimitMessage(functionsError('internal', 'x'))).toBeNull();
        expect(getUsageLimitMessage(functionsError('not-found', 'x'))).toBeNull();
        expect(getUsageLimitMessage(undefined)).toBeNull();
        expect(getUsageLimitMessage('resource-exhausted')).toBeNull();
        expect(isUsageLimitError(new Error('boom'))).toBe(false);
        expect(usageLimitMessageOr(new Error('boom'), 'fallback')).toBe('fallback');
    });

    it('finds the limit through wrappers that keep the cause', () => {
        const inner = limit('analyze', 20, 'day', DAY_RESET);
        const wrapped = new Error('Entry analysis failed: x', { cause: inner });
        const twice = new Error('outer', { cause: wrapped });
        expect(clean(getUsageLimitMessage(twice, NOW))).toBe(
            "You've reached today's limit for entry analyses (20). It resets at 7:00 PM."
        );
        expect(isUsageLimitError(wrapped)).toBe(true);
    });

    it('does not follow a cause loop forever', () => {
        const a: Error & { cause?: unknown } = new Error('a');
        a.cause = a;
        expect(getUsageLimitMessage(a)).toBeNull();
    });

    it("falls back to the server's own message when details are missing", () => {
        const error = functionsError('resource-exhausted', 'You have used it up.');
        expect(getUsageLimitMessage(error)).toBe('You have used it up.');
    });
});

describe('AI waitlist error', () => {
    const waitlist = () =>
        functionsError(
            'permission-denied',
            "AI features are invite-only during the alpha. You're on the waitlist.",
            { reason: 'ai-waitlist' }
        );

    it('is recognised directly and gets the waitlist message', () => {
        expect(isAiWaitlistError(waitlist())).toBe(true);
        expect(getUsageLimitMessage(waitlist())).toBe(AI_WAITLIST_MESSAGE);
        expect(AI_WAITLIST_MESSAGE).toBe(
            "AI features are invite-only during the alpha. You're on the waitlist. Your recordings are saved."
        );
        expect(isUsageLimitError(waitlist())).toBe(true);
        expect(usageLimitMessageOr(waitlist(), 'fallback')).toBe(AI_WAITLIST_MESSAGE);
    });

    it('is recognised through .cause and with a bare permission-denied code', () => {
        const wrapped = new Error('Entry analysis failed', { cause: waitlist() });
        expect(isAiWaitlistError(wrapped)).toBe(true);
        expect(getUsageLimitMessage(wrapped)).toBe(AI_WAITLIST_MESSAGE);
        const bare = Object.assign(new Error('x'), {
            code: 'permission-denied',
            details: { reason: 'ai-waitlist' },
        });
        expect(isAiWaitlistError(bare)).toBe(true);
    });

    it('does not treat other permission-denied errors as the waitlist', () => {
        for (const error of [
            functionsError('permission-denied', 'Nope'),
            functionsError('permission-denied', 'Nope', { reason: 'other' }),
            functionsError('unauthenticated', 'x', { reason: 'ai-waitlist' }),
            new Error('plain'),
            null,
        ]) {
            expect(isAiWaitlistError(error)).toBe(false);
            expect(getUsageLimitMessage(error)).toBeNull();
        }
    });
});

describe('formatResetTime', () => {
    it('is empty for an invalid date', () => {
        expect(formatResetTime('nope', NOW)).toBe('');
    });
});

describe('formatResetIn', () => {
    const after = (minutes: number, seconds = 0) =>
        new Date(NOW.getTime() + minutes * 60000 + seconds * 1000);

    it.each([
        [after(0, 1), 'in 1 minute'],
        [after(1), 'in 1 minute'],
        [after(20), 'in 20 minutes'],
        [after(19, 10), 'in 20 minutes'],
        [after(59), 'in 59 minutes'],
        [after(59, 30), 'in 1 hour'],
        [after(60), 'in 1 hour'],
        [after(89), 'in 1 hour'],
        [after(90), 'in 2 hours'],
        [after(5 * 60), 'in 5 hours'],
        [after(23 * 60 + 59), 'in 24 hours'],
        [after(24 * 60), 'in 24 hours'],
    ])('rounds %s to "%s"', (reset, expected) => {
        expect(formatResetIn(reset, NOW)).toBe(expected);
    });

    it('takes an ISO string', () => {
        expect(formatResetIn(DAY_RESET, NOW)).toBe('in 9 hours');
    });

    it('never says 0 minutes, even once the reset has passed', () => {
        expect(formatResetIn(NOW, NOW)).toBe('in 1 minute');
        expect(formatResetIn(after(-5), NOW)).toBe('in 1 minute');
    });

    it('is empty for an invalid date', () => {
        expect(formatResetIn('nope', NOW)).toBe('');
    });
});

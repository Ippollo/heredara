/**
 * The waitlist listing (functions/scripts/waitlist.ts) behind
 * grant-ai-access.ts --waitlist. Pure: no mocks.
 */
import { describe, it, expect } from 'vitest';
import {
    formatWaitlist,
    type AccessStatus,
    type WaitlistAccount,
} from '../../functions/scripts/waitlist';

const account = (uid: string, over: Partial<WaitlistAccount> = {}): WaitlistAccount => ({
    uid,
    email: `${uid}@example.com`,
    emailVerified: true,
    disabled: false,
    creationTime: 'Thu, 01 Oct 2026 12:00:00 GMT',
    ...over,
});

const statuses = (entries: Record<string, AccessStatus>) => new Map(Object.entries(entries));

describe('formatWaitlist', () => {
    it('leaves out only the accounts with granted: true', () => {
        const lines = formatWaitlist(
            'demo',
            [account('granted'), account('new'), account('odd')],
            statuses({ granted: { granted: true }, odd: { granted: 'true' } })
        );
        expect(lines).toEqual([
            'Accounts without AI access in demo: 2',
            '  new  new@example.com  2026-10-01',
            '  odd  odd@example.com  2026-10-01',
        ]);
    });

    it('sorts by sign-up time, oldest first, not by the date text', () => {
        const lines = formatWaitlist(
            'demo',
            [
                account('later', { creationTime: 'Mon, 02 Nov 2026 09:00:00 GMT' }),
                account('unknown', { creationTime: '' }),
                account('earlier', { creationTime: 'Fri, 30 Oct 2026 23:59:00 GMT' }),
            ],
            new Map()
        );
        expect(lines.slice(1)).toEqual([
            '  earlier  earlier@example.com  2026-10-30',
            '  later  later@example.com  2026-11-02',
            '  unknown  unknown@example.com  unknown date',
        ]);
    });

    it('marks revoked, unverified and disabled accounts', () => {
        const lines = formatWaitlist(
            'demo',
            [
                account('a', { emailVerified: false }),
                account('b', { disabled: true }),
                account('c', { emailVerified: false, disabled: true }),
                account('d', { email: undefined, emailVerified: false }),
            ],
            statuses({ c: { granted: false, revokedAt: {} } })
        );
        expect(lines.slice(1)).toEqual([
            '  a  a@example.com  2026-10-01  (unverified)',
            '  b  b@example.com  2026-10-01  (disabled)',
            '  c  c@example.com  2026-10-01  (revoked, unverified, disabled)',
            '  d  no email  2026-10-01',
        ]);
    });

    it('is just the header when nobody is waiting', () => {
        expect(formatWaitlist('demo', [account('a')], statuses({ a: { granted: true } }))).toEqual([
            'Accounts without AI access in demo: 0',
        ]);
    });
});

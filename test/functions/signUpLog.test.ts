/**
 * The sign-up log line that the operator's Google Cloud alert matches on.
 * functions/ has its own node_modules, so the firebase packages are mocked by path.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const info = vi.fn();
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/v1/index.mjs', () => ({
    auth: { user: () => ({ onCreate: (handler: unknown) => handler }) },
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    info: (...args: unknown[]) => info(...args),
}));

const { logNewSignUp, NEW_SIGN_UP_MESSAGE } = await import('../../functions/signUpLog');
const trigger = logNewSignUp as unknown as (user: Record<string, unknown>) => unknown;

beforeEach(() => info.mockClear());

describe('logNewSignUp (Auth onCreate)', () => {
    it('logs one line with the uid and nothing else about the person', async () => {
        await trigger({
            uid: 'uid-1',
            email: 'someone@example.com',
            displayName: 'Some One',
            phoneNumber: '+15550100',
        });
        expect(info.mock.calls).toEqual([[NEW_SIGN_UP_MESSAGE, { uid: 'uid-1' }]]);
    });

    it('is exported from index.ts, so it is deployed', () => {
        const index = readFileSync('functions/index.ts', 'utf8');
        expect(index).toContain("export { logNewSignUp } from './signUpLog';");
    });

    it('matches the alert query in docs/ai-access.md', () => {
        const docs = readFileSync('docs/ai-access.md', 'utf8');
        expect(docs).toContain('resource.labels.function_name="logNewSignUp"');
        expect(docs).toContain(`"${NEW_SIGN_UP_MESSAGE}"`);
    });
});

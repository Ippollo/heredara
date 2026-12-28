import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import * as Sentry from '@sentry/react';
import { reportFailure } from '../../services/failureReport';
import { callCloudFunction, analyzeEntry } from '../../services/geminiService';
import {
    initLogging,
    logError,
    scrubBreadcrumb,
    scrubRequest,
} from '../../services/loggingService';
import { processAIRequest } from '../../services/firebaseConfig';
import { captured, reportsOf, SECRET } from '../utils/sentryCapture';

vi.mock('@sentry/react', () => ({
    init: vi.fn(),
    setContext: vi.fn(),
    captureException: vi.fn(),
    captureMessage: vi.fn(),
}));
vi.mock('../../services/firebaseConfig', () => ({ processAIRequest: vi.fn() }));
vi.mock('../../services/dbService', () => ({ getProfilePhoto: vi.fn() }));

const capture = Sentry.captureException as unknown as Mock;
const call = processAIRequest as unknown as Mock;

/** An error as a callable throws it, with the marker everywhere text can sit. */
const serverError = (code: string, details: Record<string, unknown> = {}) =>
    Object.assign(new Error(`server said ${SECRET}`), {
        code,
        details: { note: SECRET, ...details },
        cause: new Error(SECRET),
    });

const setOnline = (online: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('AI calls', () => {
    it('reports a failed call once, with a fixed message and no content', async () => {
        call.mockRejectedValue(serverError('functions/internal'));

        await expect(analyzeEntry(SECRET, SECRET)).rejects.toThrow(SECRET);

        expect(reportsOf(capture)).toEqual([
            {
                message: 'AI call failed: analyzeEntry (functions/internal)',
                level: 'error',
                fingerprint: ['failure', 'AI call', 'analyzeEntry', 'functions/internal'],
                extra: {
                    action: 'analyzeEntry',
                    code: 'functions/internal',
                    errorName: 'Error',
                    online: true,
                    durationSeconds: 0,
                    retry: undefined,
                },
            },
        ]);
        expect(captured(capture)).not.toContain(SECRET);
    });

    it('names a call that got no readable reply', async () => {
        call.mockRejectedValue(
            Object.assign(new Error('internal'), { code: 'functions/internal' })
        );

        await expect(callCloudFunction('generateMemoryScape', {})).rejects.toThrow();

        expect(reportsOf(capture)[0].message).toBe(
            'AI call failed: generateMemoryScape (no-response)'
        );
    });

    it('reports the client timeout', async () => {
        vi.useFakeTimers();
        call.mockReturnValue(new Promise(() => {}));

        const pending = expect(
            callCloudFunction('mentorChat', { message: SECRET }, 2000)
        ).rejects.toThrow('This is taking too long');
        await vi.advanceTimersByTimeAsync(2000);
        await pending;

        expect(reportsOf(capture)).toEqual([
            expect.objectContaining({
                message: 'AI call failed: mentorChat (client-timeout)',
                extra: expect.objectContaining({ durationSeconds: 2 }),
            }),
        ]);
    });

    it('reports a result with success false without its error text', async () => {
        call.mockResolvedValue({ data: { success: false, error: SECRET } });

        await expect(callCloudFunction('semanticSearch', {})).rejects.toThrow(SECRET);

        expect(reportsOf(capture).map((r) => r.message)).toEqual([
            'AI call failed: semanticSearch (unsuccessful-result)',
        ]);
        expect(captured(capture)).not.toContain(SECRET);
    });

    it.each([
        ['a usage limit', 'functions/resource-exhausted', {}],
        ['the waitlist', 'functions/permission-denied', { reason: 'ai-waitlist' }],
    ])('does not report %s', async (_name, code, details) => {
        call.mockRejectedValue(serverError(code, details));

        await expect(callCloudFunction('mentorChat', {})).rejects.toThrow();

        expect(capture).not.toHaveBeenCalled();
    });

    it('reports any other permission-denied as an error', async () => {
        call.mockRejectedValue(serverError('functions/permission-denied'));
        await expect(callCloudFunction('mentorChat', {})).rejects.toThrow();
        expect(reportsOf(capture)[0].level).toBe('error');
    });

    it.each([
        ['getUsage', 'functions/internal'],
        ['getAiAccess', 'functions/internal'],
        ['transcribeEntry', 'functions/not-found'],
    ])('only warns for %s (%s)', async (action, code) => {
        call.mockRejectedValue(serverError(code));
        await expect(callCloudFunction(action, {})).rejects.toThrow();
        expect(reportsOf(capture).map((r) => r.level)).toEqual(['warning']);
    });

    it('only warns when offline', async () => {
        setOnline(false);
        call.mockRejectedValue(serverError('functions/internal'));
        await expect(callCloudFunction('mentorChat', {})).rejects.toThrow();
        expect(reportsOf(capture)[0]).toMatchObject({
            level: 'warning',
            extra: { online: false },
        });
    });
});

describe('reportFailure', () => {
    it('finds the code down the cause chain', () => {
        reportFailure(
            'Save',
            'finalSave',
            new Error(SECRET, { cause: serverError('storage/unauthorized') })
        );
        expect(reportsOf(capture)[0].message).toBe('Save failed: finalSave (storage/unauthorized)');
        expect(captured(capture)).not.toContain(SECRET);
    });

    it('drops a code or name that is not a short identifier', () => {
        reportFailure('Save', 'finalSave', { code: `a ${SECRET}`, name: `b ${SECRET}` });
        expect(reportsOf(capture)[0].message).toBe('Save failed: finalSave (Error)');
        expect(captured(capture)).not.toContain(SECRET);
    });

    it('never throws', () => {
        capture.mockImplementationOnce(() => {
            throw new Error('Sentry broke');
        });
        expect(() => reportFailure('Save', 'finalSave', null)).not.toThrow();
    });
});

describe('breadcrumbs and context', () => {
    it('drops console and click or input breadcrumbs, and keeps the rest', () => {
        for (const category of ['console', 'ui.click', 'ui.input']) {
            expect(scrubBreadcrumb({ category, message: SECRET })).toBeNull();
        }
        const fetch = { category: 'fetch' };
        expect(scrubBreadcrumb(fetch)).toEqual(fetch);
    });

    it('gives Sentry.init the breadcrumb filter', () => {
        vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.invalid/1');
        initLogging();
        expect(Sentry.init).toHaveBeenCalledWith(
            expect.objectContaining({ beforeBreadcrumb: scrubBreadcrumb })
        );
        vi.unstubAllEnvs();
    });

    it('puts the logError context on that event only', () => {
        const error = new Error('x');
        logError(error, { where: 'test' });
        expect(Sentry.setContext).not.toHaveBeenCalled();
        expect(capture).toHaveBeenCalledWith(error, { contexts: { custom: { where: 'test' } } });
    });
});

describe('addresses in reports', () => {
    it('drops the query string, so a Storage download token is never sent', () => {
        const crumb = scrubBreadcrumb({
            category: 'fetch',
            data: {
                url: 'https://firebasestorage.googleapis.com/v0/b/x/o/users%2Fu1%2Faudio%2Fe1?alt=media&token=SECRET',
                status_code: 403,
            },
        });
        expect(crumb?.data).toEqual({
            url: 'https://firebasestorage.googleapis.com/v0/b/x/o/users%2Fu1%2Faudio%2Fe1',
            status_code: 403,
        });
    });

    it('hides a legacy portal key in navigation, the page address and the referrer', () => {
        const crumb = scrubBreadcrumb({
            category: 'navigation',
            data: { from: '/legacy/SECRET', to: '/journal?q=SECRET#SECRET' },
        });
        expect(crumb?.data).toEqual({ from: '/legacy/[key]', to: '/journal' });

        const request = {
            url: 'https://app.example.com/legacy/SECRET?a=SECRET',
            query_string: 'a=SECRET',
            headers: { Referer: 'https://app.example.com/legacy/SECRET', 'User-Agent': 'UA' },
        };
        scrubRequest(request);
        expect(JSON.stringify(request)).not.toContain('SECRET');
        expect(request.headers['User-Agent']).toBe('UA');
    });

    it('cleans the page address of every event', () => {
        vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.com/1');
        vi.mocked(Sentry.init).mockClear();
        initLogging();
        const { beforeSend } = vi.mocked(Sentry.init).mock.calls[0][0] as any;
        const event = beforeSend({ request: { url: 'https://a.example/legacy/SECRET' } }, {});
        expect(event.request.url).toBe('https://a.example/legacy/[key]');
        vi.unstubAllEnvs();
    });
});

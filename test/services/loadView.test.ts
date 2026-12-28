import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as LoadView from '../../services/loadView';
import type * as ActivityTracker from '../../services/activityTracker';

const missingFile = () =>
    new TypeError(
        'Failed to fetch dynamically imported module: https://app.test/assets/SettingsModal-old.js'
    );

/** 'pending' if the promise has not settled yet. */
const stateOf = (promise: Promise<unknown>) =>
    Promise.race([
        promise.then(
            () => 'loaded',
            () => 'failed'
        ),
        vi.advanceTimersByTimeAsync(0).then(() => 'pending'),
    ]);

describe('loadView', () => {
    let view: typeof LoadView;
    let tracker: typeof ActivityTracker;
    let reload: ReturnType<typeof vi.fn<() => void>>;

    /** A fresh copy of the module, as after a page load. sessionStorage stays. */
    const openPage = async () => {
        vi.resetModules();
        tracker = await import('../../services/activityTracker');
        view = await import('../../services/loadView');
        reload = vi.fn<() => void>();
        view.page.reload = reload;
    };

    beforeEach(async () => {
        vi.useFakeTimers();
        sessionStorage.clear();
        await openPage();
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('returns the view when it loads', async () => {
        await expect(view.loadView(async () => 'view')).resolves.toBe('view');
        expect(reload).not.toHaveBeenCalled();
    });

    it('reloads once when the file is gone, and keeps the loading state meanwhile', async () => {
        const first = view.loadView(() => Promise.reject(missingFile()));
        const second = view.loadView(() => Promise.reject(missingFile()));
        expect(await stateOf(first)).toBe('pending');
        expect(await stateOf(second)).toBe('pending');
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('does not loop: a failure right after the reload goes to the error screen', async () => {
        void view.loadView(() => Promise.reject(missingFile()));
        await vi.advanceTimersByTimeAsync(0);
        expect(reload).toHaveBeenCalledTimes(1);

        await openPage();
        await expect(view.loadView(() => Promise.reject(missingFile()))).rejects.toThrow(
            'dynamically imported module'
        );
        expect(reload).not.toHaveBeenCalled();

        // A later deploy in the same tab can reload again.
        await openPage();
        await vi.advanceTimersByTimeAsync(view.RELOAD_GUARD_MS);
        void view.loadView(() => Promise.reject(missingFile()));
        await vi.advanceTimersByTimeAsync(0);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('waits for a save or a recording to finish before reloading', async () => {
        const endSave = tracker.beginActivity();
        const recorder = { state: 'recording' } as unknown as MediaRecorder;
        tracker.trackRecorder(recorder);

        const loading = view.loadView(() => Promise.reject(missingFile()));
        await vi.advanceTimersByTimeAsync(60_000);
        endSave();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(reload).not.toHaveBeenCalled();
        expect(await stateOf(loading)).toBe('pending');

        (recorder as { state: string }).state = 'inactive';
        await vi.advanceTimersByTimeAsync(view.IDLE_CHECK_MS);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('does not reload while offline', async () => {
        vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        await expect(view.loadView(() => Promise.reject(missingFile()))).rejects.toThrow();
        expect(reload).not.toHaveBeenCalled();
    });

    it('does not reload if it cannot note that it did', async () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        await expect(view.loadView(() => Promise.reject(missingFile()))).rejects.toThrow();
        expect(reload).not.toHaveBeenCalled();
    });

    it('throws any other error as usual', async () => {
        await expect(view.loadView(() => Promise.reject(new Error('a bug')))).rejects.toThrow(
            'a bug'
        );
        expect(reload).not.toHaveBeenCalled();
    });

    it.each([
        'Failed to fetch dynamically imported module: https://x/assets/a.js',
        'error loading dynamically imported module: https://x/assets/a.js',
        'Importing a module script failed.',
        "'text/html' is not a valid JavaScript MIME type.",
        'Unable to preload CSS for /assets/a.css',
    ])('recognises "%s"', (message) => {
        expect(view.isChunkLoadError(new Error(message))).toBe(true);
    });

    it.each([new Error('Failed to fetch'), new Error(''), null, undefined, 'text'])(
        'leaves %s alone',
        (error) => {
            expect(view.isChunkLoadError(error)).toBe(false);
        }
    );
});

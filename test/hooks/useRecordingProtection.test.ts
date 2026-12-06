import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useRecordingProtection } from '../../hooks/useRecordingProtection';

class FakeSentinel {
    released = false;
    release = vi.fn(async () => {
        this.released = true;
    });
}

let visibility: DocumentVisibilityState = 'visible';
const setVisibility = (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
};

const flush = () => act(async () => {});

describe('useRecordingProtection', () => {
    let sentinels: FakeSentinel[];
    let request: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        sentinels = [];
        request = vi.fn(async () => {
            const s = new FakeSentinel();
            sentinels.push(s);
            return s;
        });
        Object.defineProperty(navigator, 'wakeLock', {
            value: { request },
            configurable: true,
        });
        visibility = 'visible';
        Object.defineProperty(document, 'visibilityState', {
            get: () => visibility,
            configurable: true,
        });
    });

    afterEach(() => {
        delete (navigator as unknown as { wakeLock?: unknown }).wakeLock;
        vi.restoreAllMocks();
    });

    it('acquires a screen wake lock while active and releases it when inactive', async () => {
        const { rerender } = renderHook(({ active }) => useRecordingProtection(active), {
            initialProps: { active: false },
        });
        await flush();
        expect(request).not.toHaveBeenCalled();

        rerender({ active: true });
        await flush();
        expect(request).toHaveBeenCalledWith('screen');
        expect(sentinels).toHaveLength(1);

        rerender({ active: false });
        await flush();
        expect(sentinels[0].release).toHaveBeenCalled();
    });

    it('releases the wake lock on unmount', async () => {
        const { unmount } = renderHook(() => useRecordingProtection(true));
        await flush();
        unmount();
        expect(sentinels[0].release).toHaveBeenCalled();
    });

    it('re-acquires the wake lock when the page becomes visible again', async () => {
        renderHook(() => useRecordingProtection(true));
        await flush();
        expect(request).toHaveBeenCalledTimes(1);

        // The browser releases the lock when the page is hidden.
        sentinels[0].released = true;
        await act(async () => setVisibility('hidden'));
        expect(request).toHaveBeenCalledTimes(1);

        await act(async () => setVisibility('visible'));
        expect(request).toHaveBeenCalledTimes(2);

        // Still held: becoming visible again does not stack requests.
        await act(async () => setVisibility('visible'));
        expect(request).toHaveBeenCalledTimes(2);
    });

    it('does not re-acquire after it is no longer active', async () => {
        const { rerender } = renderHook(({ active }) => useRecordingProtection(active), {
            initialProps: { active: true },
        });
        await flush();
        rerender({ active: false });
        sentinels[0].released = true;
        await act(async () => setVisibility('visible'));
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('releases a lock that is granted after recording already ended', async () => {
        let resolve!: (s: FakeSentinel) => void;
        request.mockImplementationOnce(
            () =>
                new Promise<FakeSentinel>((r) => {
                    resolve = r;
                })
        );
        const { rerender } = renderHook(({ active }) => useRecordingProtection(active), {
            initialProps: { active: true },
        });
        rerender({ active: false });
        const late = new FakeSentinel();
        await act(async () => resolve(late));
        expect(late.release).toHaveBeenCalled();
    });

    it('keeps working when the wake lock is refused or unsupported', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        request.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
        const { unmount } = renderHook(() => useRecordingProtection(true));
        await flush();
        expect(warn).toHaveBeenCalled();
        unmount();

        delete (navigator as unknown as { wakeLock?: unknown }).wakeLock;
        const second = renderHook(() => useRecordingProtection(true));
        await flush();
        second.unmount();
    });

    it('registers a beforeunload prompt only while active', async () => {
        const add = vi.spyOn(window, 'addEventListener');
        const remove = vi.spyOn(window, 'removeEventListener');
        const { rerender } = renderHook(({ active }) => useRecordingProtection(active), {
            initialProps: { active: false },
        });
        expect(add.mock.calls.some(([type]) => type === 'beforeunload')).toBe(false);

        rerender({ active: true });
        const handler = add.mock.calls.find(([type]) => type === 'beforeunload')?.[1] as (
            e: Event
        ) => void;
        expect(handler).toBeTypeOf('function');

        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);

        rerender({ active: false });
        expect(remove).toHaveBeenCalledWith('beforeunload', handler);

        const after = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(after);
        expect(after.defaultPrevented).toBe(false);
    });
});

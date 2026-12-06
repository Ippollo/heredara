/**
 * useRecordingProtection - While a recording is in progress (or paused):
 * - keeps the screen awake with the Screen Wake Lock API, re-acquiring it when the
 *   page becomes visible again (the browser releases it whenever the page is hidden);
 * - asks for confirmation before the tab is closed or reloaded (beforeunload).
 *
 * Both are best effort: a missing API or a refused request never affects recording.
 */

import { useEffect } from 'react';

interface WakeLockSentinelLike {
    released: boolean;
    release: () => Promise<void>;
}

interface WakeLockLike {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
}

const getWakeLock = (): WakeLockLike | null => {
    if (typeof navigator === 'undefined') return null;
    const wakeLock = (navigator as Navigator & { wakeLock?: WakeLockLike }).wakeLock;
    return wakeLock && typeof wakeLock.request === 'function' ? wakeLock : null;
};

export function useRecordingProtection(active: boolean): void {
    useEffect(() => {
        if (!active) return;

        const onBeforeUnload = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            // Older browsers (and some mobile ones) still need returnValue set.
            event.returnValue = '';
            return '';
        };
        window.addEventListener('beforeunload', onBeforeUnload);

        let sentinel: WakeLockSentinelLike | null = null;
        let requesting = false;
        let stopped = false;

        const acquire = async () => {
            const wakeLock = getWakeLock();
            if (!wakeLock || stopped || requesting) return;
            if (sentinel && !sentinel.released) return;
            if (document.visibilityState !== 'visible') return;
            requesting = true;
            try {
                const lock = await wakeLock.request('screen');
                if (stopped) {
                    lock.release().catch(() => {});
                } else {
                    sentinel = lock;
                }
            } catch (err) {
                // Denied (battery saver, not visible, unsupported): recording goes on.
                console.warn('Screen wake lock unavailable:', err);
            } finally {
                requesting = false;
            }
        };

        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') acquire();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        acquire();

        return () => {
            stopped = true;
            window.removeEventListener('beforeunload', onBeforeUnload);
            document.removeEventListener('visibilitychange', onVisibilityChange);
            if (sentinel && !sentinel.released) sentinel.release().catch(() => {});
            sentinel = null;
        };
    }, [active]);
}

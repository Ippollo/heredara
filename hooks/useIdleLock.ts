import { useEffect, useRef } from 'react';

/** Lock the app after this long without user input (also while the tab is hidden). */
export const AUTO_LOCK_IDLE_MS = 5 * 60 * 1000;

const CHECK_INTERVAL_MS = 15 * 1000;
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel'] as const;

interface UseIdleLockOptions {
    /** Only runs while true (a passcode is set and the app is unlocked). */
    enabled: boolean;
    /** Checked before locking; while it returns true the idle clock is held at zero. */
    isBusy: () => boolean;
    onLock: () => void;
    timeoutMs?: number;
}

/**
 * Calls onLock after `timeoutMs` without pointer, key or touch input. A hidden tab
 * gets no input, so it locks once it has been hidden that long (checked again the
 * moment it becomes visible, since background timers can be paused). Never locks
 * while isBusy() is true: a recording or save in progress keeps the app open, and
 * the full timeout starts again when it ends.
 */
export function useIdleLock({
    enabled,
    isBusy,
    onLock,
    timeoutMs = AUTO_LOCK_IDLE_MS,
}: UseIdleLockOptions): void {
    const isBusyRef = useRef(isBusy);
    const onLockRef = useRef(onLock);
    isBusyRef.current = isBusy;
    onLockRef.current = onLock;

    useEffect(() => {
        if (!enabled) return;

        let lastActivity = Date.now();
        const markActive = () => {
            lastActivity = Date.now();
        };

        const check = () => {
            if (isBusyRef.current()) {
                lastActivity = Date.now();
                return;
            }
            if (Date.now() - lastActivity >= timeoutMs) {
                onLockRef.current();
            }
        };

        const onVisibility = () => {
            if (document.visibilityState === 'visible') check();
        };

        INPUT_EVENTS.forEach((type) =>
            window.addEventListener(type, markActive, { passive: true, capture: true })
        );
        document.addEventListener('visibilitychange', onVisibility);
        const interval = window.setInterval(check, Math.min(CHECK_INTERVAL_MS, timeoutMs));

        return () => {
            INPUT_EVENTS.forEach((type) =>
                window.removeEventListener(type, markActive, { capture: true })
            );
            document.removeEventListener('visibilitychange', onVisibility);
            window.clearInterval(interval);
        };
    }, [enabled, timeoutMs]);
}

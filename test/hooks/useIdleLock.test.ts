import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useIdleLock, AUTO_LOCK_IDLE_MS } from '../../hooks/useIdleLock';
import { beginActivity, isActivityInProgress, trackRecorder } from '../../services/activityTracker';

const MINUTE = 60 * 1000;

let busy = false;
const onLock = vi.fn();
const render = (enabled = true) =>
    renderHook(({ e }) => useIdleLock({ enabled: e, isBusy: () => busy, onLock }), {
        initialProps: { e: enabled },
    });

const setVisibility = (state: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
    vi.useFakeTimers();
    busy = false;
    onLock.mockReset();
});

afterEach(() => {
    setVisibility('visible');
    vi.useRealTimers();
});

describe('useIdleLock', () => {
    it('times out after 5 minutes', () => {
        expect(AUTO_LOCK_IDLE_MS).toBe(5 * MINUTE);
    });

    it('locks after the timeout without input', () => {
        render();
        vi.advanceTimersByTime(4 * MINUTE);
        expect(onLock).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1 * MINUTE + 15000);
        expect(onLock).toHaveBeenCalled();
    });

    it.each(['pointerdown', 'keydown', 'touchstart'])('%s resets the idle clock', (type) => {
        render();
        vi.advanceTimersByTime(4 * MINUTE);
        window.dispatchEvent(new Event(type));
        vi.advanceTimersByTime(4 * MINUTE);
        expect(onLock).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1 * MINUTE + 15000);
        expect(onLock).toHaveBeenCalled();
    });

    it('never locks while busy (recording or saving), then waits a full timeout', () => {
        render();
        busy = true;
        vi.advanceTimersByTime(30 * MINUTE);
        expect(onLock).not.toHaveBeenCalled();

        busy = false;
        vi.advanceTimersByTime(4 * MINUTE);
        expect(onLock).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1 * MINUTE + 15000);
        expect(onLock).toHaveBeenCalled();
    });

    it('locks on return when the tab was hidden longer than the timeout', () => {
        render();
        setVisibility('hidden');
        // Background timers may not run at all; only the clock moves.
        vi.setSystemTime(Date.now() + 6 * MINUTE);
        setVisibility('visible');
        expect(onLock).toHaveBeenCalledTimes(1);
    });

    it('does not lock on return after a short absence', () => {
        render();
        setVisibility('hidden');
        vi.setSystemTime(Date.now() + 2 * MINUTE);
        setVisibility('visible');
        expect(onLock).not.toHaveBeenCalled();
    });

    it('does not lock on return from a hidden tab while a recording runs', () => {
        render();
        busy = true;
        setVisibility('hidden');
        vi.setSystemTime(Date.now() + 20 * MINUTE);
        setVisibility('visible');
        expect(onLock).not.toHaveBeenCalled();
    });

    it('does nothing when disabled (no passcode, or already locked)', () => {
        render(false);
        vi.advanceTimersByTime(30 * MINUTE);
        expect(onLock).not.toHaveBeenCalled();
    });
});

describe('activityTracker', () => {
    it('is busy while a tracked recorder is recording', () => {
        const recorder = { state: 'recording' } as MediaRecorder;
        trackRecorder(recorder);
        expect(isActivityInProgress()).toBe(true);
        (recorder as { state: string }).state = 'paused';
        expect(isActivityInProgress()).toBe(true);
        (recorder as { state: string }).state = 'inactive';
        expect(isActivityInProgress()).toBe(false);
    });

    it('is busy until every task has ended (ending twice is harmless)', () => {
        const endA = beginActivity();
        const endB = beginActivity();
        endA();
        endA();
        expect(isActivityInProgress()).toBe(true);
        endB();
        expect(isActivityInProgress()).toBe(false);
    });
});

/**
 * useRecordingLeaveGuard - Asks before in-app navigation ends a recording.
 *
 * Switching views unmounts the Recorder, so while a recording is in progress or
 * paused, navigation (sidebar, bottom bar, Settings, browser Back) is held and the
 * user chooses: Stop and save / Discard / Keep recording.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getActiveRecordingControls, isLeaveRisky } from '../services/recordingGuard';

interface PendingLeave {
    action: () => void;
    canSave: boolean;
}

export function useRecordingLeaveGuard<V extends string>(view: V, setView: (view: V) => void) {
    const [pending, setPending] = useState<PendingLeave | null>(null);
    const viewRef = useRef(view);
    useEffect(() => {
        viewRef.current = view;
    }, [view]);

    /** Runs the action now, or after the user confirms if a recording would end. */
    const requestLeave = useCallback((action: () => void) => {
        if (!isLeaveRisky()) {
            action();
            return;
        }
        setPending({ action, canSave: !!getActiveRecordingControls() });
    }, []);

    /** setView that asks first; staying on the same view never asks. */
    const guardedSetView = useCallback(
        (next: V) => {
            if (next === viewRef.current) {
                setView(next);
                return;
            }
            requestLeave(() => setView(next));
        },
        [requestLeave, setView]
    );

    /**
     * For popstate (browser or hardware Back). The URL has already changed, so while
     * a recording is at risk the current view's history entry is put back and the
     * user is asked. Returns true if the navigation was held.
     */
    const interceptHistoryNavigation = useCallback(
        (target: V): boolean => {
            const current = viewRef.current;
            if (target === current || !isLeaveRisky()) return false;
            window.history.pushState(
                { view: current },
                '',
                `/${current === 'home' ? '' : current}`
            );
            requestLeave(() => setView(target));
            return true;
        },
        [requestLeave, setView]
    );

    // Stop and save follows the normal pipeline, which opens the Journal on the new entry.
    const stopAndSave = useCallback(() => {
        getActiveRecordingControls()?.stopAndSave();
        setPending(null);
    }, []);

    const discard = useCallback(() => {
        const action = pending?.action;
        getActiveRecordingControls()?.discard();
        setPending(null);
        action?.();
    }, [pending]);

    const keepRecording = useCallback(() => setPending(null), []);

    return {
        guardedSetView,
        requestLeave,
        interceptHistoryNavigation,
        leaveDialog: pending
            ? { canSave: pending.canSave, stopAndSave, discard, keepRecording }
            : null,
    };
}

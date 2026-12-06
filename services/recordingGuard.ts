/**
 * recordingGuard - Lets app navigation ask about, and act on, a recording in progress.
 *
 * The main recorder registers its controls while it is recording or paused, so the
 * leave dialog can stop and save it or discard it. The onboarding and legacy
 * dedication recorders do not register controls, but every recorder is tracked by
 * activityTracker, so leaving is still guarded for them.
 */

import { isRecordingInProgress } from './activityTracker';

export interface RecordingControls {
    stopAndSave: () => void;
    discard: () => void;
}

let activeControls: RecordingControls | null = null;

export const setActiveRecordingControls = (controls: RecordingControls) => {
    activeControls = controls;
};

/** Clears the controls only if they are still the given ones. */
export const clearActiveRecordingControls = (controls: RecordingControls) => {
    if (activeControls === controls) activeControls = null;
};

export const getActiveRecordingControls = (): RecordingControls | null => activeControls;

/** True while leaving the current view would end a recording (recording or paused). */
export const isLeaveRisky = (): boolean => !!activeControls || isRecordingInProgress();

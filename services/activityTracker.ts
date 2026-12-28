/**
 * Tracks work that the idle auto-lock and the reload after a deploy (loadView) must not
 * interrupt: recordings in progress, entry saves and entries being processed. Module-level so that any recorder or save in the app
 * can report itself without being wired to the lock.
 */

const recorders = new Set<MediaRecorder>();
let activeTasks = 0;

/** Register a MediaRecorder; it counts as busy until its state is 'inactive'. */
export const trackRecorder = (recorder: MediaRecorder): void => {
    recorders.add(recorder);
};

/**
 * Mark a task as running. Returns a function that ends it (safe to call twice).
 */
export const beginActivity = (): (() => void) => {
    activeTasks++;
    let ended = false;
    return () => {
        if (ended) return;
        ended = true;
        activeTasks--;
    };
};

export const isRecordingInProgress = (): boolean => {
    let recording = false;
    for (const recorder of recorders) {
        if (recorder.state === 'inactive') recorders.delete(recorder);
        else recording = true;
    }
    return recording;
};

/** True while any tracked recording or task is running. */
export const isActivityInProgress = (): boolean => activeTasks > 0 || isRecordingInProgress();

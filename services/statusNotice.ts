/**
 * statusNotice - Lets plain service code show a toast in the in-app status area.
 *
 * `pushMessage` only exists inside React (StatusIndicator's provider). The provider
 * registers itself here, so a service such as the sign-out flow can show a short notice
 * without a hook. With no provider mounted (tests, early startup) nothing is shown.
 */

export type StatusNoticeType = 'idle' | 'success' | 'error' | 'offline';
type Listener = (type: StatusNoticeType, message: string) => void;

let listener: Listener | null = null;

/** Registers the one listener; returns the function that removes it. */
export const onStatusNotice = (next: Listener): (() => void) => {
    listener = next;
    return () => {
        if (listener === next) listener = null;
    };
};

/** Shows the notice. Returns false when nothing could display it. */
export const emitStatusNotice = (type: StatusNoticeType, message: string): boolean => {
    if (!listener) return false;
    listener(type, message);
    return true;
};

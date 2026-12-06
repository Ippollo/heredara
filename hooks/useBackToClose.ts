/**
 * useBackToClose - Makes browser or hardware Back close an open overlay (Settings, the
 * image lightbox) before it changes views. Meant for modal overlays, of which only one
 * stack is open at a time; inline expanded entry cards don't use it (several can be open,
 * and each would leave a history entry behind).
 *
 * While `open` is true one extra history entry (same URL, state.overlay = depth) sits on
 * top. Back pops it and the topmost open overlay closes. Closing with its own button
 * goes back one step so the extra entry doesn't linger. If the component unmounts
 * because the view changed, the entry is left alone (the new view's entry is on top).
 */

import { useEffect, useRef } from 'react';

/** Open overlays, oldest first; only the last one answers Back. */
const stack: symbol[] = [];
/** A release waiting one tick, so a StrictMode remount can reuse the entry. */
let pendingRelease: { timer: ReturnType<typeof setTimeout>; id: number } | null = null;
let nextId = 1;

export function useBackToClose(open: boolean, onClose: () => void): void {
    const closeRef = useRef(onClose);
    useEffect(() => {
        closeRef.current = onClose;
    }, [onClose]);

    useEffect(() => {
        if (!open) return;
        const token = Symbol('overlay');
        stack.push(token);
        const depth = stack.length;
        let id: number;

        if (pendingRelease && window.history.state?.overlayId === pendingRelease.id) {
            id = pendingRelease.id;
            clearTimeout(pendingRelease.timer);
            pendingRelease = null;
        } else {
            id = nextId++;
            window.history.pushState(
                { ...window.history.state, overlay: depth, overlayId: id },
                ''
            );
        }

        let closedByBack = false;
        const onPop = () => {
            if (stack[stack.length - 1] !== token) return;
            closedByBack = true;
            closeRef.current();
        };
        window.addEventListener('popstate', onPop);

        return () => {
            window.removeEventListener('popstate', onPop);
            const at = stack.indexOf(token);
            if (at !== -1) stack.splice(at, 1);
            if (closedByBack) return;
            const timer = setTimeout(() => {
                pendingRelease = null;
                if (window.history.state?.overlayId === id) window.history.back();
            }, 0);
            pendingRelease = { timer, id };
        };
    }, [open]);
}

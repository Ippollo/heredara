/**
 * useFocusTrap - Keyboard behaviour for an open modal.
 *
 * While the modal is mounted (or `active` is true):
 * - focus moves to the first focusable element inside it (unless something inside already
 *   has focus, e.g. an autoFocus input; an element with `data-autofocus` wins);
 * - Tab and Shift+Tab wrap around inside it;
 * - Escape calls `onEscape` (leave it out for a modal that can't be dismissed, or pass a
 *   function that does nothing while closing is not allowed);
 * - when it closes, focus returns to the element that opened it.
 *
 * Keys are handled on the container, so a dialog opened on top of it (a ConfirmDialog is
 * portalled to the body) answers its own Escape and Tab and this modal does not also
 * close. Give the container `tabIndex={-1}` so a click on empty space inside it keeps
 * focus in the modal and Escape keeps working.
 */

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function getFocusable(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.closest('[hidden], [inert], [aria-hidden="true"]')
    );
}

interface FocusTrapOptions {
    /** Turn the trap off without unmounting (default true). */
    active?: boolean;
    /** Called when Escape is pressed inside the modal. */
    onEscape?: () => void;
}

export function useFocusTrap(
    containerRef: RefObject<HTMLElement | null>,
    { active = true, onEscape }: FocusTrapOptions = {}
): void {
    const escapeRef = useRef(onEscape);
    useEffect(() => {
        escapeRef.current = onEscape;
    }, [onEscape]);

    useEffect(() => {
        const container = containerRef.current;
        if (!active || !container) return;

        const opener =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;

        if (!container.contains(document.activeElement)) {
            const preferred = container.querySelector<HTMLElement>('[data-autofocus]');
            const target = preferred ?? getFocusable(container)[0] ?? container;
            target.focus();
        }

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (e.defaultPrevented || !escapeRef.current) return;
                e.preventDefault();
                e.stopPropagation();
                escapeRef.current();
                return;
            }
            if (e.key !== 'Tab') return;
            const items = getFocusable(container);
            if (items.length === 0) {
                e.preventDefault();
                container.focus();
                return;
            }
            const first = items[0];
            const last = items[items.length - 1];
            const current = document.activeElement;
            if (e.shiftKey && (current === first || current === container)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && current === last) {
                e.preventDefault();
                first.focus();
            } else if (!container.contains(current)) {
                e.preventDefault();
                (e.shiftKey ? last : first).focus();
            }
        };

        container.addEventListener('keydown', onKeyDown);
        return () => {
            container.removeEventListener('keydown', onKeyDown);
            if (opener && opener.isConnected) opener.focus();
        };
    }, [containerRef, active]);
}

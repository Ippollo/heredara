/**
 * ConfirmDialog - A small in-app replacement for window.confirm.
 *
 * `useConfirm()` returns `confirm(options)`, which resolves true or false, and a
 * `confirmDialog` element the caller renders once. Focus starts on the safe (cancel)
 * button, and Escape cancels.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../hooks/useFocusTrap';

export interface ConfirmOptions {
    title: string;
    message?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    /** Styles the confirm button as a destructive action. */
    destructive?: boolean;
}

interface ConfirmDialogProps extends ConfirmOptions {
    onConfirm: () => void;
    onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
    title,
    message,
    confirmLabel = 'OK',
    cancelLabel = 'Cancel',
    destructive = false,
    onConfirm,
    onCancel,
}) => {
    const cancelRef = useRef<HTMLButtonElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    // Keeps Tab inside the dialog and puts focus back where it was when it closes.
    useFocusTrap(dialogRef);
    useEffect(() => {
        cancelRef.current?.focus();
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onCancel();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onCancel]);

    return createPortal(
        <div
            ref={dialogRef}
            tabIndex={-1}
            className="fixed inset-0 z-100 bg-brand-900/40 backdrop-blur-sm flex items-center justify-center p-4 outline-none"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
            aria-describedby={message ? 'confirm-dialog-message' : undefined}
        >
            <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-brand-100 p-6 flex flex-col gap-5">
                <h2
                    id="confirm-dialog-title"
                    className="font-serif text-xl font-bold text-brand-900"
                >
                    {title}
                </h2>
                {message && (
                    <p
                        id="confirm-dialog-message"
                        className="text-sm text-brand-600 leading-relaxed"
                    >
                        {message}
                    </p>
                )}
                <div className="flex flex-col gap-2">
                    <button
                        ref={cancelRef}
                        type="button"
                        className="w-full py-3 rounded-xl font-bold text-sm bg-brand-50 text-brand-700 hover:bg-brand-100 border border-brand-100 transition-colors"
                        onClick={onCancel}
                    >
                        {cancelLabel}
                    </button>
                    <button
                        type="button"
                        className={
                            destructive
                                ? 'w-full py-3 rounded-xl font-bold text-sm text-red-600 hover:bg-red-50 border border-red-100 transition-colors'
                                : 'w-full py-3 rounded-xl font-bold text-sm bg-brand-600 text-white hover:bg-brand-700 transition-colors'
                        }
                        onClick={onConfirm}
                    >
                        {confirmLabel}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
};

interface PendingConfirm {
    options: ConfirmOptions;
    resolve: (value: boolean) => void;
}

/** Async confirm. A second call while one is open cancels the first. */
export function useConfirm() {
    const [pending, setPending] = useState<PendingConfirm | null>(null);
    const pendingRef = useRef<PendingConfirm | null>(null);

    const settle = useCallback((value: boolean) => {
        const current = pendingRef.current;
        pendingRef.current = null;
        setPending(null);
        current?.resolve(value);
    }, []);

    const confirm = useCallback((options: ConfirmOptions) => {
        pendingRef.current?.resolve(false);
        return new Promise<boolean>((resolve) => {
            const next = { options, resolve };
            pendingRef.current = next;
            setPending(next);
        });
    }, []);

    // A dialog that is still open when its owner goes away counts as cancelled.
    useEffect(
        () => () => {
            pendingRef.current?.resolve(false);
            pendingRef.current = null;
        },
        []
    );

    const onConfirm = useCallback(() => settle(true), [settle]);
    const onCancel = useCallback(() => settle(false), [settle]);

    const confirmDialog = pending ? (
        <ConfirmDialog {...pending.options} onConfirm={onConfirm} onCancel={onCancel} />
    ) : null;

    return { confirm, confirmDialog };
}

export default ConfirmDialog;

/**
 * RecordingDialogs - In-app dialogs that protect a recording:
 * - RecordingLeaveDialog: shown when navigating away while recording or paused.
 * - RecoveredRecordingDialog: offers a recording left unfinished by a closed tab,
 *   a reload or a crash.
 */

import React, { useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { Mic, AlertTriangle } from 'lucide-react';
import { formatTime } from '../services/utils';
import { useConfirm } from './ConfirmDialog';

const panelClass =
    'w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-brand-100 p-6 flex flex-col gap-5 animate-in fade-in zoom-in-95 duration-200';
const primaryButtonClass =
    'w-full py-3 rounded-xl font-bold text-sm bg-brand-600 text-white hover:bg-brand-700 transition-colors disabled:opacity-50';
const secondaryButtonClass =
    'w-full py-3 rounded-xl font-bold text-sm bg-brand-50 text-brand-700 hover:bg-brand-100 border border-brand-100 transition-colors disabled:opacity-50';
const dangerButtonClass =
    'w-full py-3 rounded-xl font-bold text-sm text-red-600 hover:bg-red-50 border border-red-100 transition-colors disabled:opacity-50';

/**
 * Modal overlay with a focus trap. `onEscape` is only for a SAFE action (stay, keep
 * recording); leave it out and Escape does nothing.
 */
const Overlay: React.FC<{
    labelId: string;
    onEscape?: () => void;
    children: React.ReactNode;
}> = ({ labelId, onEscape, children }) => {
    const dialogRef = useRef<HTMLDivElement>(null);
    useFocusTrap(dialogRef, { onEscape: onEscape ?? (() => {}) });
    return (
        <div
            ref={dialogRef}
            className="fixed inset-0 z-90 bg-brand-900/40 backdrop-blur-sm flex items-center justify-center p-4 outline-none"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={labelId}
            tabIndex={-1}
        >
            {children}
        </div>
    );
};

interface RecordingLeaveDialogProps {
    /** False when the recorder in use cannot be saved from here (onboarding, legacy). */
    canSave: boolean;
    onStopAndSave: () => void;
    onDiscard: () => void;
    onKeepRecording: () => void;
}

export const RecordingLeaveDialog: React.FC<RecordingLeaveDialogProps> = ({
    canSave,
    onStopAndSave,
    onDiscard,
    onKeepRecording,
}) => {
    return (
        <Overlay labelId="recording-leave-title" onEscape={onKeepRecording}>
            <div className={panelClass}>
                <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-red-50 text-red-500">
                        <Mic className="w-5 h-5" />
                    </div>
                    <h2
                        id="recording-leave-title"
                        className="font-serif text-xl font-bold text-brand-900"
                    >
                        Recording in progress
                    </h2>
                </div>
                <p className="text-sm text-brand-600 leading-relaxed">
                    {canSave
                        ? 'Leaving this page ends your recording. Save it as an entry, discard it, or keep recording.'
                        : 'Leaving this page ends this recording and it will not be kept.'}
                </p>
                <div className="flex flex-col gap-2">
                    {canSave && (
                        <button
                            type="button"
                            className={primaryButtonClass}
                            onClick={onStopAndSave}
                        >
                            Stop and save
                        </button>
                    )}
                    <button
                        data-autofocus
                        type="button"
                        className={secondaryButtonClass}
                        onClick={onKeepRecording}
                    >
                        Keep recording
                    </button>
                    <button type="button" className={dangerButtonClass} onClick={onDiscard}>
                        {canSave ? 'Discard recording' : 'Leave without saving'}
                    </button>
                </div>
            </div>
        </Overlay>
    );
};

interface RecoveredRecordingDialogProps {
    durationMs: number;
    startedAt: number;
    promptText?: string;
    busy: boolean;
    onSave: () => void;
    onDiscard: () => void;
}

export const RecoveredRecordingDialog: React.FC<RecoveredRecordingDialogProps> = ({
    durationMs,
    startedAt,
    promptText,
    busy,
    onSave,
    onDiscard,
}) => {
    const date = new Date(startedAt).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
    });
    const { confirm, confirmDialog } = useConfirm();
    const handleDiscard = async () => {
        const ok = await confirm({
            title: 'Discard the recovered recording?',
            message: 'It cannot be recovered again.',
            confirmLabel: 'Discard',
            cancelLabel: 'Keep it',
            destructive: true,
        });
        if (ok) onDiscard();
    };

    return (
        <Overlay labelId="recovered-recording-title">
            <div className={panelClass}>
                <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-amber-50 text-amber-600">
                        <AlertTriangle className="w-5 h-5" />
                    </div>
                    <h2
                        id="recovered-recording-title"
                        className="font-serif text-xl font-bold text-brand-900"
                    >
                        Recovered recording
                    </h2>
                </div>
                <p className="text-sm text-brand-600 leading-relaxed">
                    A recording was interrupted before it was saved:{' '}
                    <span className="font-bold text-brand-800">
                        {formatTime(Math.round(durationMs / 1000))}
                    </span>
                    , started {date}.
                </p>
                {promptText && (
                    <p className="text-sm font-serif italic text-brand-600">"{promptText}"</p>
                )}
                <div className="flex flex-col gap-2">
                    <button
                        type="button"
                        className={primaryButtonClass}
                        onClick={onSave}
                        disabled={busy}
                    >
                        Save as entry
                    </button>
                    <button
                        type="button"
                        className={dangerButtonClass}
                        onClick={handleDiscard}
                        disabled={busy}
                    >
                        Discard
                    </button>
                </div>
            </div>
            {confirmDialog}
        </Overlay>
    );
};

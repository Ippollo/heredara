/**
 * Recorder - Main audio/text entry component
 *
 * Refactored to use custom hook and sub-components.
 * Original: 637 lines → Refactored: ~280 lines
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { LivingLines } from './ProcessingAnimations';
import { RecorderState, Prompt } from '../types';
import { useAudioRecorder, MIN_RECORDING_SECONDS } from '../hooks/useAudioRecorder';
import { useMicrophones } from '../hooks/useMicrophones';
import { useConfirm } from './ConfirmDialog';
import { MicrophoneMenu, RecorderAudioMode, RecorderToolbar } from './recorder-modes';
import { useJournal } from '../contexts/JournalContext';
import { useProcessingProgress, DEFAULT_PROCESSING_MESSAGE } from '../hooks/useProcessingProgress';
import { useStatus } from './StatusIndicator';
import { checkUploadSize } from '../services/utils/uploadLimits';
import { useAuth } from '../contexts/AuthContext';
import { loadTextDraft, saveTextDraft, clearTextDraft } from '../services/unsavedWork';

interface RecorderProps {
    onRecordingComplete: (audioBlob: Blob, duration: number) => void;
    onTextComplete: (text: string) => void;
    recorderState: RecorderState;
    setRecorderState: (state: RecorderState) => void;
    selectedPrompt: Prompt | null;
    selectedInputId: string;
    onInputIdChange: (id: string) => void;
    className?: string;
    variant?: 'default' | 'dark';
    onClearPrompt?: () => void;
}

const Recorder: React.FC<RecorderProps> = ({
    onRecordingComplete,
    onTextComplete,
    recorderState,
    setRecorderState,
    selectedPrompt,
    selectedInputId,
    onInputIdChange,
    className = '',
    variant = 'default',
    onClearPrompt,
}) => {
    // Processing progress
    const { processingEntry } = useJournal();
    const { user } = useAuth();
    const { pushMessage } = useStatus();
    const { confirm, confirmDialog } = useConfirm();
    const { progress, message } = useProcessingProgress(
        processingEntry?.processingStage,
        recorderState === RecorderState.Processing
    );

    // Mode state
    // A half-written text entry from before (kept on this device) reopens in text mode.
    const [restoredDraft] = useState(() => loadTextDraft(user?.uid));
    const [mode, setMode] = useState<'audio' | 'text'>(restoredDraft.trim() ? 'text' : 'audio');

    // Text entry state
    const [textEntry, setTextEntry] = useState(restoredDraft);
    const textEntryRef = useRef(textEntry);
    textEntryRef.current = textEntry;
    const uid = user?.uid;
    const editorRef = useRef<HTMLTextAreaElement>(null);

    // File input ref
    const audioInputRef = useRef<HTMLInputElement>(null);

    // Microphone. A remembered one that isn't connected right now is skipped, not forgotten:
    // the default is used, and the choice applies again once it is plugged back in.
    const { microphones, defaultLabel, refresh: refreshMicrophones } = useMicrophones();
    const inputId =
        microphones.length === 0 || microphones.some((m) => m.id === selectedInputId)
            ? selectedInputId
            : 'default';

    // Audio recorder hook
    const audioRecorder = useAudioRecorder({
        selectedInputId: inputId,
        onRecordingComplete: (blob, duration) => {
            onRecordingComplete(blob, duration);
            clearState();
        },
        onError: (error) => pushMessage('error', error),
        onClearPrompt,
        confirmSaveSilent: () =>
            confirm({
                title: 'No speech detected',
                message:
                    'No speech was detected in this recording. Save it anyway? If you keep it for later, it will be offered for recovery.',
                confirmLabel: 'Save anyway',
                cancelLabel: 'Keep for later',
            }),
        confirmKeepShort: () =>
            confirm({
                title: 'Short recording',
                message: `This recording is under ${MIN_RECORDING_SECONDS} seconds. Keep it anyway?`,
                confirmLabel: 'Keep',
                cancelLabel: 'Discard',
            }),
        setRecorderState,
        userId: user?.uid,
        promptText: selectedPrompt?.text,
    });

    // The first recording is when the browser starts sharing microphone names.
    const isCapturing =
        recorderState === RecorderState.Recording || recorderState === RecorderState.Paused;
    useEffect(() => {
        if (isCapturing) void refreshMicrophones();
    }, [isCapturing, refreshMicrophones]);

    const { discardRecording } = audioRecorder;
    const handleDiscardRecording = useCallback(async () => {
        const ok = await confirm({
            title: 'Discard this recording?',
            message: 'It cannot be recovered.',
            confirmLabel: 'Discard',
            cancelLabel: 'Keep recording',
            destructive: true,
        });
        if (ok) discardRecording();
    }, [discardRecording, confirm]);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            audioRecorder.cleanup();
        };
        // Unmount-only cleanup; re-running on audioRecorder changes would stop an active recording.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Auto-focus text editor
    useEffect(() => {
        if (recorderState === RecorderState.Idle && mode === 'text') {
            setTimeout(() => {
                if (editorRef.current) {
                    editorRef.current.focus();
                }
            }, 50);
        }
    }, [recorderState, mode, selectedPrompt]);

    // Keep the draft on this device while typing (debounced), and once more on unmount
    // so switching views right after typing loses nothing.
    useEffect(() => {
        const timer = setTimeout(() => saveTextDraft(uid, textEntry), 500);
        return () => clearTimeout(timer);
    }, [uid, textEntry]);
    useEffect(() => {
        return () => saveTextDraft(uid, textEntryRef.current);
    }, [uid]);

    // Clear all state
    const clearState = useCallback(() => {
        setTextEntry('');
        textEntryRef.current = '';
        clearTextDraft(uid);
    }, [uid]);

    // Audio file import
    const handleAudioSelect = useCallback(
        async (e: React.ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            if (!file) return;

            const sizeError = checkUploadSize(file, 'audio');
            if (sizeError) {
                pushMessage('error', sizeError);
                e.target.value = '';
                return;
            }

            setRecorderState(RecorderState.Processing);

            try {
                const url = URL.createObjectURL(file);
                const audio = new Audio(url);

                audio.onloadedmetadata = () => {
                    onRecordingComplete(file, audio.duration || 0);
                    clearState();
                    URL.revokeObjectURL(url);
                };

                audio.onerror = () => {
                    if (file.type.startsWith('audio/')) {
                        onRecordingComplete(file, 0);
                        clearState();
                    } else {
                        pushMessage('error', 'Invalid audio file format.');
                        setRecorderState(RecorderState.Idle);
                    }
                    URL.revokeObjectURL(url);
                };
            } catch {
                pushMessage('error', 'Failed to load audio file.');
                setRecorderState(RecorderState.Idle);
            }

            if (e.target) e.target.value = '';
        },
        [onRecordingComplete, clearState, setRecorderState, pushMessage]
    );

    // Text entry
    const hasText = textEntry.trim().length > 0;

    const submitTextEntry = useCallback(() => {
        if (!textEntry.trim() || recorderState === RecorderState.Processing) return;
        setRecorderState(RecorderState.Processing);
        onTextComplete(textEntry);
        clearState();
    }, [textEntry, recorderState, onTextComplete, clearState, setRecorderState]);

    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                submitTextEntry();
            }
        },
        [submitTextEntry]
    );

    // Computed values
    const isDarkVariant = variant === 'dark';
    const isDark = isDarkVariant && mode === 'audio';

    const containerClass = isDark
        ? 'bg-brand-900 border-brand-800 shadow-brand-900/50'
        : 'bg-white border-brand-100 shadow-brand-100/50';
    const textColor = isDark ? 'text-white' : 'text-brand-800';
    const visualizerColor = isDark ? '#eaddd7' : '#a18072';

    return (
        <div
            className={`
            rounded-3xl shadow-xl overflow-hidden relative flex flex-col transition-all duration-500 border
            ${containerClass}
            ${selectedPrompt ? 'ring-4 ring-brand-50/80' : ''}
            ${className}
        `}
        >
            <input
                type="file"
                ref={audioInputRef}
                onChange={handleAudioSelect}
                className="hidden"
                accept="audio/*"
                title="Select audio file"
            />

            {/* Processing Overlay */}
            {recorderState === RecorderState.Processing && (
                <div
                    className={`absolute inset-0 z-50 backdrop-blur-sm flex flex-col items-center justify-center animate-in fade-in duration-700 ${isDark ? 'bg-brand-900/90 text-white' : 'bg-white/90 text-brand-800'}`}
                >
                    <LivingLines className="w-20 mb-6" />

                    {/* Progress bar */}
                    <div className="w-full max-w-xs mb-6">
                        <div
                            className={`relative h-1.5 rounded-full overflow-hidden ${isDark ? 'bg-brand-800' : 'bg-paper-200'}`}
                            role="progressbar"
                            aria-valuenow={Math.round(progress)}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label="Processing progress"
                        >
                            <div
                                className="absolute inset-y-0 left-0 bg-linear-to-r from-brand-400 via-brand-500 to-brand-600 rounded-full transition-[width] duration-300 ease-out"
                                style={{ width: `${progress}%` }}
                            />
                            <div
                                className="absolute inset-0 bg-linear-to-r from-transparent via-white/20 to-transparent animate-shimmer"
                                style={{ backgroundSize: '200% 100%' }}
                            />
                        </div>
                    </div>

                    <span className="text-xl font-serif">
                        {message || DEFAULT_PROCESSING_MESSAGE}
                    </span>
                </div>
            )}

            {/* Prompt Header */}
            <AnimatePresence>
                {selectedPrompt && (
                    <motion.div
                        key={selectedPrompt.id}
                        initial={{ opacity: 0, height: 0, y: -20 }}
                        animate={{ opacity: 1, height: 'auto', y: 0 }}
                        exit={{ opacity: 0, height: 0, y: -20 }}
                        transition={{ duration: 0.4, ease: 'easeInOut' }}
                        className={`border-b relative shrink-0 overflow-hidden ${isDark ? 'bg-brand-500/60 border-brand-500' : 'bg-brand-50/50 border-brand-50'}`}
                    >
                        <div className="p-6 relative z-10 text-center">
                            <p
                                className={`font-serif italic text-xl md:text-2xl leading-tight ${textColor}`}
                            >
                                "{selectedPrompt.text}"
                            </p>
                            <div className="mt-2 flex justify-center">
                                <span
                                    className={`text-[10px] font-bold uppercase tracking-widest px-3 py-1 rounded-full shadow-sm ${isDark ? 'bg-brand-800 text-brand-200 border-brand-700' : 'bg-white text-brand-600 border border-brand-100'}`}
                                >
                                    {selectedPrompt.category}
                                </span>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Main Interface */}
            <div
                className={`flex-1 relative flex flex-col overflow-hidden transition-colors duration-500 ease-in-out ${isDark ? 'bg-brand-900' : 'bg-white'}`}
            >
                <div className="flex-1 relative w-full flex flex-col">
                    {/* Audio Mode. In the normal flow, so its height sets the box's minimum. */}
                    <div
                        className={`relative flex-1 flex flex-col transition-all duration-500 ease-in-out ${mode === 'audio' ? 'opacity-100 translate-y-0 visible z-10' : 'opacity-0 -translate-y-4 invisible z-0 pointer-events-none'}`}
                    >
                        <RecorderAudioMode
                            recorderState={recorderState}
                            timer={audioRecorder.timer}
                            analyser={audioRecorder.analyser}
                            isDark={isDark}
                            visualizerColor={visualizerColor}
                            onStartRecording={audioRecorder.startRecording}
                            onStopRecording={audioRecorder.stopRecording}
                            onPauseRecording={audioRecorder.pauseRecording}
                            onResumeRecording={audioRecorder.resumeRecording}
                            onDiscardRecording={handleDiscardRecording}
                            onUploadClick={() => audioInputRef.current?.click()}
                        />
                    </div>

                    {/* Text Mode */}
                    <div
                        className={`absolute inset-0 flex flex-col transition-all duration-500 ease-in-out ${mode === 'text' ? 'opacity-100 translate-y-0 visible z-10' : 'opacity-0 translate-y-4 invisible z-0 pointer-events-none'}`}
                    >
                        <div
                            className="flex-1 relative cursor-text group overflow-hidden flex flex-col p-6"
                            onClick={() => editorRef.current?.focus()}
                        >
                            <textarea
                                ref={editorRef}
                                value={textEntry}
                                onChange={(e) => setTextEntry(e.target.value)}
                                onKeyDown={handleKeyDown}
                                placeholder="Write your thoughts..."
                                aria-label="Write your thoughts"
                                className={`w-full h-full resize-none text-lg md:text-xl font-serif bg-transparent border-none outline-none leading-relaxed overflow-y-auto scrollbar-hide ${isDark ? 'text-white placeholder:text-brand-700' : 'text-brand-900 placeholder:text-brand-300'}`}
                            />
                        </div>
                    </div>
                </div>

                {/* Toolbar */}
                <RecorderToolbar
                    mode={mode}
                    onModeChange={setMode}
                    modeSwitchDisabled={
                        audioRecorder.status === 'recording' || audioRecorder.status === 'paused'
                    }
                    isDark={isDark}
                    microphone={
                        <MicrophoneMenu
                            microphones={microphones}
                            defaultLabel={defaultLabel}
                            selectedId={inputId}
                            onSelect={onInputIdChange}
                            isRecording={isCapturing}
                            activeLabel={audioRecorder.inputLabel}
                            isDark={isDark}
                        />
                    }
                    hasText={hasText}
                    onSubmit={submitTextEntry}
                />
            </div>
            {confirmDialog}
        </div>
    );
};

export default Recorder;

/**
 * OnboardingRecordStep - Optional first recording step for onboarding
 * Features audio-reactive ring animation that tracks with voice level.
 *
 * Recording is driven by the shared useAudioRecorder hook, so the first recording gets the
 * same protection as any other: IndexedDB backup with recovery, wake lock, leave warning,
 * pause and resume, and the minimum-length and no-speech checks.
 */

import React, { useState, useEffect } from 'react';
import { Mic, Pause, Play, Square, Sparkles } from 'lucide-react';
import { RecorderState } from '../../types';
import { useAudioRecorder, MIN_RECORDING_SECONDS } from '../../hooks/useAudioRecorder';
import { useConfirm } from '../ConfirmDialog';
import { useAuth } from '../../contexts/AuthContext';
import { useJournal } from '../../contexts/JournalContext';

interface OnboardingRecordStepProps {
    onRecordingComplete: (blob: Blob, duration: number) => void;
    hasRecording: boolean;
}

const OnboardingRecordStep: React.FC<OnboardingRecordStepProps> = ({
    onRecordingComplete,
    hasRecording,
}) => {
    const { user } = useAuth();
    const { selectedInputId } = useJournal();
    const { confirm, confirmDialog } = useConfirm();
    const [, setRecorderState] = useState<RecorderState>(RecorderState.Idle);
    const [error, setError] = useState<string | null>(null);
    const [audioLevel, setAudioLevel] = useState(0); // 0-1 normalized audio level

    const {
        timer,
        analyser,
        status,
        startRecording,
        pauseRecording,
        resumeRecording,
        stopRecording,
    } = useAudioRecorder({
        selectedInputId,
        // The blob goes on to processNewEntry unchanged, which is how the hook's IndexedDB
        // backup is matched to the saved entry and cleared (see expectEntrySave).
        onRecordingComplete: (blob, duration) => {
            setError(null);
            onRecordingComplete(blob, duration);
        },
        onError: setError,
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
    });

    const isRecording = status === 'recording';
    const isPaused = status === 'paused';
    const isActive = status !== 'idle';

    // Audio level monitoring loop, reading the hook's analyser while recording.
    useEffect(() => {
        if (!analyser || !isRecording) {
            setAudioLevel(0);
            return;
        }
        const dataArray = new Uint8Array(analyser.fftSize);
        let frame = 0;
        const update = () => {
            analyser.getByteTimeDomainData(dataArray);
            // RMS (root mean square) for audio level
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) {
                const normalized = (dataArray[i] - 128) / 128;
                sum += normalized * normalized;
            }
            const rms = Math.sqrt(sum / dataArray.length);
            // Normalize to 0-1 range with some amplification for visibility
            setAudioLevel(Math.min(1, rms * 3));
            frame = requestAnimationFrame(update);
        };
        update();
        return () => cancelAnimationFrame(frame);
    }, [analyser, isRecording]);

    const handleStart = () => {
        setError(null);
        startRecording();
    };

    const formatTime = (seconds: number) => {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    // Calculate ring sizes based on audio level
    const innerRingScale = 1 + audioLevel * 0.3;
    const outerRingScale = 1 + audioLevel * 0.5;
    const ringOpacity = 0.2 + audioLevel * 0.5;

    return (
        <div className="flex flex-col items-center text-center">
            <div className="w-20 h-20 rounded-2xl flex items-center justify-center mb-6 shadow-lg bg-rose-100 text-rose-600">
                <Sparkles className="w-10 h-10" />
            </div>

            <h2 className="text-2xl font-serif font-bold text-brand-900 mb-3">
                {hasRecording ? 'Recording Saved!' : 'Your First Memory'}
            </h2>

            <p className="text-brand-600 leading-relaxed mb-8 px-4">
                {hasRecording
                    ? 'Great start! You can always add more memories later.'
                    : 'Tell us a little about your day, or share a thought. This is optional!'}
            </p>

            {!hasRecording ? (
                <div className="flex flex-col items-center gap-4">
                    <div className="relative">
                        {/* Audio-reactive rings when recording */}
                        {isActive && (
                            <>
                                {/* Inner ring - follows audio closely */}
                                <div
                                    className="absolute inset-0 rounded-full bg-red-400/30 transition-transform duration-75"
                                    style={{
                                        transform: `scale(${innerRingScale})`,
                                        opacity: ringOpacity,
                                    }}
                                />
                                {/* Middle ring */}
                                <div
                                    className="absolute -inset-2 rounded-full border-2 border-red-400 transition-all duration-100"
                                    style={{
                                        transform: `scale(${outerRingScale * 0.9})`,
                                        opacity: ringOpacity * 0.7,
                                    }}
                                />
                                {/* Outer ring */}
                                <div
                                    className="absolute -inset-4 rounded-full border border-red-300 transition-all duration-150"
                                    style={{
                                        transform: `scale(${outerRingScale})`,
                                        opacity: ringOpacity * 0.4,
                                    }}
                                />
                            </>
                        )}
                        <button
                            onClick={isActive ? stopRecording : handleStart}
                            aria-label={isActive ? 'Stop recording' : 'Start recording'}
                            className={`relative w-20 h-20 rounded-full flex items-center justify-center transition-all shadow-lg ${
                                isActive
                                    ? 'bg-red-500 hover:bg-red-600'
                                    : 'bg-brand-600 hover:bg-brand-700'
                            }`}
                        >
                            {isActive ? (
                                <Square className="w-8 h-8 text-white fill-current" />
                            ) : (
                                <Mic className="w-8 h-8 text-white" />
                            )}
                        </button>
                    </div>

                    {isActive && (
                        <div className="flex items-center gap-3">
                            <div className="flex items-center gap-2">
                                <div
                                    className="w-2 h-2 bg-red-500 rounded-full transition-transform duration-75"
                                    style={{ transform: `scale(${1 + audioLevel})` }}
                                />
                                <span className="font-mono text-lg font-bold text-brand-900">
                                    {formatTime(timer)}
                                </span>
                                {isPaused && <span className="text-xs text-brand-600">Paused</span>}
                            </div>
                            <button
                                onClick={isPaused ? resumeRecording : pauseRecording}
                                aria-label={isPaused ? 'Resume recording' : 'Pause recording'}
                                className="p-2 rounded-full bg-brand-50 text-brand-600 hover:bg-brand-100 border border-brand-200 transition-all"
                            >
                                {isPaused ? (
                                    <Play className="w-4 h-4 fill-current" />
                                ) : (
                                    <Pause className="w-4 h-4 fill-current" />
                                )}
                            </button>
                        </div>
                    )}

                    {!isActive && (
                        <p className="text-xs text-brand-600">
                            Tap to record (at least {MIN_RECORDING_SECONDS} seconds)
                        </p>
                    )}

                    {error && (
                        <p role="alert" className="text-xs text-red-600 px-4">
                            {error}
                        </p>
                    )}
                </div>
            ) : (
                <div className="flex items-center gap-2 text-emerald-600">
                    <div className="w-3 h-3 bg-emerald-500 rounded-full" />
                    <span className="font-medium">Recording ready to save</span>
                </div>
            )}
            {confirmDialog}
        </div>
    );
};

export default OnboardingRecordStep;

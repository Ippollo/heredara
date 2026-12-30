/**
 * useAudioRecorder - Hook for managing audio recording state and logic
 *
 * Extracts MediaRecorder, AudioContext, and visualization logic from Recorder.
 *
 * A recording is protected against loss while it is in progress or paused:
 * - each TIMESLICE_MS chunk is appended to IndexedDB (recordingSessionStore) for
 *   recovery after a tab close, refresh or crash; the stored session is cleared once
 *   the entry is saved, or when the recording is discarded or too short (a silent one
 *   is kept for recovery);
 * - the screen is kept awake and closing the tab asks first (useRecordingProtection);
 * - app navigation can stop and save or discard it (recordingGuard).
 */

import { useState, useRef, useCallback, useEffect } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { RecorderState } from '../types';
import { trackRecorder } from '../services/activityTracker';
import {
    setActiveRecordingControls,
    clearActiveRecordingControls,
    type RecordingControls,
} from '../services/recordingGuard';
import {
    beginSession,
    appendSessionChunk,
    updateSessionDuration,
    touchSession,
    HEARTBEAT_INTERVAL_MS,
    deleteRecordingSession,
    expectEntrySave,
    markSessionAbandoned,
} from '../services/recordingSessionStore';
import { reportFailure } from '../services/failureReport';
import { useRecordingProtection } from './useRecordingProtection';

/** How often MediaRecorder hands over a chunk, and so the most a crash can lose. */
export const TIMESLICE_MS = 1000;
/** Recordings shorter than this are discarded, unless the user chooses to keep them. */
export const MIN_RECORDING_SECONDS = 10;

export type RecordingStatus = 'idle' | 'recording' | 'paused';

interface UseAudioRecorderOptions {
    selectedInputId: string;
    onRecordingComplete: (blob: Blob, duration: number) => void;
    onError?: (error: string) => void;
    onClearPrompt?: () => void;
    /**
     * Asked when a finished recording looks silent. Resolve true to save it anyway.
     * Without it, or when it resolves false, the recording is kept for recovery.
     */
    confirmSaveSilent?: () => Promise<boolean>;
    /**
     * Asked when a finished recording is under MIN_RECORDING_SECONDS. Resolve true to keep
     * it (it then goes through the normal save path), false to discard it. Without it, a
     * short recording is discarded with an error message.
     */
    confirmKeepShort?: () => Promise<boolean>;
    setRecorderState: (state: RecorderState) => void;
    /** Signed-in user; without one the recording is not backed up to IndexedDB. */
    userId?: string | null;
    /** Stored with the backup so the recovery offer can show it. */
    promptText?: string;
}

export function useAudioRecorder({
    selectedInputId,
    onRecordingComplete,
    onError,
    onClearPrompt,
    confirmSaveSilent,
    confirmKeepShort,
    setRecorderState,
    userId,
    promptText,
}: UseAudioRecorderOptions) {
    const [timer, setTimer] = useState(0);
    const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
    const [status, setStatus] = useState<RecordingStatus>('idle');
    // The microphone actually being recorded, which can differ from the one asked for.
    const [inputLabel, setInputLabel] = useState('');

    // Latest callbacks, so a recording that outlives a render uses current ones.
    const callbacksRef = useRef({
        onRecordingComplete,
        onError,
        onClearPrompt,
        confirmSaveSilent,
        confirmKeepShort,
        setRecorderState,
    });
    callbacksRef.current = {
        onRecordingComplete,
        onError,
        onClearPrompt,
        confirmSaveSilent,
        confirmKeepShort,
        setRecorderState,
    };

    // Refs for recording
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const timerIntervalRef = useRef<number | null>(null);
    const maxAudioLevelRef = useRef<number>(0);
    const audioMonitorRef = useRef<number | null>(null);
    const heartbeatRef = useRef<number | null>(null);

    // Recorded time excluding pauses: finished segments plus the running one.
    const activeMsRef = useRef(0);
    const segmentStartRef = useRef<number | null>(null);

    // IndexedDB backup of the current recording
    const sessionIdRef = useRef<string | null>(null);
    const persistRef = useRef(false);
    const chunkSeqRef = useRef(0);
    const writeChainRef = useRef<Promise<unknown>>(Promise.resolve());
    const backupReportedRef = useRef(false);

    // How the current recording ends: normally, discarded, or abandoned (unmounted).
    const endModeRef = useRef<'save' | 'discard' | 'abandon'>('save');
    const controlsRef = useRef<RecordingControls | null>(null);

    // Audio Context refs for visualization
    const audioContextRef = useRef<AudioContext | null>(null);
    const analyserRef = useRef<AnalyserNode | null>(null); // Internal ref for callbacks
    const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
    const streamRef = useRef<MediaStream | null>(null);

    useRecordingProtection(status !== 'idle');

    const getElapsedMs = useCallback(
        () =>
            activeMsRef.current +
            (segmentStartRef.current !== null ? Date.now() - segmentStartRef.current : 0),
        []
    );

    const stopTimer = useCallback(() => {
        if (timerIntervalRef.current) {
            clearInterval(timerIntervalRef.current);
            timerIntervalRef.current = null;
        }
    }, []);

    // The timer is derived from the clock, so a throttled background tab stays correct.
    const startTimer = useCallback(() => {
        stopTimer();
        timerIntervalRef.current = window.setInterval(() => {
            setTimer(Math.floor(getElapsedMs() / 1000));
        }, 250);
    }, [getElapsedMs, stopTimer]);

    /** Queue a backup write after the previous ones, so chunks land in order. */
    const queueWrite = useCallback((write: () => Promise<unknown>) => {
        writeChainRef.current = writeChainRef.current.then(write).catch((err) => {
            // Quota or a closed database: keep recording in memory, stop backing up.
            console.warn('Recording backup failed; continuing without it', err);
            // Once per recording: the writes still queued tend to fail the same way.
            if (!backupReportedRef.current) {
                backupReportedRef.current = true;
                reportFailure('Recording backup', 'write', err, { level: 'warning' });
            }
            persistRef.current = false;
        });
        return writeChainRef.current;
    }, []);

    const releaseControls = useCallback(() => {
        if (controlsRef.current) {
            clearActiveRecordingControls(controlsRef.current);
            controlsRef.current = null;
        }
    }, []);

    /**
     * Release audio resources. Does not end a recording in progress; see cleanup.
     */
    const releaseResources = useCallback(() => {
        if (sourceRef.current) {
            sourceRef.current.disconnect();
            sourceRef.current = null;
        }
        if (analyserRef.current) {
            analyserRef.current.disconnect();
            analyserRef.current = null;
        }
        setAnalyser(null);
        if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
            audioContextRef.current.close();
            audioContextRef.current = null;
        }
        stopTimer();
        if (audioMonitorRef.current) {
            clearInterval(audioMonitorRef.current);
            audioMonitorRef.current = null;
        }
        if (heartbeatRef.current) {
            clearInterval(heartbeatRef.current);
            heartbeatRef.current = null;
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }
        setTimer(0);
    }, [stopTimer]);

    /**
     * Cleanup audio context and related resources. A recording still in progress
     * (the component is going away) is stopped and left in IndexedDB, where the
     * recovery offer picks it up.
     */
    const cleanup = useCallback(() => {
        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== 'inactive') {
            endModeRef.current = 'abandon';
            releaseControls();
            try {
                recorder.stop();
            } catch (err) {
                console.warn('Could not stop recorder during cleanup', err);
            }
        }
        releaseResources();
    }, [releaseControls, releaseResources]);

    /**
     * Start audio recording
     */
    const startRecording = useCallback(async () => {
        try {
            // 'default' (or empty) means the browser's own default: no deviceId constraint.
            // Firefox and Safari have no device called 'default', so `exact` would fail there.
            const exactId = selectedInputId && selectedInputId !== 'default' ? selectedInputId : '';
            let constraints: MediaStreamConstraints = {
                audio: {
                    deviceId: exactId ? { exact: exactId } : undefined,
                    sampleRate: 24000,
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                },
            };

            let stream: MediaStream;
            try {
                stream = await navigator.mediaDevices.getUserMedia(constraints);
            } catch (err: any) {
                if (
                    exactId &&
                    (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')
                ) {
                    console.warn(
                        'Requested input device failed, falling back to browser selection.'
                    );
                    constraints = {
                        audio: {
                            echoCancellation: true,
                            noiseSuppression: true,
                            autoGainControl: true,
                        },
                    };
                    stream = await navigator.mediaDevices.getUserMedia(constraints);
                } else {
                    throw err;
                }
            }

            streamRef.current = stream;
            // Chrome puts "Default - " in front of the name when no microphone was picked.
            setInputLabel((stream.getTracks()[0]?.label ?? '').replace(/^Default - /, ''));

            // Setup audio context for visualization
            const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 2048;
            const source = audioCtx.createMediaStreamSource(stream);
            source.connect(analyser);

            audioContextRef.current = audioCtx;
            analyserRef.current = analyser;
            sourceRef.current = source;
            setAnalyser(analyser); // Update state for React reactivity

            // Determine MIME type
            const preferredMimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
                ? 'audio/webm;codecs=opus'
                : MediaRecorder.isTypeSupported('audio/webm')
                  ? 'audio/webm'
                  : 'audio/mp4';

            const mediaRecorder = new MediaRecorder(stream, {
                mimeType: preferredMimeType,
                audioBitsPerSecond: 64000,
            });
            const mimeType = mediaRecorder.mimeType || preferredMimeType;

            mediaRecorderRef.current = mediaRecorder;
            chunksRef.current = [];
            endModeRef.current = 'save';
            activeMsRef.current = 0;
            segmentStartRef.current = null;
            maxAudioLevelRef.current = 0;

            // Back up to IndexedDB for this user, if storage is available.
            const sessionId = uuidv4();
            sessionIdRef.current = sessionId;
            chunkSeqRef.current = 0;
            persistRef.current = false;
            writeChainRef.current = Promise.resolve();
            backupReportedRef.current = false;
            if (userId) {
                queueWrite(async () => {
                    persistRef.current = await beginSession({
                        id: sessionId,
                        uid: userId,
                        mimeType,
                        startedAt: Date.now(),
                        promptText,
                    });
                    if (persistRef.current) await touchSession(sessionId);
                });
                // Tells other tabs this recording is live, including while paused.
                heartbeatRef.current = window.setInterval(() => {
                    queueWrite(async () => {
                        if (persistRef.current) await touchSession(sessionId);
                    });
                }, HEARTBEAT_INTERVAL_MS);
            }

            mediaRecorder.ondataavailable = (e) => {
                if (e.data.size === 0) return;
                chunksRef.current.push(e.data);
                const seq = chunkSeqRef.current++;
                const durationMs = getElapsedMs();
                queueWrite(async () => {
                    if (persistRef.current) {
                        await appendSessionChunk(sessionId, seq, e.data, durationMs);
                    }
                });
            };

            // Monitor audio levels
            const dataArray = new Uint8Array(analyser.fftSize);
            audioMonitorRef.current = window.setInterval(() => {
                if (analyserRef.current) {
                    analyserRef.current.getByteTimeDomainData(dataArray);
                    let sum = 0;
                    for (let i = 0; i < dataArray.length; i++) {
                        const normalized = (dataArray[i] - 128) / 128;
                        sum += normalized * normalized;
                    }
                    const rms = Math.sqrt(sum / dataArray.length);
                    if (rms > maxAudioLevelRef.current) {
                        maxAudioLevelRef.current = rms;
                    }
                }
            }, 100);

            mediaRecorder.onstop = async () => {
                if (audioMonitorRef.current) {
                    clearInterval(audioMonitorRef.current);
                    audioMonitorRef.current = null;
                }
                // Also covers the recorder stopping by itself (microphone lost).
                activeMsRef.current = getElapsedMs();
                segmentStartRef.current = null;
                stopTimer();
                releaseControls();
                setStatus('idle');

                const callbacks = callbacksRef.current;
                const endMode = endModeRef.current;
                endModeRef.current = 'save';
                if (mediaRecorderRef.current === mediaRecorder) mediaRecorderRef.current = null;
                if (sessionIdRef.current === sessionId) sessionIdRef.current = null;

                // Component gone: keep the backup, offer it for recovery once written.
                const keepForRecovery = () =>
                    queueWrite(async () => {}).then(() => markSessionAbandoned(sessionId));

                if (endMode === 'abandon') {
                    keepForRecovery();
                    return;
                }

                const dropSession = () => queueWrite(() => deleteRecordingSession(sessionId));

                if (endMode === 'discard') {
                    dropSession();
                    callbacks.setRecorderState(RecorderState.Idle);
                    releaseResources();
                    return;
                }

                const duration = activeMsRef.current / 1000;
                const blob = new Blob(chunksRef.current, { type: mimeType });
                const peakLevel = maxAudioLevelRef.current;

                // Minimum duration check. With a confirm callback the user may keep a short
                // recording; Discard (or no callback) throws it away.
                if (duration < MIN_RECORDING_SECONDS) {
                    const keepShort = callbacks.confirmKeepShort
                        ? await callbacks.confirmKeepShort()
                        : false;
                    if (!keepShort) {
                        dropSession();
                        // The user already chose Discard when asked, so no message then.
                        if (!callbacks.confirmKeepShort) {
                            callbacks.onError?.(
                                `Recording too short. Please record for at least ${MIN_RECORDING_SECONDS} seconds.`
                            );
                        }
                        callbacks.setRecorderState(RecorderState.Idle);
                        callbacks.onClearPrompt?.();
                        releaseResources();
                        return;
                    }
                }

                // Silence detection
                // A quiet recording is never thrown away: the user can save it anyway, and
                // otherwise its backup stays and is offered for recovery.
                if (peakLevel < 0.02 && !(await callbacks.confirmSaveSilent?.())) {
                    const kept = persistRef.current;
                    keepForRecovery();
                    callbacks.onError?.(
                        kept
                            ? 'No speech detected. Your recording was kept; you can save it from the recovery notice.'
                            : 'No speech detected. Please speak into the microphone.'
                    );
                    callbacks.setRecorderState(RecorderState.Idle);
                    callbacks.onClearPrompt?.();
                    releaseResources();
                    return;
                }

                // The backup is cleared when dbService saves this blob (handleAudioSaved),
                // and kept if the save fails.
                expectEntrySave(blob, sessionId);
                callbacks.setRecorderState(RecorderState.Processing);
                callbacks.onRecordingComplete(blob, duration);
                releaseResources();
            };

            mediaRecorder.start(TIMESLICE_MS);
            trackRecorder(mediaRecorder); // no auto-lock while recording or paused
            segmentStartRef.current = Date.now();

            const controls: RecordingControls = {
                stopAndSave: () => stopRecordingRef.current(),
                discard: () => discardRecordingRef.current(),
            };
            controlsRef.current = controls;
            setActiveRecordingControls(controls);

            setStatus('recording');
            setRecorderState(RecorderState.Recording);
            setTimer(0);
            startTimer();
        } catch (err) {
            console.error('Error accessing microphone:', err);
            reportFailure('Microphone', 'startRecording', err);
            releaseResources();
            onError?.('Could not access microphone. Please check permissions.');
        }
    }, [
        selectedInputId,
        userId,
        promptText,
        onError,
        setRecorderState,
        getElapsedMs,
        queueWrite,
        releaseControls,
        releaseResources,
        startTimer,
        stopTimer,
    ]);

    /**
     * Pause recording. The timer stops and the buffered audio is flushed to the backup.
     */
    const pauseRecording = useCallback(() => {
        const recorder = mediaRecorderRef.current;
        if (!recorder || recorder.state !== 'recording') return;
        try {
            recorder.requestData();
        } catch {
            // Not supported everywhere; the next chunk still arrives on resume or stop.
        }
        recorder.pause();
        activeMsRef.current = getElapsedMs();
        segmentStartRef.current = null;
        stopTimer();
        setTimer(Math.floor(activeMsRef.current / 1000));
        setStatus('paused');
        setRecorderState(RecorderState.Paused);

        const sessionId = sessionIdRef.current;
        const durationMs = activeMsRef.current;
        if (sessionId) {
            queueWrite(async () => {
                if (persistRef.current) await updateSessionDuration(sessionId, durationMs);
            });
        }
    }, [getElapsedMs, queueWrite, setRecorderState, stopTimer]);

    /**
     * Resume a paused recording.
     */
    const resumeRecording = useCallback(() => {
        const recorder = mediaRecorderRef.current;
        if (!recorder || recorder.state !== 'paused') return;
        recorder.resume();
        segmentStartRef.current = Date.now();
        setStatus('recording');
        setRecorderState(RecorderState.Recording);
        startTimer();
    }, [setRecorderState, startTimer]);

    /**
     * Stop recording (from recording or paused) and hand the audio to onRecordingComplete.
     */
    const stopRecording = useCallback(() => {
        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== 'inactive') {
            endModeRef.current = 'save';
            activeMsRef.current = getElapsedMs();
            segmentStartRef.current = null;
            stopTimer();
            releaseControls();
            setStatus('idle');
            setRecorderState(RecorderState.Processing);
            recorder.stop();
        }
    }, [getElapsedMs, releaseControls, setRecorderState, stopTimer]);

    /**
     * Throw the recording away, including its backup.
     */
    const discardRecording = useCallback(() => {
        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== 'inactive') {
            endModeRef.current = 'discard';
            segmentStartRef.current = null;
            stopTimer();
            releaseControls();
            setStatus('idle');
            setRecorderState(RecorderState.Idle);
            recorder.stop();
        }
    }, [releaseControls, setRecorderState, stopTimer]);

    const stopRecordingRef = useRef(stopRecording);
    stopRecordingRef.current = stopRecording;
    const discardRecordingRef = useRef(discardRecording);
    discardRecordingRef.current = discardRecording;

    // Unmounting mid-recording keeps the backup for recovery.
    const cleanupRef = useRef(cleanup);
    cleanupRef.current = cleanup;
    useEffect(() => () => cleanupRef.current(), []);

    return {
        timer,
        analyser,
        status,
        inputLabel,
        isPaused: status === 'paused',
        startRecording,
        pauseRecording,
        resumeRecording,
        stopRecording,
        discardRecording,
        cleanup,
    };
}

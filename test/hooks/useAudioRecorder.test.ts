import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAudioRecorder, TIMESLICE_MS } from '../../hooks/useAudioRecorder';
import { RecorderState } from '../../types';
import { isLeaveRisky, getActiveRecordingControls } from '../../services/recordingGuard';
import {
    createMemoryBackend,
    findRecoverableSessions,
    handleAudioSaved,
    setRecordingSessionBackend,
    type RecordingSessionBackend,
} from '../../services/recordingSessionStore';
import * as Sentry from '@sentry/react';
import { captured, reportsOf, SECRET } from '../utils/sentryCapture';

vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));

/** MediaRecorder stand-in that fires events asynchronously, like the real one. */
class TestRecorder {
    static instances: TestRecorder[] = [];
    state: 'inactive' | 'recording' | 'paused' = 'inactive';
    mimeType: string;
    timeslice: number | undefined;
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;

    constructor(_stream: unknown, options?: { mimeType?: string }) {
        this.mimeType = options?.mimeType ?? '';
        TestRecorder.instances.push(this);
    }
    static isTypeSupported() {
        return true;
    }
    start(timeslice?: number) {
        this.state = 'recording';
        this.timeslice = timeslice;
    }
    pause() {
        this.state = 'paused';
    }
    resume() {
        this.state = 'recording';
    }
    requestData() {
        setTimeout(() => this.emit('flush'), 0);
    }
    stop() {
        this.state = 'inactive';
        setTimeout(() => {
            this.emit('last');
            this.onstop?.();
        }, 0);
    }
    /** A timeslice chunk arriving. */
    emit(text: string) {
        this.ondataavailable?.({ data: new Blob([text], { type: this.mimeType }) });
    }
}

const latest = () => TestRecorder.instances[TestRecorder.instances.length - 1];

/** Let queued events and IndexedDB writes finish. */
const settle = async () => {
    for (let i = 0; i < 5; i++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
};

const advance = (ms: number) =>
    act(() => {
        vi.advanceTimersByTime(ms);
    });

describe('useAudioRecorder', () => {
    let backend: RecordingSessionBackend;
    let setRecorderState: Mock<(state: RecorderState) => void>;
    let onRecordingComplete: Mock<(blob: Blob, duration: number) => void>;
    let onError: Mock<(error: string) => void>;
    let confirmSaveSilent: Mock<() => Promise<boolean>> | undefined;
    let confirmKeepShort: Mock<() => Promise<boolean>> | undefined;
    const originalRecorder = globalThis.MediaRecorder;

    const render = (userId: string | null = 'user-a') =>
        renderHook(() =>
            useAudioRecorder({
                selectedInputId: 'default',
                onRecordingComplete,
                onError,
                confirmSaveSilent,
                confirmKeepShort,
                setRecorderState,
                userId,
                promptText: 'A childhood summer',
            })
        );

    const start = async (hook: ReturnType<typeof render>) => {
        await act(async () => {
            await hook.result.current.startRecording();
        });
        await settle();
    };

    beforeEach(() => {
        // Fake only the clock and intervals; timeouts stay real for event delivery.
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-11-15T10:00:00Z'));
        TestRecorder.instances = [];
        globalThis.MediaRecorder = TestRecorder as unknown as typeof MediaRecorder;
        backend = createMemoryBackend();
        setRecordingSessionBackend(backend);
        setRecorderState = vi.fn();
        onRecordingComplete = vi.fn();
        onError = vi.fn();
        confirmSaveSilent = undefined;
        confirmKeepShort = undefined;
        vi.spyOn(window, 'alert').mockImplementation(() => {});
        vi.mocked(Sentry.captureException).mockClear();
    });

    afterEach(() => {
        vi.useRealTimers();
        globalThis.MediaRecorder = originalRecorder;
        setRecordingSessionBackend(undefined);
        vi.restoreAllMocks();
    });

    it('records in timeslices and backs each chunk up with the session metadata', async () => {
        const hook = render();
        await start(hook);

        expect(latest().timeslice).toBe(TIMESLICE_MS);
        expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Recording);
        expect(hook.result.current.status).toBe('recording');

        await advance(1000);
        latest().emit('one');
        await advance(1000);
        latest().emit('two');
        await settle();

        const [session] = await backend.listSessions('user-a');
        expect(session).toMatchObject({
            uid: 'user-a',
            mimeType: 'audio/webm;codecs=opus',
            promptText: 'A childhood summer',
            chunkCount: 2,
            durationMs: 2000,
        });
        expect(session.startedAt).toBe(new Date('2026-11-15T10:00:00Z').getTime());
        const chunks = await backend.getChunks(session.id);
        expect(chunks.map((c) => new TextDecoder().decode(c))).toEqual(['one', 'two']);
    });

    it('stops the timer while paused and resumes it, excluding the pause from the duration', async () => {
        const hook = render();
        await start(hook);

        await advance(3000);
        expect(hook.result.current.timer).toBe(3);

        act(() => hook.result.current.pauseRecording());
        expect(latest().state).toBe('paused');
        expect(hook.result.current.isPaused).toBe(true);
        expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Paused);

        await advance(5000);
        expect(hook.result.current.timer).toBe(3);

        act(() => hook.result.current.resumeRecording());
        expect(latest().state).toBe('recording');
        expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Recording);

        await advance(9000);
        expect(hook.result.current.timer).toBe(12);

        act(() => hook.result.current.stopRecording());
        await settle();
        expect(onRecordingComplete).toHaveBeenCalledTimes(1);
        const [blob, duration] = onRecordingComplete.mock.calls[0];
        expect(blob).toBeInstanceOf(Blob);
        expect(duration).toBe(12);
    });

    it('flushes buffered audio and the duration to the backup on pause', async () => {
        const hook = render();
        await start(hook);
        await advance(4000);

        act(() => hook.result.current.pauseRecording());
        await settle();

        const [session] = await backend.listSessions('user-a');
        expect(session.durationMs).toBe(4000);
        expect(session.chunkCount).toBe(1); // the requestData chunk
    });

    it('counts paused as in progress for the leave guard', async () => {
        const hook = render();
        expect(isLeaveRisky()).toBe(false);
        await start(hook);
        expect(isLeaveRisky()).toBe(true);

        act(() => hook.result.current.pauseRecording());
        expect(isLeaveRisky()).toBe(true);

        await advance(11000);
        act(() => getActiveRecordingControls()!.stopAndSave());
        expect(isLeaveRisky()).toBe(false);
        await settle();
    });

    it('keeps the backup until the entry is saved, then clears it', async () => {
        const hook = render();
        await start(hook);
        await advance(15000);
        act(() => hook.result.current.stopRecording());
        await settle();

        expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Processing);
        const [blob] = onRecordingComplete.mock.calls[0];
        // Saving in progress: stored, but not offered for recovery in this tab.
        expect(await backend.listSessions('user-a')).toHaveLength(1);
        expect(await findRecoverableSessions('user-a')).toEqual([]);

        handleAudioSaved(blob);
        await settle();
        expect(await backend.listSessions('user-a')).toEqual([]);
    });

    it('discarding deletes the backup and does not save', async () => {
        const hook = render();
        await start(hook);
        await advance(15000);
        latest().emit('chunk');

        act(() => hook.result.current.discardRecording());
        await settle();

        expect(onRecordingComplete).not.toHaveBeenCalled();
        expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Idle);
        expect(isLeaveRisky()).toBe(false);
        expect(await backend.listSessions('user-a')).toEqual([]);
    });

    it('rejects a too-short recording through onError, without alert(), and drops its backup', async () => {
        const hook = render();
        await start(hook);
        await advance(3000);
        act(() => hook.result.current.stopRecording());
        await settle();

        expect(onRecordingComplete).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledWith(expect.stringContaining('too short'));
        expect(window.alert).not.toHaveBeenCalled();
        expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Idle);
        expect(await backend.listSessions('user-a')).toEqual([]);
    });

    describe('short recordings with a confirm callback', () => {
        const recordShort = async (hook: ReturnType<typeof render>) => {
            await start(hook);
            await advance(3000);
            act(() => hook.result.current.stopRecording());
            await settle();
        };

        it('saves a short recording through the normal path when the user keeps it', async () => {
            confirmKeepShort = vi.fn(async () => true);
            const hook = render();
            await recordShort(hook);

            expect(confirmKeepShort).toHaveBeenCalledTimes(1);
            expect(onError).not.toHaveBeenCalled();
            expect(onRecordingComplete).toHaveBeenCalledTimes(1);
            expect(onRecordingComplete.mock.calls[0][1]).toBeLessThan(10);
            expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Processing);
            const [blob] = onRecordingComplete.mock.calls[0];
            // Backed up until the entry is saved, as for any recording.
            expect(await backend.listSessions('user-a')).toHaveLength(1);
            handleAudioSaved(blob);
            await settle();
            expect(await backend.listSessions('user-a')).toEqual([]);
        });

        it('discards it, and drops its backup, when the user declines', async () => {
            confirmKeepShort = vi.fn(async () => false);
            const hook = render();
            await recordShort(hook);

            expect(confirmKeepShort).toHaveBeenCalledTimes(1);
            expect(onRecordingComplete).not.toHaveBeenCalled();
            expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Idle);
            expect(await backend.listSessions('user-a')).toEqual([]);
        });
    });

    it('leaves the backup for recovery when unmounted mid-recording', async () => {
        const hook = render();
        await start(hook);
        await advance(20000);
        latest().emit('captured');
        hook.unmount();
        await settle();

        expect(onRecordingComplete).not.toHaveBeenCalled();
        expect(isLeaveRisky()).toBe(false);
        const offered = await findRecoverableSessions('user-a');
        expect(offered).toHaveLength(1);
        expect(offered[0].durationMs).toBe(20000);
        expect(await findRecoverableSessions('user-b')).toEqual([]);
    });

    it('records without a backup when no user is signed in', async () => {
        const hook = render(null);
        await start(hook);
        await advance(12000);
        latest().emit('a');
        act(() => hook.result.current.stopRecording());
        await settle();

        expect(onRecordingComplete).toHaveBeenCalledTimes(1);
        expect(await backend.listSessions('user-a')).toEqual([]);
    });

    it("asks for no exact device when the input is 'default'", async () => {
        const hook = render();
        await start(hook);

        const call = vi.mocked(navigator.mediaDevices.getUserMedia).mock.calls.at(-1)?.[0];
        expect((call?.audio as MediaTrackConstraints).deviceId).toBeUndefined();
    });

    it('names the microphone the browser actually opened', async () => {
        vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValueOnce({
            getTracks: () => [{ stop: vi.fn(), label: 'Default - Webcam Mic' }],
        } as unknown as MediaStream);
        const hook = render();
        await start(hook);

        expect(hook.result.current.inputLabel).toBe('Webcam Mic');
    });

    it('reports a microphone failure through onError, without alert()', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(
            new DOMException('denied', 'NotAllowedError')
        );
        const hook = render();
        await start(hook);

        expect(onError).toHaveBeenCalledWith(expect.stringContaining('microphone'));
        expect(window.alert).not.toHaveBeenCalled();
        expect(hook.result.current.status).toBe('idle');
    });

    describe('silent recordings', () => {
        // Make the analyser report a flat signal, as a muted microphone does.
        const silentMicrophone = () => {
            const original = AudioContext.prototype.createAnalyser;
            vi.spyOn(AudioContext.prototype, 'createAnalyser').mockImplementation(function (
                this: AudioContext
            ) {
                const analyser = original.call(this) as unknown as {
                    getByteTimeDomainData: (a: Uint8Array) => void;
                };
                analyser.getByteTimeDomainData = (data: Uint8Array) => data.fill(128);
                return analyser as unknown as AnalyserNode;
            });
        };

        const recordSilence = async (hook: ReturnType<typeof render>) => {
            await start(hook);
            await advance(15000);
            latest().emit('quiet');
            act(() => hook.result.current.stopRecording());
            await settle();
        };

        it('keeps the backup and offers it for recovery instead of deleting it', async () => {
            silentMicrophone();
            const hook = render();
            await recordSilence(hook);

            expect(onRecordingComplete).not.toHaveBeenCalled();
            expect(onError).toHaveBeenCalledWith(expect.stringContaining('No speech detected'));
            expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Idle);
            expect(await backend.listSessions('user-a')).toHaveLength(1);
            expect(await findRecoverableSessions('user-a')).toHaveLength(1);
        });

        it('keeps the backup when the user declines to save it anyway', async () => {
            silentMicrophone();
            confirmSaveSilent = vi.fn(async () => false);
            const hook = render();
            await recordSilence(hook);

            expect(confirmSaveSilent).toHaveBeenCalledTimes(1);
            expect(onRecordingComplete).not.toHaveBeenCalled();
            expect(await findRecoverableSessions('user-a')).toHaveLength(1);
        });

        it('saves it when the user chooses to save anyway', async () => {
            silentMicrophone();
            confirmSaveSilent = vi.fn(async () => true);
            const hook = render();
            await recordSilence(hook);

            expect(onRecordingComplete).toHaveBeenCalledTimes(1);
            expect(onError).not.toHaveBeenCalled();
            expect(setRecorderState).toHaveBeenLastCalledWith(RecorderState.Processing);
            const [blob] = onRecordingComplete.mock.calls[0];
            // Stored until the entry is saved, then cleared as usual.
            expect(await backend.listSessions('user-a')).toHaveLength(1);
            handleAudioSaved(blob);
            await settle();
            expect(await backend.listSessions('user-a')).toEqual([]);
        });
    });

    describe('heartbeat', () => {
        it('marks the session live while recording and paused, and clears it on unmount', async () => {
            const hook = render();
            await start(hook);
            await advance(6000);
            await settle();
            const [live] = await backend.listSessions('user-a');
            expect(live.heartbeatAt).toBeGreaterThan(0);
            expect(await findRecoverableSessions('user-a')).toEqual([]);

            act(() => hook.result.current.pauseRecording());
            await advance(6000);
            await settle();
            const [paused] = await backend.listSessions('user-a');
            expect(paused.heartbeatAt).toBeGreaterThan(live.heartbeatAt!);

            latest().emit('captured');
            hook.unmount();
            await settle();
            const [after] = await backend.listSessions('user-a');
            expect(after.heartbeatAt).toBe(0);
            expect(await findRecoverableSessions('user-a')).toHaveLength(1);
        });
    });

    describe('failure reports', () => {
        const capture = () => Sentry.captureException as unknown as Mock;

        /** The next getUserMedia call fails with this error name. */
        const refuseMicrophone = (name: string) =>
            vi
                .spyOn(navigator.mediaDevices, 'getUserMedia')
                .mockRejectedValueOnce(new DOMException(SECRET, name));

        it('reports a microphone that will not start, once', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            refuseMicrophone('NotReadableError');

            await start(render());

            expect(reportsOf(capture()).map((r) => [r.message, r.level])).toEqual([
                ['Microphone failed: startRecording (NotReadableError)', 'error'],
            ]);
            expect(captured(capture())).not.toContain(SECRET);
            expect(onError).toHaveBeenCalledWith(
                'Could not access microphone. Please check permissions.'
            );
        });

        it('does not report a refused permission', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            refuseMicrophone('NotAllowedError');

            await start(render());

            expect(capture()).not.toHaveBeenCalled();
            expect(onError).toHaveBeenCalledTimes(1);
        });

        it('warns once per recording when the backup cannot be written', async () => {
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            vi.spyOn(backend, 'appendChunk').mockRejectedValue(
                new DOMException(SECRET, 'QuotaExceededError')
            );
            const hook = render();
            await start(hook);

            latest().emit('one');
            latest().emit('two');
            await settle();

            expect(reportsOf(capture()).map((r) => [r.message, r.level])).toEqual([
                ['Recording backup failed: write (QuotaExceededError)', 'warning'],
            ]);
            expect(captured(capture())).not.toContain(SECRET);
        });
    });
});

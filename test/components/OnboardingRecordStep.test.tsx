import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const recorder = vi.hoisted(() => ({
    status: 'idle' as 'idle' | 'recording' | 'paused',
    startRecording: vi.fn(),
    pauseRecording: vi.fn(),
    resumeRecording: vi.fn(),
    stopRecording: vi.fn(),
    options: null as null | {
        onRecordingComplete: (blob: Blob, duration: number) => void;
        onError?: (error: string) => void;
        confirmSaveSilent?: () => Promise<boolean>;
        confirmKeepShort?: () => Promise<boolean>;
        userId?: string | null;
        promptText?: string;
    },
}));

vi.mock('../../hooks/useAudioRecorder', () => ({
    MIN_RECORDING_SECONDS: 10,
    useAudioRecorder: (options: NonNullable<typeof recorder.options>) => {
        recorder.options = options;
        return {
            timer: 0,
            analyser: null as AnalyserNode | null,
            status: recorder.status,
            isPaused: recorder.status === 'paused',
            startRecording: recorder.startRecording,
            pauseRecording: recorder.pauseRecording,
            resumeRecording: recorder.resumeRecording,
            stopRecording: recorder.stopRecording,
            discardRecording: vi.fn(),
            cleanup: vi.fn(),
        };
    },
}));
vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({ user: { uid: 'u1' } }),
}));
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({ selectedInputId: 'default' }),
}));

import OnboardingRecordStep from '../../components/onboarding/OnboardingRecordStep';

describe('OnboardingRecordStep', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        recorder.status = 'idle';
        recorder.options = null;
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('starts through the shared hook, with the signed-in user so a backup is kept', () => {
        render(<OnboardingRecordStep onRecordingComplete={vi.fn()} hasRecording={false} />);

        fireEvent.click(screen.getByRole('button', { name: /start recording/i }));

        expect(recorder.startRecording).toHaveBeenCalledTimes(1);
        expect(recorder.options?.userId).toBe('u1');
        // No prompt: a normal onboarding save has none, so a recovered one must not either.
        expect(recorder.options?.promptText).toBeUndefined();
    });

    it('offers pause and resume while recording', () => {
        recorder.status = 'recording';
        const { rerender } = render(
            <OnboardingRecordStep onRecordingComplete={vi.fn()} hasRecording={false} />
        );

        fireEvent.click(screen.getByRole('button', { name: /pause recording/i }));
        expect(recorder.pauseRecording).toHaveBeenCalledTimes(1);

        recorder.status = 'paused';
        rerender(<OnboardingRecordStep onRecordingComplete={vi.fn()} hasRecording={false} />);
        fireEvent.click(screen.getByRole('button', { name: /resume recording/i }));
        expect(recorder.resumeRecording).toHaveBeenCalledTimes(1);
    });

    it('stops through the hook, including while paused', () => {
        recorder.status = 'paused';
        render(<OnboardingRecordStep onRecordingComplete={vi.fn()} hasRecording={false} />);

        fireEvent.click(screen.getByRole('button', { name: /stop recording/i }));

        expect(recorder.stopRecording).toHaveBeenCalledTimes(1);
    });

    it('hands the finished blob and duration on unchanged, so the backup links to the save', () => {
        const onRecordingComplete = vi.fn();
        render(
            <OnboardingRecordStep onRecordingComplete={onRecordingComplete} hasRecording={false} />
        );

        const blob = new Blob(['audio']);
        act(() => recorder.options?.onRecordingComplete(blob, 42.5));

        expect(onRecordingComplete).toHaveBeenCalledTimes(1);
        expect(onRecordingComplete.mock.calls[0][0]).toBe(blob);
        expect(onRecordingComplete.mock.calls[0][1]).toBe(42.5);
    });

    it('does not stop by itself after 30 seconds', () => {
        vi.useFakeTimers();
        recorder.status = 'recording';
        render(<OnboardingRecordStep onRecordingComplete={vi.fn()} hasRecording={false} />);

        act(() => {
            vi.advanceTimersByTime(120_000);
        });

        expect(recorder.stopRecording).not.toHaveBeenCalled();
        expect(screen.queryByText(/30/)).toBeNull();
    });

    it('shows the hook errors, such as a too-short recording', () => {
        render(<OnboardingRecordStep onRecordingComplete={vi.fn()} hasRecording={false} />);

        act(() => recorder.options?.onError?.('Recording too short.'));

        expect(screen.getByRole('alert')).toHaveTextContent('Recording too short.');
    });

    it('asks in the app, not with window.confirm, before saving a silent recording', async () => {
        const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
        render(<OnboardingRecordStep onRecordingComplete={vi.fn()} hasRecording={false} />);

        let answer: Promise<boolean> | undefined;
        act(() => {
            answer = recorder.options?.confirmSaveSilent?.();
        });
        expect(screen.getByRole('alertdialog')).toHaveTextContent('No speech detected');
        fireEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
        await expect(answer).resolves.toBe(true);
        expect(nativeConfirm).not.toHaveBeenCalled();
        nativeConfirm.mockRestore();
    });

    it('offers to keep a recording under 10 seconds, and Discard answers false', async () => {
        render(<OnboardingRecordStep onRecordingComplete={vi.fn()} hasRecording={false} />);

        let answer: Promise<boolean> | undefined;
        act(() => {
            answer = recorder.options?.confirmKeepShort?.();
        });
        expect(screen.getByRole('alertdialog')).toHaveTextContent(
            'This recording is under 10 seconds. Keep it anyway?'
        );
        fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
        await expect(answer).resolves.toBe(false);
    });

    it('does not use MediaRecorder itself', () => {
        const spy = vi.fn();
        vi.stubGlobal('MediaRecorder', spy);
        render(<OnboardingRecordStep onRecordingComplete={vi.fn()} hasRecording={false} />);
        fireEvent.click(screen.getByRole('button', { name: /start recording/i }));
        expect(spy).not.toHaveBeenCalled();
        vi.unstubAllGlobals();
    });
});

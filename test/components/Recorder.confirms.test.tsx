import { describe, it, expect, vi, beforeAll } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import Recorder from '../../components/Recorder';
import { RecorderState } from '../../types';

const recorder = vi.hoisted(() => ({
    discardRecording: vi.fn(),
    options: null as null | {
        confirmSaveSilent?: () => Promise<boolean>;
        confirmKeepShort?: () => Promise<boolean>;
    },
}));

vi.mock('../../hooks/useAudioRecorder', () => ({
    MIN_RECORDING_SECONDS: 10,
    useAudioRecorder: (options: NonNullable<typeof recorder.options>) => {
        recorder.options = options;
        return {
            timer: 5,
            analyser: null as AnalyserNode | null,
            status: 'paused' as const,
            startRecording: vi.fn(),
            stopRecording: vi.fn(),
            pauseRecording: vi.fn(),
            resumeRecording: vi.fn(),
            discardRecording: recorder.discardRecording,
            cleanup: vi.fn(),
        };
    },
}));
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({ processingEntry: null as { processingStage?: string } | null }),
}));
vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({ user: { uid: 'u1' } }),
}));
vi.mock('../../components/StatusIndicator', () => ({
    useStatus: () => ({ pushMessage: vi.fn() }),
}));

beforeAll(() => {
    vi.stubGlobal(
        'IntersectionObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
});

const setup = () =>
    render(
        <Recorder
            onRecordingComplete={vi.fn()}
            onTextComplete={vi.fn()}
            recorderState={RecorderState.Paused}
            setRecorderState={vi.fn()}
            selectedPrompt={null}
            selectedInputId=""
            onInputIdChange={vi.fn()}
        />
    );

describe('Recorder in-app confirms', () => {
    it('discards only after the in-app dialog is confirmed, without window.confirm', async () => {
        const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
        setup();

        fireEvent.click(screen.getByRole('button', { name: 'Discard recording' }));
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Discard this recording?');
        expect(recorder.discardRecording).not.toHaveBeenCalled();

        // Cancel first: nothing is discarded.
        fireEvent.click(screen.getByRole('button', { name: 'Keep recording' }));
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(recorder.discardRecording).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'Discard recording' }));
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
        });
        expect(recorder.discardRecording).toHaveBeenCalledTimes(1);
        expect(nativeConfirm).not.toHaveBeenCalled();
        nativeConfirm.mockRestore();
    });

    it('asks in the app about a silent recording and a short one', async () => {
        const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
        setup();

        let silent: Promise<boolean> | undefined;
        act(() => {
            silent = recorder.options?.confirmSaveSilent?.();
        });
        expect(screen.getByRole('alertdialog')).toHaveTextContent('No speech detected');
        fireEvent.click(screen.getByRole('button', { name: 'Keep for later' }));
        await expect(silent).resolves.toBe(false);

        let short: Promise<boolean> | undefined;
        act(() => {
            short = recorder.options?.confirmKeepShort?.();
        });
        expect(screen.getByRole('alertdialog')).toHaveTextContent(
            'This recording is under 10 seconds. Keep it anyway?'
        );
        fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
        await expect(short).resolves.toBe(true);
        expect(nativeConfirm).not.toHaveBeenCalled();
        nativeConfirm.mockRestore();
    });
});

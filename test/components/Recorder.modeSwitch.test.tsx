import { describe, it, expect, vi, beforeAll } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import Recorder from '../../components/Recorder';
import { RecorderState } from '../../types';

const recorder = vi.hoisted(() => ({ status: 'idle' as 'idle' | 'recording' | 'paused' }));

vi.mock('../../hooks/useAudioRecorder', () => ({
    useAudioRecorder: () => ({
        timer: 0,
        analyser: null as AnalyserNode | null,
        status: recorder.status,
        startRecording: vi.fn(),
        stopRecording: vi.fn(),
        pauseRecording: vi.fn(),
        resumeRecording: vi.fn(),
        discardRecording: vi.fn(),
        cleanup: vi.fn(),
    }),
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

const setup = (status: 'idle' | 'recording' | 'paused') => {
    recorder.status = status;
    render(
        <Recorder
            onRecordingComplete={vi.fn()}
            onTextComplete={vi.fn()}
            recorderState={RecorderState.Idle}
            setRecorderState={vi.fn()}
            selectedPrompt={null}
            selectedInputId=""
            onInputIdChange={vi.fn()}
        />
    );
};

describe('Recorder mode switch while recording', () => {
    it('switches to text mode when idle', () => {
        setup('idle');
        expect(screen.getByTitle('Text Mode')).toBeEnabled();
        fireEvent.click(screen.getByTitle('Text Mode'));
        expect(screen.getByPlaceholderText('Write your thoughts...')).toBeInTheDocument();
    });

    it.each(['recording', 'paused'] as const)('is disabled while %s', (status) => {
        setup(status);
        expect(screen.getByTitle('Text Mode')).toBeDisabled();
        expect(screen.getByTitle('Audio Mode')).toBeDisabled();
    });
});

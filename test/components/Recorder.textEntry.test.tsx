import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import Recorder from '../../components/Recorder';
import { RecorderState } from '../../types';

vi.mock('../../hooks/useAudioRecorder', () => ({
    useAudioRecorder: () => ({
        timer: 0,
        analyser: null as AnalyserNode | null,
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

const setup = () => {
    const onTextComplete = vi.fn();
    const setRecorderState = vi.fn();
    render(
        <Recorder
            onRecordingComplete={vi.fn()}
            onTextComplete={onTextComplete}
            recorderState={RecorderState.Idle}
            setRecorderState={setRecorderState}
            selectedPrompt={null}
            selectedInputId=""
            onInputIdChange={vi.fn()}
        />
    );
    fireEvent.click(screen.getByTitle('Text Mode'));
    const box = screen.getByPlaceholderText('Write your thoughts...') as HTMLTextAreaElement;
    return { box, onTextComplete, setRecorderState };
};

describe('Recorder plain text entry', () => {
    beforeEach(() => vi.clearAllMocks());

    it('submits the typed plain text on Ctrl+Enter', () => {
        const { box, onTextComplete, setRecorderState } = setup();
        fireEvent.change(box, { target: { value: 'Hello <b>world</b>' } });
        fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
        expect(onTextComplete).toHaveBeenCalledTimes(1);
        expect(onTextComplete).toHaveBeenCalledWith('Hello <b>world</b>');
        expect(setRecorderState).toHaveBeenCalledWith(RecorderState.Processing);
        expect(box.value).toBe('');
    });

    it('submits on Cmd+Enter', () => {
        const { box, onTextComplete } = setup();
        fireEvent.change(box, { target: { value: 'A memory' } });
        fireEvent.keyDown(box, { key: 'Enter', metaKey: true });
        expect(onTextComplete).toHaveBeenCalledWith('A memory');
    });

    it('does not submit empty or whitespace-only text by shortcut or button', () => {
        const { box, onTextComplete } = setup();
        fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
        fireEvent.change(box, { target: { value: '  \n\t \n ' } });
        fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
        fireEvent.click(screen.getByTitle('Save Entry'));
        expect(screen.getByTitle('Save Entry')).toBeDisabled();
        expect(onTextComplete).not.toHaveBeenCalled();
    });

    it('keeps newlines and submits with the Save button', () => {
        const { box, onTextComplete } = setup();
        fireEvent.change(box, { target: { value: 'Line one\n\nLine two\nLine three' } });
        fireEvent.click(screen.getByTitle('Save Entry'));
        expect(onTextComplete).toHaveBeenCalledWith('Line one\n\nLine two\nLine three');
    });

    it('plain Enter does not submit', () => {
        const { box, onTextComplete } = setup();
        fireEvent.change(box, { target: { value: 'abc' } });
        fireEvent.keyDown(box, { key: 'Enter' });
        expect(onTextComplete).not.toHaveBeenCalled();
    });
});

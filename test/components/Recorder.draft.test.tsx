import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import Recorder from '../../components/Recorder';
import { RecorderState } from '../../types';
import { textDraftKey } from '../../services/unsavedWork';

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

let store: Record<string, string>;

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

const renderRecorder = (onTextComplete = vi.fn()) =>
    render(
        <Recorder
            onRecordingComplete={vi.fn()}
            onTextComplete={onTextComplete}
            recorderState={RecorderState.Idle}
            setRecorderState={vi.fn()}
            selectedPrompt={null}
            selectedInputId=""
            onInputIdChange={vi.fn()}
        />
    );

const box = () => screen.getByPlaceholderText('Write your thoughts...') as HTMLTextAreaElement;

describe('Recorder text draft', () => {
    beforeEach(() => {
        vi.useRealTimers();
        store = {};
        (localStorage.getItem as any).mockImplementation((k: string) => store[k] ?? null);
        (localStorage.setItem as any).mockImplementation((k: string, v: string) => {
            store[k] = v;
        });
        (localStorage.removeItem as any).mockImplementation((k: string) => {
            delete store[k];
        });
    });

    it('restores a half-written entry after the view is left and reopened', () => {
        const first = renderRecorder();
        fireEvent.click(screen.getByTitle('Text Mode'));
        fireEvent.change(box(), { target: { value: 'Half a memory' } });
        first.unmount();
        expect(store[textDraftKey('u1')]).toBe('Half a memory');

        renderRecorder();
        expect(box().value).toBe('Half a memory');
    });

    it('saves after a short delay while typing', () => {
        vi.useFakeTimers();
        renderRecorder();
        fireEvent.click(screen.getByTitle('Text Mode'));
        fireEvent.change(box(), { target: { value: 'typing' } });
        expect(store[textDraftKey('u1')]).toBeUndefined();
        act(() => {
            vi.advanceTimersByTime(600);
        });
        expect(store[textDraftKey('u1')]).toBe('typing');
    });

    it('clears the draft once the entry is submitted', () => {
        const onTextComplete = vi.fn();
        renderRecorder(onTextComplete);
        fireEvent.click(screen.getByTitle('Text Mode'));
        fireEvent.change(box(), { target: { value: 'Done writing' } });
        fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true });
        expect(onTextComplete).toHaveBeenCalledWith('Done writing');
        expect(store[textDraftKey('u1')]).toBeUndefined();
    });

    it('clears the draft when the box is emptied', () => {
        vi.useFakeTimers();
        renderRecorder();
        fireEvent.click(screen.getByTitle('Text Mode'));
        fireEvent.change(box(), { target: { value: 'something' } });
        act(() => {
            vi.advanceTimersByTime(600);
        });
        expect(store[textDraftKey('u1')]).toBe('something');
        fireEvent.change(box(), { target: { value: '' } });
        act(() => {
            vi.advanceTimersByTime(600);
        });
        expect(store[textDraftKey('u1')]).toBeUndefined();
    });
});

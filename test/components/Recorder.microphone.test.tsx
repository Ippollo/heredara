import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React, { useState } from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import Recorder from '../../components/Recorder';
import { RecorderState } from '../../types';

const recorder = vi.hoisted(() => ({ inputLabel: '', selectedInputId: '' }));

vi.mock('../../hooks/useAudioRecorder', () => ({
    MIN_RECORDING_SECONDS: 10,
    useAudioRecorder: (options: { selectedInputId: string }) => {
        // What a recording started now would use.
        recorder.selectedInputId = options.selectedInputId;
        return {
            timer: 0,
            analyser: null as AnalyserNode | null,
            status: 'idle' as const,
            inputLabel: recorder.inputLabel,
            startRecording: vi.fn(),
            stopRecording: vi.fn(),
            pauseRecording: vi.fn(),
            resumeRecording: vi.fn(),
            discardRecording: vi.fn(),
            cleanup: vi.fn(),
        };
    },
}));
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({ processingEntry: null as unknown }),
}));
vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({ user: { uid: 'u1' } }),
}));
vi.mock('../../components/StatusIndicator', () => ({
    useStatus: () => ({ pushMessage: vi.fn() }),
}));

const device = (deviceId: string, label: string, groupId = deviceId, kind = 'audioinput') =>
    ({ deviceId, label, groupId, kind }) as MediaDeviceInfo;

const WEBCAM = device('cam', 'Webcam Mic');
const HEADSET = device('usb', 'USB Headset');

let devices: MediaDeviceInfo[] = [];
let mediaDevices: EventTarget & { enumerateDevices: () => Promise<MediaDeviceInfo[]> };
const original = navigator.mediaDevices;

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

beforeEach(() => {
    recorder.inputLabel = '';
    mediaDevices = Object.assign(new EventTarget(), { enumerateDevices: async () => devices });
    (navigator as { mediaDevices: unknown }).mediaDevices = mediaDevices;
});
afterEach(() => {
    (navigator as { mediaDevices: unknown }).mediaDevices = original;
});

const onPick = vi.fn();
const Host: React.FC<{ saved: string; state: RecorderState }> = ({ saved, state }) => {
    const [id, setId] = useState(saved);
    return (
        <Recorder
            onRecordingComplete={vi.fn()}
            onTextComplete={vi.fn()}
            recorderState={state}
            setRecorderState={vi.fn()}
            selectedPrompt={null}
            selectedInputId={id}
            onInputIdChange={(next) => {
                onPick(next);
                setId(next);
            }}
        />
    );
};

const setup = async (saved = 'default', state = RecorderState.Idle) => {
    const view = render(<Host saved={saved} state={state} />);
    await act(async () => {});
    return view;
};
const menu = () => screen.queryByRole('combobox', { name: 'Microphone' });
const options = () => screen.getAllByRole('option').map((o) => o.textContent);

describe('Recorder microphone menu', () => {
    it('lists the connected microphones and records with the one picked', async () => {
        devices = [WEBCAM, HEADSET, device('spk', 'Speakers', 'spk', 'audiooutput')];
        await setup();
        expect(options()).toEqual(['Default microphone', 'Webcam Mic', 'USB Headset']);

        fireEvent.change(menu()!, { target: { value: 'usb' } });
        expect(onPick).toHaveBeenCalledWith('usb');
        expect(menu()).toHaveValue('usb');
        expect(recorder.selectedInputId).toBe('usb');
    });

    it('names the default and hides the copies Chrome adds', async () => {
        devices = [
            device('default', 'Default - Webcam Mic', 'cam'),
            device('communications', 'Communications - USB Headset', 'usb'),
            WEBCAM,
            HEADSET,
        ];
        await setup();
        expect(options()).toEqual(['Default: Webcam Mic', 'Webcam Mic', 'USB Headset']);
    });

    it('stays hidden with one microphone, or before the browser shares the names', async () => {
        devices = [device('default', 'Default - Webcam Mic', 'cam'), WEBCAM];
        const { unmount } = await setup();
        expect(menu()).not.toBeInTheDocument();
        unmount();

        devices = [device('', ''), device('', '')];
        await setup('usb');
        expect(menu()).not.toBeInTheDocument();
        // The remembered microphone is still asked for.
        expect(recorder.selectedInputId).toBe('usb');
    });

    it('uses the default while the remembered microphone is unplugged, then picks it up again', async () => {
        devices = [WEBCAM, device('desk', 'Desk Mic')];
        await setup('usb');
        expect(menu()).toHaveValue('default');
        expect(recorder.selectedInputId).toBe('default');

        devices = [...devices, HEADSET];
        act(() => void mediaDevices.dispatchEvent(new Event('devicechange')));
        await waitFor(() => expect(menu()).toHaveValue('usb'));
        expect(recorder.selectedInputId).toBe('usb');
    });

    it('looks again once recording starts, and names the microphone in use instead', async () => {
        devices = [device('', '')];
        const { rerender } = await setup();
        expect(menu()).not.toBeInTheDocument();

        devices = [WEBCAM, HEADSET];
        recorder.inputLabel = 'Webcam Mic';
        rerender(<Host saved="default" state={RecorderState.Recording} />);
        await act(async () => {});
        expect(menu()).not.toBeInTheDocument();
        expect(screen.getByTitle('Webcam Mic')).toHaveTextContent('Recording with Webcam Mic');

        rerender(<Host saved="default" state={RecorderState.Idle} />);
        expect(menu()).toBeInTheDocument();
    });

    it('is not shown in text mode', async () => {
        devices = [WEBCAM, HEADSET];
        await setup();
        fireEvent.click(screen.getByTitle('Text Mode'));
        expect(menu()).not.toBeInTheDocument();
    });
});

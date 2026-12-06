/**
 * Settings has a Legacy tab with the recipient setup, and leaving it mid-recording
 * stops the dedication recorder and releases the microphone.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    getUserProfile: vi.fn(),
    getLegacyDedicationAudio: vi.fn(),
    saveLegacyDedicationAudio: vi.fn(),
    saveUserProfile: vi.fn(),
    trackStop: vi.fn(),
    recorderStop: vi.fn(),
    pushMessage: vi.fn(),
}));

vi.mock('../../services/dbService', () => ({
    getUserProfile: mocks.getUserProfile,
    getLegacyDedicationAudio: mocks.getLegacyDedicationAudio,
    saveLegacyDedicationAudio: mocks.saveLegacyDedicationAudio,
    saveUserProfile: mocks.saveUserProfile,
}));
vi.mock('../../services/firebaseConfig', () => ({ auth: { currentUser: { uid: 'u1' } } }));
vi.mock('../../services/exportService', () => ({ generateLegacyArchive: vi.fn() }));
vi.mock('../../services/authService', () => ({ logoutUser: vi.fn() }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('../../components/StatusIndicator', () => ({
    useStatus: () => ({ pushMessage: mocks.pushMessage }),
}));
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({
        entries: [] as unknown[],
        voiceSettings: { authorName: 'Ada Lovelace' },
        updateVoiceSettings: vi.fn(),
        selectedInputId: '',
        setSelectedInputId: vi.fn(),
        setShowOnboarding: vi.fn(),
    }),
}));
// The other tabs are not under test.
vi.mock('../../components/VoiceProfileModal', () => ({ default: (): null => null }));

import SettingsModal from '../../components/SettingsModal';

class FakeRecorder {
    mimeType = 'audio/mp4';
    state = 'inactive';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() {
        this.state = 'recording';
    }
    stop() {
        mocks.recorderStop();
        this.state = 'inactive';
        this.onstop?.();
    }
}

const renderSettings = () =>
    render(
        <SettingsModal
            onClose={vi.fn()}
            hasPasscode={false}
            onUpdatePasscode={vi.fn()}
            onOpenAuth={vi.fn()}
        />
    );

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUserProfile.mockResolvedValue({
        legacyConfig: {
            recipients: [
                { id: 'r1', name: 'Sam Rose', email: 'sam@example.com', relationship: 'Grandson' },
            ],
            dedicationMessage: 'For you',
        },
    });
    mocks.getLegacyDedicationAudio.mockResolvedValue(null);
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    vi.stubGlobal(
        'IntersectionObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
    (navigator as any).mediaDevices = {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: mocks.trackStop }] })),
    };
    vi.stubGlobal(
        'AudioContext',
        class {
            state = 'running';
            createAnalyser() {
                return {};
            }
            createMediaStreamSource() {
                return { connect() {}, disconnect() {} };
            }
            close() {}
        }
    );
});

describe('Settings Legacy tab', () => {
    it('shows a Legacy tab that renders the recipient setup', async () => {
        renderSettings();
        fireEvent.click(screen.getByRole('button', { name: /Legacy/ }));

        expect(await screen.findByText(/sam@example.com/)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Legacy' })).toBeInTheDocument();
        expect(screen.getByText('Recipients')).toBeInTheDocument();
        expect(screen.getByText('Dedication')).toBeInTheDocument();
        expect(screen.getByText('Live Legacy Portal')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Download Legacy Archive/ })).toBeInTheDocument();
    });

    it('switching tabs mid-recording stops the recorder and releases the microphone', async () => {
        renderSettings();
        fireEvent.click(screen.getByRole('button', { name: /Legacy/ }));
        await screen.findByText(/sam@example.com/);

        fireEvent.click(screen.getByRole('button', { name: 'Record' }));
        await screen.findByText(/Recording/);
        mocks.trackStop.mockClear();

        fireEvent.click(screen.getByRole('button', { name: /About/ }));

        await waitFor(() => expect(mocks.recorderStop).toHaveBeenCalledTimes(1));
        expect(mocks.trackStop).toHaveBeenCalled();
        // A take that was cut off is dropped, not saved.
        expect(mocks.saveLegacyDedicationAudio).not.toHaveBeenCalled();
    });

    it('asks for the browser default microphone, with no deviceId', async () => {
        renderSettings();
        fireEvent.click(screen.getByRole('button', { name: /Legacy/ }));
        await screen.findByText(/sam@example.com/);

        fireEvent.click(screen.getByRole('button', { name: 'Record' }));
        await screen.findByText(/Recording/);

        const getUserMedia = navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
        expect(getUserMedia).toHaveBeenCalledTimes(1);
        const constraints = getUserMedia.mock.calls[0][0] as { audio: Record<string, unknown> };
        expect(constraints.audio).not.toHaveProperty('deviceId');
    });

    it('shows a readable error when the microphone cannot be opened', async () => {
        (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
            new DOMException('no such device', 'OverconstrainedError')
        );
        renderSettings();
        fireEvent.click(screen.getByRole('button', { name: /Legacy/ }));
        await screen.findByText(/sam@example.com/);

        fireEvent.click(screen.getByRole('button', { name: 'Record' }));

        await waitFor(() =>
            expect(mocks.pushMessage).toHaveBeenCalledWith(
                'error',
                expect.stringMatching(/microphone/i)
            )
        );
        expect(screen.queryByText(/Recording/)).not.toBeInTheDocument();
    });

    it('closing Settings mid-recording stops the recorder and releases the microphone', async () => {
        const { unmount } = renderSettings();
        fireEvent.click(screen.getByRole('button', { name: /Legacy/ }));
        await screen.findByText(/sam@example.com/);
        fireEvent.click(screen.getByRole('button', { name: 'Record' }));
        await screen.findByText(/Recording/);
        mocks.trackStop.mockClear();

        unmount();

        expect(mocks.recorderStop).toHaveBeenCalledTimes(1);
        expect(mocks.trackStop).toHaveBeenCalled();
        expect(mocks.saveLegacyDedicationAudio).not.toHaveBeenCalled();
    });
});

/**
 * Settings has five tabs in a fixed order, and the microphone follows the browser default:
 * opening Settings (or any tab) never touches navigator.mediaDevices.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

vi.mock('../../services/dbService', () => ({
    getUserProfile: vi.fn(async () => ({})),
    getLegacyDedicationAudio: vi.fn(async () => null),
    saveLegacyDedicationAudio: vi.fn(),
    saveUserProfile: vi.fn(),
}));
vi.mock('../../services/firebaseConfig', () => ({ auth: { currentUser: { uid: 'u1' } } }));
vi.mock('../../services/exportService', () => ({ generateLegacyArchive: vi.fn() }));
vi.mock('../../services/authService', () => ({
    logoutUser: vi.fn(),
    getReauthMethods: vi.fn(() => ['password']),
    reauthenticateCurrentUser: vi.fn(),
}));
vi.mock('../../services/accountService', () => ({
    deleteAccount: vi.fn(),
    finishAccountDeletion: vi.fn(),
}));
vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({ user: { uid: 'u1', email: 'ada@example.com' } }),
}));
vi.mock('../../components/StatusIndicator', () => ({
    useStatus: () => ({ pushMessage: vi.fn() }),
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
vi.mock('../../contexts/ThemeContext', () => ({
    useTheme: () => ({ theme: 'earthy', setTheme: vi.fn() }),
}));
vi.mock('../../components/VoiceProfileModal', () => ({ default: (): null => null }));

import SettingsModal from '../../components/SettingsModal';

const getUserMedia = vi.fn();
const enumerateDevices = vi.fn();

const renderSettings = () =>
    render(
        <SettingsModal
            onClose={vi.fn()}
            hasPasscode={false}
            onUpdatePasscode={vi.fn()}
            onOpenAuth={vi.fn()}
        />
    );

const tabButtons = () =>
    within(document.querySelector('nav') as HTMLElement).getAllByRole('button');
// Accessible names: the full labels, whatever the screen size.
const tabNames = () => tabButtons().map((b) => b.getAttribute('aria-label'));

beforeEach(() => {
    vi.clearAllMocks();
    (navigator as any).mediaDevices = { getUserMedia, enumerateDevices };
});

describe('Settings tabs', () => {
    it('shows exactly Account, Appearance, Privacy & Data, Legacy, About, in that order', () => {
        renderSettings();
        expect(tabNames()).toEqual(['Account', 'Appearance', 'Privacy & Data', 'Legacy', 'About']);
    });

    it('has a short label for each tab, so all five fit one row on a phone', () => {
        renderSettings();
        const short = tabButtons().map((b) => b.querySelector('span.md\\:hidden')?.textContent);
        expect(short).toEqual(['Account', 'Theme', 'Privacy', 'Legacy', 'About']);
    });

    it('opens each tab at its top, not at the previous tab’s scroll position', () => {
        renderSettings();
        const body = screen.getByTestId('settings-body');
        body.scrollTop = 419;
        fireEvent.click(screen.getByRole('button', { name: 'Legacy' }));
        expect(body.scrollTop).toBe(0);
    });

    it('opens on Account, which holds Sign Out', () => {
        renderSettings();
        expect(screen.getByRole('heading', { name: 'Account' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Sign Out/ })).toBeInTheDocument();
    });

    it('puts the app lock and Delete Account on Privacy & Data', () => {
        renderSettings();
        fireEvent.click(screen.getByRole('button', { name: /Privacy & Data/ }));
        expect(screen.getByText('App lock is off')).toBeInTheDocument();
        expect(screen.getByText(/does not encrypt anything/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /delete account/i })).toBeInTheDocument();
    });

    it('has no Audio tab or microphone picker', () => {
        renderSettings();
        expect(screen.queryByRole('button', { name: /Audio/ })).not.toBeInTheDocument();
        expect(screen.queryByTitle(/microphone/i)).not.toBeInTheDocument();
    });
});

describe('Settings and the microphone', () => {
    it('never calls navigator.mediaDevices when opened or when every tab is visited', async () => {
        renderSettings();
        for (const name of tabNames()) {
            fireEvent.click(screen.getByRole('button', { name: new RegExp(name as string) }));
        }
        await Promise.resolve();
        expect(getUserMedia).not.toHaveBeenCalled();
        expect(enumerateDevices).not.toHaveBeenCalled();
    });
});

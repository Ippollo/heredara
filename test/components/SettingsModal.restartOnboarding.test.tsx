/** Restarting the onboarding tour asks in the app, not with window.confirm. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const journal = vi.hoisted(() => ({ setShowOnboarding: vi.fn() }));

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
        setShowOnboarding: journal.setShowOnboarding,
    }),
}));
vi.mock('../../contexts/ThemeContext', () => ({
    useTheme: () => ({ theme: 'earthy', setTheme: vi.fn() }),
}));
vi.mock('../../components/VoiceProfileModal', () => ({ default: (): null => null }));

import SettingsModal from '../../components/SettingsModal';

describe('Settings restart onboarding', () => {
    it('asks in the app and restarts only when confirmed, without window.confirm', async () => {
        const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
        const onClose = vi.fn();
        render(
            <SettingsModal
                onClose={onClose}
                hasPasscode={false}
                onUpdatePasscode={vi.fn()}
                onOpenAuth={vi.fn()}
            />
        );

        fireEvent.click(screen.getByRole('button', { name: /restart onboarding tour/i }));
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Restart the onboarding tour?');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        });
        expect(journal.setShowOnboarding).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: /restart onboarding tour/i }));
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
        });
        expect(journal.setShowOnboarding).toHaveBeenCalledWith(true);
        expect(onClose).toHaveBeenCalled();
        expect(nativeConfirm).not.toHaveBeenCalled();
        nativeConfirm.mockRestore();
    });
});

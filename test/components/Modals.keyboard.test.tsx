/**
 * Keyboard behaviour of the modals: Escape closes them (except when closing is not
 * allowed), they are announced as dialogs, and Tab stays inside.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('framer-motion', () => ({
    motion: {
        div: ({ children, className }: { children?: ReactNode; className?: string }) => (
            <div className={className}>{children}</div>
        ),
    },
    AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock('../../components/onboarding/OnboardingRecordStep', () => ({
    default: () => (
        <div>
            <h2>Your First Memory</h2>
        </div>
    ),
}));

vi.mock('../../services/dbService', () => ({
    getUserProfile: vi.fn(async () => ({})),
    getLegacyDedicationAudio: vi.fn(async () => null),
    saveLegacyDedicationAudio: vi.fn(),
    saveUserProfile: vi.fn(),
}));
vi.mock('../../services/firebaseConfig', () => ({ auth: { currentUser: { uid: 'u1' } } }));
vi.mock('../../services/exportService', () => ({ generateLegacyArchive: vi.fn() }));
const deleteAccount = vi.fn();
vi.mock('../../services/authService', () => ({
    logoutUser: vi.fn(),
    getReauthMethods: vi.fn(() => ['password']),
    reauthenticateCurrentUser: vi.fn(async () => undefined),
    signUpWithEmail: vi.fn(),
    signInWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
}));
vi.mock('../../services/accountService', () => ({
    deleteAccount: () => deleteAccount(),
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
import { AuthModal } from '../../components/AuthModal';
import { OnboardingTour } from '../../components/OnboardingTour';
import ImageLightbox from '../../components/entry-card/ImageLightbox';

const escape = () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

beforeEach(() => {
    vi.clearAllMocks();
});

describe('SettingsModal keyboard', () => {
    const renderSettings = (onClose = vi.fn()) => {
        render(
            <SettingsModal
                onClose={onClose}
                hasPasscode={false}
                onUpdatePasscode={vi.fn()}
                onOpenAuth={vi.fn()}
            />
        );
        return onClose;
    };

    it('is a labelled modal dialog, and focus starts inside it', () => {
        renderSettings();
        const dialog = screen.getByRole('dialog', { name: 'Settings' });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it('closes on Escape', () => {
        const onClose = renderSettings();
        escape();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does not close on Escape while the account is being deleted', async () => {
        deleteAccount.mockImplementation(() => new Promise<void>(() => {}));
        const onClose = renderSettings();
        fireEvent.click(screen.getByRole('button', { name: /Privacy & Data/ }));
        fireEvent.click(screen.getByRole('button', { name: /delete account/i }));
        fireEvent.change(screen.getByLabelText(/type delete to confirm/i), {
            target: { value: 'DELETE' },
        });
        fireEvent.change(screen.getByLabelText(/account password/i), { target: { value: 'pw' } });
        fireEvent.click(screen.getByRole('button', { name: /delete my account/i }));
        await waitFor(() => expect(deleteAccount).toHaveBeenCalled());

        escape();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('Escape in a confirm dialog on top cancels only that dialog', async () => {
        const onClose = renderSettings();
        const restart = screen.getByRole('button', { name: /restart onboarding tour/i });
        restart.focus();
        fireEvent.click(restart);
        const alert = await screen.findByRole('alertdialog');
        expect(alert.contains(document.activeElement)).toBe(true);

        await act(async () => {
            fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
        });
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(onClose).not.toHaveBeenCalled();
        expect(restart).toHaveFocus();
    });

    it('returns focus to what had it before Settings opened', () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        opener.focus();
        const { unmount } = render(
            <SettingsModal
                onClose={vi.fn()}
                hasPasscode={false}
                onUpdatePasscode={vi.fn()}
                onOpenAuth={vi.fn()}
            />
        );
        expect(opener).not.toHaveFocus();
        unmount();
        expect(opener).toHaveFocus();
        opener.remove();
    });
});

describe('AuthModal keyboard', () => {
    it('is a labelled modal dialog and closes on Escape', () => {
        const onClose = vi.fn();
        render(<AuthModal isOpen onClose={onClose} />);
        expect(screen.getByRole('dialog', { name: 'Welcome to Heredara' })).toHaveAttribute(
            'aria-modal',
            'true'
        );
        escape();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('stays open on Escape when it cannot be closed (the sign-in gate)', () => {
        const onClose = vi.fn();
        render(<AuthModal isOpen onClose={onClose} hideCloseButton />);
        escape();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('wraps Tab from the last control to the first', () => {
        render(<AuthModal isOpen onClose={vi.fn()} />);
        const dialog = screen.getByRole('dialog');
        const controls = Array.from(
            dialog.querySelectorAll<HTMLElement>(
                'a[href], button:not([disabled]), input:not([disabled])'
            )
        );
        const last = controls[controls.length - 1];
        last.focus();
        fireEvent.keyDown(last, { key: 'Tab' });
        expect(document.activeElement).toBe(controls[0]);
    });
});

describe('OnboardingTour keyboard', () => {
    it('is a modal dialog, and Escape does not skip it (only the Skip button does)', () => {
        const onComplete = vi.fn();
        render(<OnboardingTour onComplete={onComplete} />);
        expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
        escape();
        expect(onComplete).not.toHaveBeenCalled();
    });

    it('ignores Escape on the recording step', () => {
        const onComplete = vi.fn();
        render(<OnboardingTour onComplete={onComplete} />);
        fireEvent.click(screen.getByRole('button', { name: /next/i }));
        fireEvent.click(screen.getByRole('button', { name: /next/i }));
        expect(screen.getByText('Your First Memory')).toBeInTheDocument();
        escape();
        expect(onComplete).not.toHaveBeenCalled();
    });
});

describe('ImageLightbox keyboard', () => {
    it('is a modal dialog and closes on Escape', () => {
        const onClose = vi.fn();
        render(<ImageLightbox imageUrl="blob:x" onClose={onClose} onImageError={vi.fn()} />);
        expect(screen.getByRole('dialog', { name: 'Picture' })).toHaveAttribute(
            'aria-modal',
            'true'
        );
        escape();
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const journal = vi.hoisted(() => ({
    processNewEntry: vi.fn(),
    updateVoiceSettings: vi.fn(),
    completeOnboarding: vi.fn(),
}));

vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({
        entries: [] as unknown[],
        loadEntries: vi.fn(),
        processNewEntry: journal.processNewEntry,
        voiceSettings: { authorName: '' },
        updateVoiceSettings: journal.updateVoiceSettings,
        showOnboarding: true,
        completeOnboarding: journal.completeOnboarding,
        isProcessing: false,
        processingEntry: undefined as unknown,
    }),
}));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ setUserId: vi.fn() }) }));
vi.mock('../../hooks/useSecurity', () => ({
    useSecurity: () => ({
        isLocked: false,
        isAppLoaded: true,
        hasPasscode: false,
        handleUnlock: vi.fn(),
        lockApp: vi.fn(),
        resetSecurity: vi.fn(),
        updatePasscodeConfig: vi.fn(),
    }),
}));
vi.mock('../../hooks/useIdleLock', () => ({ useIdleLock: vi.fn() }));
vi.mock('../../hooks/useRecordingRecovery', () => ({
    useRecordingRecovery: () => ({ session: null as unknown }),
}));
vi.mock('../../services/authService', () => ({ logoutUser: vi.fn() }));
vi.mock('../../services/activityTracker', () => ({ isActivityInProgress: (): boolean => false }));
vi.mock('../../components/LockScreen', () => ({ default: (): null => null }));
vi.mock('../../components/AuthModal', () => ({ AuthModal: (): null => null }));
vi.mock('../../components/RecordingDialogs', () => ({
    RecordingLeaveDialog: (): null => null,
    RecoveredRecordingDialog: (): null => null,
}));
vi.mock('../../components/AppLayout', () => ({
    AppLayout: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
// Show what App tells the routes to display.
vi.mock('../../components/AppRoutes', () => ({
    AppRoutes: ({ view, autoExpandId }: { view: string; autoExpandId?: string | null }) => (
        <div data-testid="routes">
            {view}|{autoExpandId ?? 'none'}
        </div>
    ),
}));
vi.mock('../../components/OnboardingTour', () => ({
    OnboardingTour: ({ onComplete }: { onComplete: (r: unknown) => Promise<void> }) => (
        <div>
            <button
                onClick={() =>
                    onComplete({
                        userName: 'Ada',
                        firstRecording: { blob: new Blob(['a']), duration: 9 },
                    })
                }
            >
                finish with recording
            </button>
            <button onClick={() => onComplete({})}>skip</button>
        </div>
    ),
}));

import App from '../../App';

describe('App onboarding completion', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.history.replaceState(null, '', '/');
        journal.updateVoiceSettings.mockResolvedValue(undefined);
        journal.completeOnboarding.mockResolvedValue(undefined);
        // Behaves like the real one: reports the new id straight away, resolves later.
        journal.processNewEntry.mockImplementation(
            async (_i, _d, _p, onCreated?: (id: string) => void) => {
                onCreated?.('entry-42');
                return 'entry-42';
            }
        );
    });

    it('opens the Journal with the new entry requested expanded', async () => {
        render(<App />);
        expect(await screen.findByTestId('routes')).toHaveTextContent('home|none');

        fireEvent.click(await screen.findByText('finish with recording'));

        await waitFor(() =>
            expect(screen.getByTestId('routes')).toHaveTextContent('journal|entry-42')
        );
        expect(journal.processNewEntry).toHaveBeenCalledWith(
            expect.any(Blob),
            9,
            undefined,
            expect.any(Function)
        );
        expect(journal.completeOnboarding).toHaveBeenCalledTimes(1);
        // Settings reads firstName, Home reads authorName.
        expect(journal.updateVoiceSettings).toHaveBeenCalledWith(
            expect.objectContaining({ authorName: 'Ada', firstName: 'Ada' })
        );
    });

    it('skipping completes onboarding, records nothing and stays on Home', async () => {
        render(<App />);
        fireEvent.click(await screen.findByText('skip'));

        await waitFor(() => expect(journal.completeOnboarding).toHaveBeenCalledTimes(1));
        expect(journal.processNewEntry).not.toHaveBeenCalled();
        expect(screen.getByTestId('routes')).toHaveTextContent('home|none');
    });
});

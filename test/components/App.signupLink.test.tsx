// ?signup=1 opens Create Account at the signed-out gate, and is dropped once signed in.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { useState } from 'react';

const state = vi.hoisted(() => ({
    user: null as { uid: string } | null,
    isAppLoaded: true,
}));

vi.mock('../../services/recordingGuard', () => ({
    isLeaveRisky: (): boolean => false,
    getActiveRecordingControls: (): null => null,
}));
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({
        entries: [] as unknown[],
        loadEntries: vi.fn(),
        voiceSettings: { authorName: '' },
        showOnboarding: false,
        isProcessing: false,
        processingEntry: undefined as unknown,
    }),
}));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('../../contexts/ThemeContext', () => ({ useTheme: () => ({ setUserId: vi.fn() }) }));
vi.mock('../../hooks/useSecurity', () => ({
    useSecurity: () => ({ isLocked: false, isAppLoaded: state.isAppLoaded, hasPasscode: false }),
}));
vi.mock('../../hooks/useIdleLock', () => ({ useIdleLock: vi.fn() }));
vi.mock('../../hooks/useRecordingRecovery', () => ({
    useRecordingRecovery: () => ({ session: null as unknown }),
}));
vi.mock('../../services/authService', () => ({ logoutUser: vi.fn() }));
vi.mock('../../services/activityTracker', () => ({
    isActivityInProgress: (): boolean => false,
    isRecordingInProgress: (): boolean => false,
}));
// Like the real modal, it reads initialMode once, on mount.
vi.mock('../../components/AuthModal', () => ({
    AuthModal: function FakeAuthModal({ initialMode }: { initialMode: string }) {
        const [mode] = useState(initialMode);
        return <div>gate: {mode}</div>;
    },
}));
vi.mock('../../components/AppLayout', () => ({ AppLayout: () => <div>the app</div> }));
vi.mock('../../components/AppRoutes', () => ({ AppRoutes: (): null => null }));
vi.mock('../../components/LockScreen', () => ({ default: (): null => null }));
vi.mock('../../components/RecordingDialogs', () => ({
    RecordingLeaveDialog: (): null => null,
    RecoveredRecordingDialog: (): null => null,
}));
vi.mock('../../components/legacy/LegacyPortal', () => ({ default: () => <div>portal</div> }));

import App from '../../App';

const address = () => window.location.pathname + window.location.search + window.location.hash;
const visit = (url: string, historyState: unknown = null) =>
    window.history.replaceState(historyState, '', url);

describe('App: the signup link', () => {
    beforeEach(() => {
        state.user = null;
        state.isAppLoaded = true;
    });

    it('opens sign-in without the parameter', () => {
        visit('/');
        render(<App />);
        expect(screen.getByText('gate: signin')).toBeInTheDocument();
    });

    it('opens Create Account with ?signup=1, also after a refresh', () => {
        visit('/?signup=1');
        const first = render(<App />);
        expect(screen.getByText('gate: signup')).toBeInTheDocument();
        expect(address()).toBe('/?signup=1');
        first.unmount();

        render(<App />);
        expect(screen.getByText('gate: signup')).toBeInTheDocument();
    });

    it('still opens Create Account when the app finishes loading after the first render', () => {
        state.isAppLoaded = false;
        visit('/?signup=1');
        const view = render(<App />);
        state.isAppLoaded = true;
        view.rerender(<App />);
        expect(screen.getByText('gate: signup')).toBeInTheDocument();
    });

    it('removes only signup once signed in, so signing out opens sign-in', () => {
        visit('/journal?a=2&signup=1#top', { view: 'journal', kept: true });
        const view = render(<App />);
        const length = window.history.length;

        state.user = { uid: 'u1' };
        view.rerender(<App />);
        expect(address()).toBe('/journal?a=2#top');
        expect(window.history.state).toEqual({ view: 'journal', kept: true });
        expect(window.history.length).toBe(length);

        state.user = null;
        view.rerender(<App />);
        expect(screen.getByText('gate: signin')).toBeInTheDocument();
    });

    it('removes it when an already signed-in user follows the link', () => {
        state.user = { uid: 'u1' };
        visit('/?signup=1');
        render(<App />);
        expect(address()).toBe('/');
        expect(window.history.state).toEqual({ view: 'home' });
    });

    it('leaves a legacy portal address alone', async () => {
        state.user = { uid: 'u1' };
        visit('/legacy/abc123?signup=1');
        render(<App />);
        expect(await screen.findByText('portal')).toBeInTheDocument();
        expect(address()).toBe('/legacy/abc123?signup=1');
    });
});

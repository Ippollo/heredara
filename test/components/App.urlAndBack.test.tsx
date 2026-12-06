// The URL picks the view on load, and Back closes the topmost open overlay (Settings,
// the image lightbox) before it changes views.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { useBackToClose } from '../../hooks/useBackToClose';

const guard = vi.hoisted(() => ({ risky: false }));

vi.mock('../../services/recordingGuard', () => ({
    isLeaveRisky: () => guard.risky,
    getActiveRecordingControls: (): null => null,
}));
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({
        entries: [] as unknown[],
        loadEntries: vi.fn(),
        processNewEntry: vi.fn(),
        voiceSettings: { authorName: '' },
        showOnboarding: false,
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
vi.mock('../../services/activityTracker', () => ({
    isActivityInProgress: (): boolean => false,
    isRecordingInProgress: (): boolean => false,
}));
vi.mock('../../components/LockScreen', () => ({ default: (): null => null }));
vi.mock('../../components/AuthModal', () => ({ AuthModal: (): null => null }));
vi.mock('../../components/RecordingDialogs', () => ({
    RecordingLeaveDialog: () => <div>leave dialog</div>,
    RecoveredRecordingDialog: (): null => null,
}));
vi.mock('../../components/AppLayout', () => ({
    AppLayout: ({
        children,
        setView,
        onOpenSettings,
    }: {
        children?: ReactNode;
        setView: (v: string) => void;
        onOpenSettings: () => void;
    }) => (
        <div>
            <button onClick={() => setView('journal')}>go journal</button>
            <button onClick={onOpenSettings}>open settings</button>
            {children}
        </div>
    ),
}));
vi.mock('../../components/AppRoutes', () => ({
    AppRoutes: (props: { view: string }) => <div data-testid="routes">{props.view}</div>,
}));
vi.mock('../../components/SettingsModal', async () => {
    const { useBackToClose: useBack } = await import('../../hooks/useBackToClose');
    return {
        default: function FakeSettings({ onClose }: { onClose: () => void }) {
            useBack(true, onClose);
            return <button onClick={onClose}>close settings</button>;
        },
    };
});

import App from '../../App';

const routes = () => screen.getByTestId('routes');
const wait = (ms: number) =>
    act(async () => {
        await new Promise((r) => setTimeout(r, ms));
    });
// jsdom fires popstate asynchronously, later under a busy full-suite run, so wait for the
// event itself (not a fixed delay), then let React flush. The cap stops a hang if no
// popstate comes.
const back = () =>
    act(async () => {
        const popped = new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 1000);
            window.addEventListener(
                'popstate',
                () => {
                    clearTimeout(timer);
                    resolve();
                },
                { once: true }
            );
        });
        window.history.back();
        await popped;
        await new Promise((r) => setTimeout(r, 0));
    });

describe('App: the URL picks the view', () => {
    beforeEach(() => {
        guard.risky = false;
    });

    it('loading /journal shows the Journal and does not add a history entry', () => {
        window.history.replaceState(null, '', '/journal');
        const length = window.history.length;
        render(<App />);
        expect(routes()).toHaveTextContent('journal');
        expect(window.location.pathname).toBe('/journal');
        expect(window.history.length).toBe(length);
    });

    it('an unknown path shows Home and tidies the URL', () => {
        window.history.replaceState(null, '', '/nonsense');
        render(<App />);
        expect(routes()).toHaveTextContent('home');
        expect(window.location.pathname).toBe('/');
    });
});

describe('App: Back closes what is open first', () => {
    beforeEach(() => {
        guard.risky = false;
        window.history.replaceState(null, '', '/');
    });

    it('Back closes Settings and stays on the view', async () => {
        render(<App />);
        fireEvent.click(screen.getByText('go journal'));
        fireEvent.click(screen.getByText('open settings'));
        await wait(5);
        expect(screen.getByText('close settings')).toBeInTheDocument();

        await back();
        expect(screen.queryByText('close settings')).not.toBeInTheDocument();
        expect(routes()).toHaveTextContent('journal');
        expect(window.location.pathname).toBe('/journal');
    });

    it('closing Settings with its button leaves no dead Back press', async () => {
        render(<App />);
        fireEvent.click(screen.getByText('go journal'));
        fireEvent.click(screen.getByText('open settings'));
        await wait(5);
        fireEvent.click(screen.getByText('close settings'));
        await wait(100);
        expect(routes()).toHaveTextContent('journal');

        await back();
        expect(routes()).toHaveTextContent('home');
    });

    it('Back during a recording still asks first', async () => {
        render(<App />);
        fireEvent.click(screen.getByText('go journal'));
        guard.risky = true;
        await back();
        expect(screen.getByText('leave dialog')).toBeInTheDocument();
        expect(routes()).toHaveTextContent('journal');
    });
});

describe('useBackToClose', () => {
    const Overlay = ({ label }: { label: string }) => {
        const [open, setOpen] = useState(false);
        useBackToClose(open, () => setOpen(false));
        return (
            <div>
                <button onClick={() => setOpen(true)}>open {label}</button>
                {open && <button onClick={() => setOpen(false)}>close {label}</button>}
            </div>
        );
    };

    beforeEach(() => {
        window.history.replaceState({ view: 'journal' }, '', '/journal');
    });

    it('Back closes the topmost of two stacked overlays first', async () => {
        render(
            <>
                <Overlay label="card" />
                <Overlay label="lightbox" />
            </>
        );
        fireEvent.click(screen.getByText('open card'));
        await wait(5);
        fireEvent.click(screen.getByText('open lightbox'));
        await wait(5);

        await back();
        expect(screen.queryByText('close lightbox')).not.toBeInTheDocument();
        expect(screen.getByText('close card')).toBeInTheDocument();

        await back();
        expect(screen.queryByText('close card')).not.toBeInTheDocument();
    });

    it('closing with the button removes the extra history entry', async () => {
        render(<Overlay label="a" />);
        const before = window.history.state;
        fireEvent.click(screen.getByText('open a'));
        await wait(5);
        expect(window.history.state.overlay).toBe(1);
        fireEvent.click(screen.getByText('close a'));
        await wait(100);
        expect(window.history.state).toEqual(before);
    });
});

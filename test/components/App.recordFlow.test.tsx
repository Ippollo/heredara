// What App does with the Record screen's requests: a new entry or a memory opens in
// the Journal, the prompt text reaches processNewEntry, and old history lands on Record.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';

const journal = vi.hoisted(() => ({ processNewEntry: vi.fn() }));

vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({
        entries: [] as unknown[],
        loadEntries: vi.fn(),
        processNewEntry: journal.processNewEntry,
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
    RecordingLeaveDialog: (): null => null,
    RecoveredRecordingDialog: (): null => null,
}));
vi.mock('../../components/AppLayout', () => ({
    AppLayout: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

interface RoutesProps {
    view: string;
    autoExpandId?: string | null;
    onOpenEntry: (id: string) => void;
    onRecordingComplete: (blob: Blob, duration: number, promptText?: string) => Promise<void>;
    onTextComplete: (text: string, promptText?: string) => Promise<void>;
}
// Show what App tells the routes to display, and let the test act as the Record screen.
vi.mock('../../components/AppRoutes', () => ({
    AppRoutes: (props: RoutesProps) => (
        <div>
            <div data-testid="routes">
                {props.view}|{props.autoExpandId ?? 'none'}
            </div>
            <button
                onClick={() => props.onRecordingComplete(new Blob(['a']), 12, 'Your first home?')}
            >
                finish recording
            </button>
            <button onClick={() => props.onTextComplete('one two three', 'Your first home?')}>
                submit text
            </button>
            <button onClick={() => props.onOpenEntry('memory-7')}>open memory</button>
        </div>
    ),
}));

import App from '../../App';

const routes = () => screen.getByTestId('routes');

describe('App and the Record screen', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.history.replaceState(null, '', '/');
        // Like the real one: reports the new id straight away, resolves later.
        journal.processNewEntry.mockImplementation(
            async (_i, _d, _p, onCreated?: (id: string) => void) => {
                onCreated?.('entry-42');
                return 'entry-42';
            }
        );
    });

    it('a finished recording opens the Journal on the new entry, with its prompt', async () => {
        render(<App />);
        expect(routes()).toHaveTextContent('home|none');

        fireEvent.click(screen.getByText('finish recording'));

        await waitFor(() => expect(routes()).toHaveTextContent('journal|entry-42'));
        expect(journal.processNewEntry).toHaveBeenCalledWith(
            expect.any(Blob),
            12,
            'Your first home?',
            expect.any(Function)
        );
    });

    it('a typed entry opens the Journal on the new entry, with its prompt', async () => {
        render(<App />);
        fireEvent.click(screen.getByText('submit text'));

        await waitFor(() => expect(routes()).toHaveTextContent('journal|entry-42'));
        expect(journal.processNewEntry).toHaveBeenCalledWith(
            'one two three',
            1,
            'Your first home?',
            expect.any(Function)
        );
    });

    it('the memory card opens the Journal with that entry', () => {
        render(<App />);
        fireEvent.click(screen.getByText('open memory'));
        expect(routes()).toHaveTextContent('journal|memory-7');
        expect(journal.processNewEntry).not.toHaveBeenCalled();
    });

    it('an old biographer history entry lands on Record', () => {
        render(<App />);
        fireEvent.click(screen.getByText('open memory'));
        expect(routes()).toHaveTextContent('journal|memory-7');

        act(() => {
            window.dispatchEvent(new PopStateEvent('popstate', { state: { view: 'biographer' } }));
        });

        expect(routes()).toHaveTextContent('home|none');
    });
});

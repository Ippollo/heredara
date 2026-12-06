/**
 * Label coverage: every button a person can reach has a name that does not rely on a
 * `title` tooltip (an aria-label, or visible text). Icon-only buttons are the risk.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import { unnamedButtons } from '../utils/a11y';

vi.mock('framer-motion', () => ({
    motion: {
        div: ({ children, className }: { children?: ReactNode; className?: string }) => (
            <div className={className}>{children}</div>
        ),
    },
    AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock('../../services/firebaseConfig', () => ({
    auth: { currentUser: { uid: 'u1' } },
    db: {},
    storage: {},
    getConfigBoolean: vi.fn(() => false),
}));
vi.mock('../../hooks/useImageCache', () => ({
    getCachedImageUrl: vi.fn(() => null),
    updateCachedImage: vi.fn(() => ''),
    removeCachedImage: vi.fn(),
}));
vi.mock('../../services/dbService', () => ({
    getEntryAudio: vi.fn(),
    getEntryImage: vi.fn(),
    saveEntry: vi.fn(),
    deleteEntry: vi.fn(),
    deleteEntryImage: vi.fn(),
    getUserProfile: vi.fn(async () => ({})),
    getLegacyDedicationAudio: vi.fn(async () => null),
    saveLegacyDedicationAudio: vi.fn(),
    saveUserProfile: vi.fn(),
}));
vi.mock('../../services/geminiService', () => ({
    analyzeEntry: vi.fn(),
    generateMemoryScape: vi.fn(),
}));
vi.mock('../../services/exportService', () => ({ generateLegacyArchive: vi.fn() }));
vi.mock('../../services/authService', () => ({
    logoutUser: vi.fn(),
    getReauthMethods: vi.fn(() => ['password']),
    reauthenticateCurrentUser: vi.fn(),
    signUpWithEmail: vi.fn(),
    signInWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
}));
vi.mock('../../services/accountService', () => ({
    deleteAccount: vi.fn(),
    finishAccountDeletion: vi.fn(),
}));
vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({ user: { uid: 'u1', email: 'ada@example.com' } }),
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
vi.mock('../../components/AudioVisualizer', () => ({ default: (): null => null }));
vi.mock('../../components/onboarding/OnboardingRecordStep', () => ({
    default: () => <div>record step</div>,
}));

import EntryCard from '../../components/EntryCard';
import { StatusProvider } from '../../components/StatusIndicator';
import SettingsModal from '../../components/SettingsModal';
import { AuthModal } from '../../components/AuthModal';
import { OnboardingTour } from '../../components/OnboardingTour';
import LockScreen from '../../components/LockScreen';
import ImageLightbox from '../../components/entry-card/ImageLightbox';
import { Sidebar } from '../../components/Sidebar';
import { MobileFooter, MobileHeader } from '../../components/MobileNavigation';
import MentorHeader from '../../components/mentor/MentorHeader';
import MentorInputArea from '../../components/mentor/MentorInputArea';
import MentorMessageList from '../../components/mentor/MentorMessageList';
import PinnedInsightsDrawer from '../../components/mentor/PinnedInsightsDrawer';
import RecorderToolbar from '../../components/recorder-modes/RecorderToolbar';
import RecorderAudioMode from '../../components/recorder-modes/RecorderAudioMode';
import { RecorderState, JournalEntry } from '../../types';

const noop = vi.fn();

const entry: JournalEntry = {
    id: 'e1',
    createdAt: Date.now(),
    duration: 120,
    transcription: 'A day out.',
    title: 'A Great Day',
    summary: 'Had a wonderful day.',
    mood: 'joyful',
    tags: ['adventure'],
    insights: [{ type: 'observation', title: 'Growth', content: 'More adventurous.' }],
    isProcessing: false,
    inputType: 'audio',
};

const expectAllNamed = (root: ParentNode) => {
    expect(root.querySelectorAll('button').length).toBeGreaterThan(0);
    expect(unnamedButtons(root)).toEqual([]);
};

beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
});

describe('every button has a name', () => {
    it('entry card, collapsed and expanded, with the options menu open', () => {
        const { container, unmount } = render(
            <StatusProvider>
                <EntryCard
                    entry={entry}
                    onEntryDeleted={noop}
                    onEntryUpdated={noop}
                    defaultExpanded={false}
                />
            </StatusProvider>
        );
        expectAllNamed(container);
        unmount();

        const expanded = render(
            <StatusProvider>
                <EntryCard
                    entry={entry}
                    onEntryDeleted={noop}
                    onEntryUpdated={noop}
                    defaultExpanded={true}
                />
            </StatusProvider>
        );
        expectAllNamed(expanded.container);
        fireEvent.click(screen.getByRole('button', { name: 'More options' }));
        expectAllNamed(expanded.container);
    });

    it('settings, on each tab', () => {
        const { container } = render(
            <SettingsModal
                onClose={noop}
                hasPasscode={false}
                onUpdatePasscode={noop}
                onOpenAuth={noop}
            />
        );
        for (const tab of [/Account/, /Appearance/, /Privacy & Data/, /Legacy/, /About/]) {
            fireEvent.click(screen.getAllByRole('button', { name: tab })[0]);
            expectAllNamed(container);
        }
    });

    it('sign in, onboarding, lock screen, lightbox', () => {
        for (const ui of [
            <AuthModal key="a" isOpen onClose={noop} />,
            <OnboardingTour key="o" onComplete={noop} />,
            <LockScreen key="l" onUnlock={noop} onSignOut={noop} onResetPasscode={noop} />,
            <ImageLightbox key="i" imageUrl="blob:x" onClose={noop} onImageError={noop} />,
        ]) {
            const { container, unmount } = render(ui);
            expectAllNamed(container);
            unmount();
        }
    });

    it('navigation', () => {
        const { container } = render(
            <>
                <Sidebar
                    view="home"
                    setView={noop}
                    onOpenSettings={noop}
                    onLock={noop}
                    hasSecurity
                />
                <MobileHeader setView={noop} hasSecurity onLock={noop} onOpenSettings={noop} />
                <MobileFooter view="home" setView={noop} onOpenSettings={noop} />
            </>
        );
        expectAllNamed(container);
    });

    it('mentor', () => {
        const messages = [
            { id: 'm1', role: 'model' as const, text: 'Hello there.' },
            { id: 'm2', role: 'user' as const, text: 'Hi.' },
        ];
        const { container } = render(
            <>
                <MentorHeader
                    pinnedCount={1}
                    onShowPinned={noop}
                    onNewSession={noop}
                    onClose={noop}
                />
                <MentorMessageList
                    messages={messages as never}
                    pinnedIds={new Set(['m1'])}
                    onPinMessage={noop}
                    isTyping={false}
                    messagesEndRef={React.createRef<HTMLDivElement>()}
                />
                <MentorInputArea
                    inputText="hi"
                    onInputChange={noop}
                    onSend={noop}
                    isTyping={false}
                />
                <PinnedInsightsDrawer
                    isOpen
                    onClose={noop}
                    messages={messages as never}
                    pinnedIds={new Set(['m1'])}
                    onUnpin={noop}
                />
            </>
        );
        expectAllNamed(container);
    });

    it('recorder toolbar and audio controls, in each state', () => {
        const toolbar = render(
            <>
                <RecorderToolbar mode="audio" onModeChange={noop} isDark={false} />
                <RecorderToolbar mode="text" onModeChange={noop} isDark hasText onSubmit={noop} />
            </>
        );
        expectAllNamed(toolbar.container);
        toolbar.unmount();

        for (const state of [RecorderState.Idle, RecorderState.Recording, RecorderState.Paused]) {
            const { container, unmount } = render(
                <RecorderAudioMode
                    recorderState={state}
                    timer={5}
                    analyser={null}
                    isDark={false}
                    visualizerColor="#000"
                    onStartRecording={noop}
                    onStopRecording={noop}
                    onPauseRecording={noop}
                    onResumeRecording={noop}
                    onDiscardRecording={noop}
                    onUploadClick={noop}
                />
            );
            expectAllNamed(container);
            unmount();
        }
    });

    it('toggle buttons say what they do, and mode switches report their state', () => {
        render(<RecorderToolbar mode="audio" onModeChange={noop} isDark={false} />);
        expect(screen.getByRole('button', { name: 'Audio mode' })).toHaveAttribute(
            'aria-pressed',
            'true'
        );
        expect(screen.getByRole('button', { name: 'Text mode' })).toHaveAttribute(
            'aria-pressed',
            'false'
        );
    });
});

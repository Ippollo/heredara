// The Record screen as AppRoutes shows it: the real HomeDashboard, Recorder and
// PromptPicker, with the microphone and services mocked.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { BiographerResponse, JournalEntry } from '../../types';

const mocks = vi.hoisted(() => ({
    startRecording: vi.fn(),
    recorderOptions: null as null | { onRecordingComplete: (b: Blob, d: number) => void },
    getCoreProfile: vi.fn(),
    getBiographerAnalysis: vi.fn(),
}));

vi.mock('framer-motion', () => ({
    motion: {
        div: ({ children, className }: { children?: ReactNode; className?: string }) => (
            <div className={className}>{children}</div>
        ),
    },
    AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock('../../hooks/useAudioRecorder', () => ({
    useAudioRecorder: (options: { onRecordingComplete: (b: Blob, d: number) => void }) => {
        mocks.recorderOptions = options;
        return {
            timer: 0,
            analyser: null as AnalyserNode | null,
            startRecording: mocks.startRecording,
            stopRecording: vi.fn(),
            pauseRecording: vi.fn(),
            resumeRecording: vi.fn(),
            discardRecording: vi.fn(),
            cleanup: vi.fn(),
        };
    },
}));
vi.mock('../../services/dbService', () => ({ getCoreProfile: mocks.getCoreProfile }));
vi.mock('../../services/geminiService', () => ({
    getBiographerAnalysis: mocks.getBiographerAnalysis,
}));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

// The email notice on Home imports the auth service; this user has no providers to show it for.
vi.mock('../../services/authService', () => ({
    reloadEmailVerified: vi.fn(),
    resendVerificationEmail: vi.fn(),
    wasVerificationSent: vi.fn(),
}));
vi.mock('../../components/StatusIndicator', () => ({
    useStatus: () => ({ pushMessage: vi.fn() }),
}));

let journalState: { entries: JournalEntry[]; biographerCache: BiographerResponse | null };
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({
        ...journalState,
        setBiographerCache: vi.fn(),
        voiceSettings: { authorName: 'Ada Lovelace' },
        processingEntry: null as unknown,
        selectedInputId: '',
        setSelectedInputId: vi.fn(),
        updateEntryState: vi.fn(),
        addEntryState: vi.fn(),
        setLifeThemesCache: vi.fn(),
    }),
}));

import { AppRoutes } from '../../components/AppRoutes';
import {
    LEGACY_TRAINING_PROMPTS,
    STATIC_PROMPTS,
    pickDailyPrompt,
} from '../../services/promptCatalog';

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

const entry = (id: string, createdAt: number, over: Partial<JournalEntry> = {}): JournalEntry => ({
    id,
    createdAt,
    transcription: `Words of ${id}`,
    title: `Title ${id}`,
    mood: 'Calm',
    tags: [],
    insights: [],
    isProcessing: false,
    ...over,
});

const setup = () => {
    const props = {
        view: 'home' as const,
        setView: vi.fn(),
        onOpenEntry: vi.fn(),
        onRecordingComplete: vi.fn().mockResolvedValue(undefined),
        onTextComplete: vi.fn().mockResolvedValue(undefined),
    };
    render(<AppRoutes {...props} />);
    return props;
};

const dailyText = () => `“${pickDailyPrompt(STATIC_PROMPTS).text}”`;
// The prompt as the recorder shows it (straight quotes) once it is selected.
const inRecorder = (text: string) => screen.queryByText(`"${text}"`);

describe('Record screen', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        journalState = { entries: [], biographerCache: null };
        mocks.getCoreProfile.mockResolvedValue(null);
    });

    it("tapping Today's question selects the prompt and does not start recording", () => {
        setup();
        const daily = pickDailyPrompt(STATIC_PROMPTS);
        expect(inRecorder(daily.text)).toBeNull();

        fireEvent.click(screen.getByText(dailyText()));

        expect(inRecorder(daily.text)).toBeInTheDocument();
        expect(mocks.startRecording).not.toHaveBeenCalled();
    });

    it('"More prompts" opens the picker; picking closes it and selects the prompt', async () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: /More prompts/ }));
        const dialog = screen.getByRole('dialog', { name: 'Prompts' });

        // Any prompt other than today's question, so the choice is visible in the recorder.
        const choice = STATIC_PROMPTS.find((p) => p.id !== pickDailyPrompt(STATIC_PROMPTS).id)!;
        fireEvent.click(await within(dialog).findByText(`“${choice.text}”`));

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(inRecorder(choice.text)).toBeInTheDocument();
        expect(mocks.startRecording).not.toHaveBeenCalled();
        expect(mocks.getBiographerAnalysis).not.toHaveBeenCalled();
    });

    it('a Legacy training prompt from the picker lands in the recorder', async () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: /More prompts/ }));
        const dialog = screen.getByRole('dialog', { name: 'Prompts' });

        fireEvent.click(within(dialog).getByRole('button', { name: 'Legacy' }));
        fireEvent.click(await within(dialog).findByText(`“${LEGACY_TRAINING_PROMPTS[0].text}”`));

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(inRecorder(LEGACY_TRAINING_PROMPTS[0].text)).toBeInTheDocument();
        expect(mocks.startRecording).not.toHaveBeenCalled();
    });

    it('a finished recording passes the selected prompt text along', async () => {
        const props = setup();
        const daily = pickDailyPrompt(STATIC_PROMPTS);
        fireEvent.click(screen.getByText(dailyText()));

        const blob = new Blob(['audio']);
        await act(async () => {
            mocks.recorderOptions!.onRecordingComplete(blob, 12);
        });

        expect(props.onRecordingComplete).toHaveBeenCalledWith(blob, 12, daily.text);
        // The prompt is cleared once the entry has been handed on.
        await waitFor(() => expect(inRecorder(daily.text)).toBeNull());
    });

    it('a typed entry passes the selected prompt text along', async () => {
        const props = setup();
        const daily = pickDailyPrompt(STATIC_PROMPTS);
        fireEvent.click(screen.getByText(dailyText()));

        fireEvent.click(screen.getByTitle('Text Mode'));
        fireEvent.change(screen.getByPlaceholderText('Write your thoughts...'), {
            target: { value: 'My answer' },
        });
        await act(async () => {
            fireEvent.click(screen.getByTitle('Save Entry'));
        });

        expect(props.onTextComplete).toHaveBeenCalledWith('My answer', daily.text);
    });

    it('without a prompt, entries are passed on with no prompt text', async () => {
        const props = setup();
        const blob = new Blob(['audio']);
        await act(async () => {
            mocks.recorderOptions!.onRecordingComplete(blob, 4);
        });
        expect(props.onRecordingComplete).toHaveBeenCalledWith(blob, 4, undefined);
    });

    it('the Latest Memory card asks for the Journal with that entry', () => {
        journalState.entries = [
            entry('processing', Date.now(), { isProcessing: true }),
            entry('latest', Date.now() - 1000),
        ];
        const props = setup();
        fireEvent.click(screen.getByRole('button', { name: /Latest Memory.*Open This Memory/ }));
        expect(props.onOpenEntry).toHaveBeenCalledWith('latest');
    });

    it('the On This Day card asks for the Journal with that entry', () => {
        const lastYear = new Date();
        lastYear.setFullYear(lastYear.getFullYear() - 1);
        journalState.entries = [
            entry('latest', Date.now()),
            entry('flashback', lastYear.getTime(), { inputType: 'audio' }),
        ];
        const props = setup();
        fireEvent.click(screen.getByRole('button', { name: /On This Day.*Listen Back/ }));
        expect(props.onOpenEntry).toHaveBeenCalledWith('flashback');
    });

    it('with no entries the card shows Get Started and opens nothing', () => {
        const props = setup();
        expect(screen.getByText('Get Started')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Get Started/ })).toBeNull();
        expect(props.onOpenEntry).not.toHaveBeenCalled();
    });
});

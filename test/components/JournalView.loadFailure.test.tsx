import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { JournalEntry } from '../../types';

vi.mock('../../services/firebaseConfig', () => ({
    auth: { currentUser: null },
    db: {},
    storage: {},
    getConfigBoolean: vi.fn(() => false),
}));
vi.mock('../../services/dbService', () => ({ getEntryImage: vi.fn() }));
vi.mock('../../hooks/useImageCache', () => ({ getCachedImageUrl: vi.fn(() => null) }));
vi.mock('../../services/geminiService', () => ({ semanticSearch: vi.fn() }));
vi.mock('../../components/EntryList', () => ({
    default: ({ entries }: { entries: JournalEntry[] }) => (
        <ul>
            {entries.map((e) => (
                <li key={e.id}>{e.title}</li>
            ))}
        </ul>
    ),
}));
vi.mock('../../components/Recorder', () => ({ default: () => <div>recorder</div> }));

const journal = vi.hoisted(() => ({
    state: {} as Record<string, unknown>,
}));
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => journal.state,
}));

import JournalView from '../../components/JournalView';
import HomeDashboard from '../../components/HomeDashboard';

const entry: JournalEntry = {
    id: 'e1',
    createdAt: Date.now(),
    transcription: 'body',
    title: 'Kept entry',
    mood: 'Calm',
    tags: [],
    insights: [],
    isProcessing: false,
};

let loadEntries: ReturnType<typeof vi.fn>;

beforeEach(() => {
    loadEntries = vi.fn().mockResolvedValue(undefined);
    journal.state = {
        entries: [] as JournalEntry[],
        entriesLoadFailed: false,
        loadEntries,
        voiceSettings: { authorName: '' },
        biographerCache: null,
        deleteEntryState: vi.fn(),
        updateEntryState: vi.fn(),
        galleryImageCache: null,
        setGalleryImageCache: vi.fn(),
    };
});

describe('Journal with no entries', () => {
    it('invites a new user to record, and does not mention a search', () => {
        journal.state.entriesLoaded = true;
        render(<JournalView onBack={vi.fn()} />);
        expect(screen.getByText('Your journal starts here')).toBeInTheDocument();
        expect(screen.queryByText(/for this search/)).not.toBeInTheDocument();
    });

    it('says neither while the entries are still loading', () => {
        journal.state.entriesLoaded = false;
        render(<JournalView onBack={vi.fn()} />);
        expect(screen.queryByText('Your journal starts here')).not.toBeInTheDocument();
        expect(screen.queryByText(/for this search/)).not.toBeInTheDocument();
    });
});

describe('Journal when the load failed', () => {
    it('says the journal could not load, not that it is empty, and Retry reloads', async () => {
        journal.state.entriesLoadFailed = true;
        render(<JournalView onBack={vi.fn()} />);

        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent(/Couldn.t load your journal/);
        expect(screen.queryByText(/No memories found/)).not.toBeInTheDocument();
        expect(screen.queryByText(/0 Memories Collected/)).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
        await waitFor(() => expect(loadEntries).toHaveBeenCalledTimes(1));
    });

    it('does not show the gallery invitation either', () => {
        journal.state.entriesLoadFailed = true;
        render(<JournalView onBack={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: /Gallery/ }));
        expect(screen.queryByText('Your Visual Archive')).not.toBeInTheDocument();
        expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    it('shows no error after a successful load of an empty journal', () => {
        render(<JournalView onBack={vi.fn()} />);
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByText(/0 Memories Collected/)).toBeInTheDocument();
    });

    it('keeps the entries already shown and offers Retry', () => {
        journal.state.entries = [entry];
        journal.state.entriesLoadFailed = true;
        render(<JournalView onBack={vi.fn()} />);
        expect(screen.getByText('Kept entry')).toBeInTheDocument();
        expect(screen.getByRole('alert')).toBeInTheDocument();
    });
});

describe('Record screen when the load failed', () => {
    const renderHome = () =>
        render(
            <HomeDashboard
                onSelectPrompt={vi.fn()}
                onOpenPromptPicker={vi.fn()}
                onOpenEntry={vi.fn()}
                onClearPrompt={vi.fn()}
                onRecordingComplete={vi.fn()}
                onTextComplete={vi.fn()}
                recorderProps={
                    {
                        recorderState: 'idle',
                        setRecorderState: vi.fn(),
                        selectedPrompt: null,
                        selectedInputId: 'default',
                        onInputIdChange: vi.fn(),
                    } as never
                }
            />
        );

    it('replaces the "Your Story Begins" invitation with the Retry notice', async () => {
        journal.state.entriesLoadFailed = true;
        renderHome();
        expect(screen.getByRole('alert')).toHaveTextContent(/Couldn.t load your journal/);
        expect(screen.queryByText('Your Story Begins')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
        await waitFor(() => expect(loadEntries).toHaveBeenCalledTimes(1));
    });

    it('still invites the first memory when the load worked and the journal is empty', () => {
        renderHome();
        expect(screen.getByText('Your Story Begins')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
});

describe('Journal entry count', () => {
    it('uses the singular for one entry and the plural otherwise', () => {
        journal.state.entries = [entry];
        const { unmount } = render(<JournalView onBack={vi.fn()} />);
        expect(screen.getByText('1 Memory Collected')).toBeInTheDocument();
        unmount();

        journal.state.entries = [entry, { ...entry, id: 'e2' }];
        render(<JournalView onBack={vi.fn()} />);
        expect(screen.getByText('2 Memories Collected')).toBeInTheDocument();
    });
});

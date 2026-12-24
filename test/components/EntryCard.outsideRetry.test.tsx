import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { JournalEntry } from '../../types';

vi.mock('../../services/firebaseConfig', () => ({
    auth: { currentUser: null },
    db: {},
    storage: {},
    getConfigBoolean: vi.fn(() => false),
}));
vi.mock('../../hooks/useAiAccess', () => ({
    useAiAccess: () => ({ allowed: true, enforced: true, loading: false }),
}));
vi.mock('../../services/dbService', () => ({
    getEntryAudio: vi.fn(),
    getEntryImage: vi.fn(),
    saveEntry: vi.fn(),
    deleteEntry: vi.fn(),
    deleteEntryImage: vi.fn(),
}));
vi.mock('../../services/geminiService', () => ({ generateMemoryScape: vi.fn() }));

import EntryCard from '../../components/EntryCard';
import { StatusProvider } from '../../components/StatusIndicator';
import { trackRetry } from '../../services/entryRetryTracker';

const entry: JournalEntry = {
    id: 'a',
    createdAt: 1,
    transcription: 'text',
    title: '',
    mood: '',
    tags: [],
    insights: [],
    inputType: 'text',
    isProcessing: false,
    processingStatus: 'failed',
    processingError: 'It did not finish.',
};

describe('EntryCard during a retry started elsewhere', () => {
    beforeAll(() => {
        Element.prototype.scrollIntoView = vi.fn();
    });

    it('is busy, with Try again, Re-analyze and Delete unavailable, until the retry ends', async () => {
        render(
            <StatusProvider>
                <EntryCard
                    entry={entry}
                    onEntryDeleted={vi.fn()}
                    onEntryUpdated={vi.fn()}
                    defaultExpanded
                />
            </StatusProvider>
        );
        fireEvent.click(screen.getByRole('button', { name: 'More options' }));
        const reanalyze = screen.getByRole('button', { name: 'Re-analyze' });
        const remove = screen.getByRole('button', { name: 'Delete Entry' });
        expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

        // Another entry's retry changes nothing here.
        await act(async () => void trackRetry('other', () => Promise.resolve(entry)));
        expect(remove).toBeEnabled();

        let finish!: (e: JournalEntry) => void;
        act(() => void trackRetry('a', () => new Promise((resolve) => (finish = resolve))));
        expect(screen.getByText('Processing...')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
        expect(reanalyze).toBeDisabled();
        expect(remove).toBeDisabled();

        await act(async () => finish(entry));
        expect(screen.queryByText('Processing...')).toBeNull();
        expect(remove).toBeEnabled();
    });
});

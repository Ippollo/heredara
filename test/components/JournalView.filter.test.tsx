import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { JournalEntry } from '../../types';

vi.mock('../../services/firebaseConfig', () => ({
    auth: { currentUser: null },
    db: {},
    storage: {},
    analytics: {},
    perf: {},
    logAnalyticsEvent: vi.fn(),
    getConfigBoolean: vi.fn(() => false),
    startPerformanceTrace: vi.fn(() => ({ stop: vi.fn() })),
}));
vi.mock('../../services/dbService', () => ({ getEntryImage: vi.fn() }));
vi.mock('../../hooks/useImageCache', () => ({ getCachedImageUrl: vi.fn(() => null) }));
vi.mock('../../services/geminiService', () => ({ semanticSearch: vi.fn() }));
// Keep the test about the list: render each entry as its title and transcript
vi.mock('../../components/EntryList', () => ({
    default: ({ entries }: { entries: JournalEntry[] }) => (
        <ul>
            {entries.map((e) => (
                <li key={e.id}>
                    {e.title} / {e.transcription}
                </li>
            ))}
        </ul>
    ),
}));

let mockEntries: JournalEntry[] = [];
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({
        entries: mockEntries,
        deleteEntryState: vi.fn(),
        updateEntryState: vi.fn(),
        galleryImageCache: null as Map<string, string> | null,
        setGalleryImageCache: vi.fn(),
    }),
}));

import JournalView from '../../components/JournalView';
import { semanticSearch } from '../../services/geminiService';

const now = Date.now();
const make = (id: string, mood: string, over: Partial<JournalEntry> = {}): JournalEntry => ({
    id,
    createdAt: now - Number(id.replace('e', '')) * 1000,
    transcription: `body ${id}`,
    title: `Title ${id}`,
    mood,
    tags: [],
    insights: [],
    isProcessing: false,
    ...over,
});

const base = [
    make('e1', 'Happy'),
    make('e2', 'Happy'),
    make('e3', 'Happy'),
    make('e4', 'Sad'),
    make('e5', 'Sad'),
    make('e6', 'Happy'),
    make('e7', 'Happy'),
];

const renderView = () => render(<JournalView onBack={vi.fn()} />);
const rerenderWith = (view: ReturnType<typeof renderView>, entries: JournalEntry[]) => {
    mockEntries = entries;
    view.rerender(<JournalView onBack={vi.fn()} />);
};
const clickMood = (mood: string) => fireEvent.click(screen.getByRole('button', { name: mood }));
const edit = (entries: JournalEntry[], id: string, over: Partial<JournalEntry>) =>
    entries.map((e) => (e.id === id ? { ...e, ...over } : e));

describe('JournalView with a filter active', () => {
    beforeEach(() => {
        mockEntries = base;
        vi.mocked(semanticSearch).mockReset();
    });

    it('drops a deleted entry from a mood-filtered list', () => {
        const view = renderView();
        clickMood('Happy');
        expect(screen.getByText(/Title e2/)).toBeInTheDocument();
        expect(screen.queryByText(/Title e4/)).not.toBeInTheDocument();

        rerenderWith(
            view,
            base.filter((e) => e.id !== 'e2')
        );
        expect(screen.queryByText(/Title e2/)).not.toBeInTheDocument();
        expect(screen.getByText(/Title e1/)).toBeInTheDocument();
    });

    it('shows the new content of an edited entry while filtered', () => {
        const view = renderView();
        clickMood('Happy');
        expect(screen.getByText('Title e1 / body e1')).toBeInTheDocument();

        rerenderWith(view, edit(base, 'e1', { title: 'Edited', transcription: 'new body' }));
        expect(screen.getByText('Edited / new body')).toBeInTheDocument();
        expect(screen.queryByText('Title e1 / body e1')).not.toBeInTheDocument();
    });

    it('shows a new matching entry, and removes an entry whose mood changed', () => {
        const view = renderView();
        clickMood('Happy');

        rerenderWith(view, [...base, make('e9', 'Happy', { title: 'Brand new' })]);
        expect(screen.getByText(/Brand new/)).toBeInTheDocument();

        rerenderWith(view, edit(base, 'e1', { mood: 'Sad' }));
        expect(screen.queryByText(/Title e1/)).not.toBeInTheDocument();
    });

    it('shows a short inline error when Search Deeper fails, and clears it on the next edit', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(semanticSearch).mockRejectedValue(new Error('Cloud Function returned error'));
        renderView();
        const input = screen.getByPlaceholderText('Search your memories...');
        fireEvent.change(input, { target: { value: 'family' } });
        fireEvent.click(screen.getByTitle('Search with AI for deeper meaning'));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(/Couldn't search by meaning/);
        // The keyword filter still works and no "found by meaning" result is shown.
        expect(screen.queryByText(/Found/)).not.toBeInTheDocument();

        fireEvent.change(input, { target: { value: 'family t' } });
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('keeps an AI search result live: delete and edit apply, new entries stay out', async () => {
        vi.mocked(semanticSearch).mockResolvedValue(['e1', 'e4']);
        const view = renderView();
        fireEvent.change(screen.getByPlaceholderText('Search your memories...'), {
            target: { value: 'family' },
        });
        fireEvent.click(screen.getByTitle('Search with AI for deeper meaning'));
        await waitFor(() => expect(screen.getByText(/Found/)).toBeInTheDocument());
        expect(screen.getByText(/Title e1/)).toBeInTheDocument();
        expect(screen.getByText(/Title e4/)).toBeInTheDocument();
        expect(screen.queryByText(/Title e2/)).not.toBeInTheDocument();

        const next = edit(
            base.filter((e) => e.id !== 'e4'),
            'e1',
            { title: 'Edited e1' }
        );
        rerenderWith(view, [...next, make('e9', 'Happy', { title: 'Brand new' })]);
        expect(screen.queryByText(/Title e4/)).not.toBeInTheDocument();
        expect(screen.getByText(/Edited e1/)).toBeInTheDocument();
        expect(screen.queryByText(/Brand new/)).not.toBeInTheDocument();
    });

    it('shows the empty message when nothing matches, and everything again after clearing', () => {
        const view = renderView();
        clickMood('Sad');
        rerenderWith(
            view,
            base.filter((e) => e.mood !== 'Sad')
        );
        // The Sad pill is gone from the bar but the filter is still on: nothing matches
        expect(screen.getByText('No memories found for this search.')).toBeInTheDocument();

        fireEvent.click(screen.getByTitle('Clear all filters'));
        expect(screen.getByText(/Title e1/)).toBeInTheDocument();
        expect(screen.queryByText('No memories found for this search.')).not.toBeInTheDocument();
    });

    describe('instant keyword search', () => {
        const search = (value: string) =>
            fireEvent.change(screen.getByPlaceholderText('Search your memories...'), {
                target: { value },
            });
        const rich = [
            ...base,
            make('e8', 'Happy', { title: 'Lake day', transcription: 'we found a heron' }),
            make('e9', 'Sad', { tags: ['Family'], transcription: 'plain' }),
            make('e10', 'Happy', { tags: ['family', 'beach'], transcription: 'plain' }),
        ];

        it('filters as you type without calling the AI, and clears with the query', () => {
            mockEntries = rich;
            renderView();
            search('heron');
            expect(screen.getByText(/Lake day/)).toBeInTheDocument();
            expect(screen.queryByText(/Title e1 /)).not.toBeInTheDocument();
            expect(semanticSearch).not.toHaveBeenCalled();

            search('nothing like this');
            expect(screen.getByText('No memories found for this search.')).toBeInTheDocument();

            search('');
            expect(screen.getByText(/Title e1 /)).toBeInTheDocument();
            expect(semanticSearch).not.toHaveBeenCalled();
        });

        it('editing the query after an AI search returns to keyword filtering', async () => {
            mockEntries = rich;
            vi.mocked(semanticSearch).mockResolvedValue(['e1', 'e4']);
            renderView();
            search('heron');
            fireEvent.click(screen.getByTitle('Search with AI for deeper meaning'));
            await waitFor(() => expect(screen.getByText(/Found/)).toBeInTheDocument());
            // AI result wins: e1 has no "heron" but is shown, the keyword match is not
            expect(screen.getByText(/Title e1 /)).toBeInTheDocument();
            expect(screen.queryByText(/Lake day/)).not.toBeInTheDocument();

            search('heron ');
            expect(screen.queryByText(/Found/)).not.toBeInTheDocument();
            expect(screen.getByText(/Lake day/)).toBeInTheDocument();
            expect(screen.queryByText(/Title e1 /)).not.toBeInTheDocument();
        });

        it('filters by tag from the tag control, most used first with counts', () => {
            mockEntries = rich;
            renderView();
            const select = screen.getByLabelText('Filter by tag') as HTMLSelectElement;
            const labels = Array.from(select.options).map((o) => o.textContent);
            expect(labels).toEqual(['All tags', 'Family (2)', 'beach (1)']);

            fireEvent.change(select, { target: { value: 'family' } });
            expect(screen.getByText(/Title e9/)).toBeInTheDocument();
            expect(screen.getByText(/Title e10/)).toBeInTheDocument();
            expect(screen.queryByText(/Title e1 /)).not.toBeInTheDocument();

            clickMood('Sad');
            expect(screen.getByText(/Title e9/)).toBeInTheDocument();
            expect(screen.queryByText(/Title e10/)).not.toBeInTheDocument();

            fireEvent.click(screen.getByTitle('Clear all filters'));
            expect(screen.getByText(/Title e1 /)).toBeInTheDocument();
            expect((screen.getByLabelText('Filter by tag') as HTMLSelectElement).value).toBe('');
        });
    });
});

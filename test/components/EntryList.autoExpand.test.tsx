import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { JournalEntry } from '../../types';

// Each card as its title, marked when it was asked to open.
vi.mock('../../components/EntryCard', () => ({
    default: ({ entry, defaultExpanded }: { entry: JournalEntry; defaultExpanded: boolean }) => (
        <div data-testid="card">
            {entry.title}
            {defaultExpanded ? ' (open)' : ''}
        </div>
    ),
}));

import EntryList from '../../components/EntryList';

const entries: JournalEntry[] = Array.from({ length: 25 }, (_, i): JournalEntry => ({
    id: `e${i + 1}`,
    createdAt: 1000 - i,
    transcription: '',
    title: `Entry ${i + 1}`,
    mood: 'Calm',
    tags: [],
    insights: [],
    isProcessing: false,
}));

describe('EntryList opening an entry', () => {
    it('shows an entry asked to open even when it is past the first page', () => {
        render(
            <EntryList
                entries={entries}
                onEntryDeleted={vi.fn()}
                onEntryUpdated={vi.fn()}
                autoExpandId="e14"
            />
        );
        expect(screen.getByText('Entry 14 (open)')).toBeInTheDocument();
        expect(screen.getAllByTestId('card')).toHaveLength(14);

        fireEvent.click(screen.getByText('Load More Memories'));
        expect(screen.getAllByTestId('card')).toHaveLength(24);
    });

    it('shows the first page when nothing is asked to open', () => {
        render(<EntryList entries={entries} onEntryDeleted={vi.fn()} onEntryUpdated={vi.fn()} />);
        expect(screen.getAllByTestId('card')).toHaveLength(10);
    });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import React, { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { JournalEntry } from '../../types';

vi.mock('../../services/geminiService', () => ({ semanticSearch: vi.fn() }));

import FilterBar from '../../components/FilterBar';
import { semanticSearch } from '../../services/geminiService';
import {
    EMPTY_ENTRY_FILTER,
    applyFilters,
    type EntryFilter,
} from '../../services/utils/entryFilter';

const make = (id: string, mood: string, createdAt = Date.now()): JournalEntry => ({
    id,
    createdAt,
    transcription: `body ${id}`,
    title: `Title ${id}`,
    mood,
    tags: [],
    insights: [],
    isProcessing: false,
});

// Moods by use: Joy 4, Calm 3, then Awe, Bliss, Cozy, Dread, Eager with 2 each (ties
// alphabetical), then Fear and Glad with 1. The 6 pills are Joy, Calm, Awe, Bliss, Cozy, Dread.
const moods = [
    ...Array(4).fill('Joy'),
    ...Array(3).fill('Calm'),
    ...Array(2).fill('Eager'),
    ...Array(2).fill('Dread'),
    ...Array(2).fill('Cozy'),
    ...Array(2).fill('Bliss'),
    ...Array(2).fill('Awe'),
    'Glad',
    'Fear',
    'Locked',
];
const entries = moods.map((m, i) => make(`e${i}`, m));

let latest: EntryFilter = EMPTY_ENTRY_FILTER;
const Harness = ({ list = entries }: { list?: JournalEntry[] }) => {
    const [filter, setFilter] = useState<EntryFilter>(EMPTY_ENTRY_FILTER);
    latest = filter;
    return <FilterBar entries={list} filter={filter} onFilterChange={setFilter} />;
};

describe('FilterBar moods', () => {
    it('shows the 6 most used moods as pills, ties alphabetical, never Locked', () => {
        render(<Harness />);
        const names = ['Joy', 'Calm', 'Awe', 'Bliss', 'Cozy', 'Dread'];
        const pills = screen
            .getAllByRole('button')
            .map((b) => b.textContent || '')
            .filter((t) => names.includes(t));
        expect(pills).toEqual(names);
        expect(screen.queryByRole('button', { name: 'Eager' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Locked' })).not.toBeInTheDocument();
    });

    it('lists the remaining moods, ordered by use, in a dropdown', () => {
        render(<Harness />);
        const select = screen.getByLabelText('Filter by another mood') as HTMLSelectElement;
        const labels = Array.from(select.options).map((o) => o.textContent);
        expect(labels).toEqual(['More moods', 'Eager (2)', 'Fear (1)', 'Glad (1)']);
    });

    it('filters by a dropdown mood, shows it selected, and clears it', () => {
        render(<Harness />);
        const select = screen.getByLabelText('Filter by another mood') as HTMLSelectElement;
        fireEvent.change(select, { target: { value: 'Fear' } });
        expect(latest.mood).toBe('Fear');
        expect(select.value).toBe('Fear');
        expect(applyFilters(entries, latest)).toHaveLength(1);

        fireEvent.change(select, { target: { value: '' } });
        expect(latest.mood).toBeNull();

        fireEvent.change(select, { target: { value: 'Glad' } });
        fireEvent.click(screen.getByRole('button', { name: 'All' }));
        expect(latest.mood).toBeNull();
        expect(select.value).toBe('');
    });

    it('has no dropdown when 6 or fewer moods exist', () => {
        render(<Harness list={entries.filter((e) => e.mood === 'Joy' || e.mood === 'Calm')} />);
        expect(screen.queryByLabelText('Filter by another mood')).not.toBeInTheDocument();
    });
});

describe('FilterBar dates', () => {
    const dateInputs = () => ({
        start: screen.getByTitle('Start date') as HTMLInputElement,
        end: screen.getByTitle('End date') as HTMLInputElement,
    });

    it('sets local start and end of day and shows the chosen day back', () => {
        render(<Harness />);
        fireEvent.change(dateInputs().start, { target: { value: '2026-03-10' } });
        fireEvent.change(dateInputs().end, { target: { value: '2026-03-11' } });

        expect(latest.dateStart).toBe(new Date(2026, 2, 10, 0, 0, 0, 0).getTime());
        expect(latest.dateEnd).toBe(new Date(2026, 2, 11, 23, 59, 59, 999).getTime());
        expect(dateInputs().start.value).toBe('2026-03-10');
        expect(dateInputs().end.value).toBe('2026-03-11');
    });

    it('includes 21:00 on the end date and 00:05 on the start date, not 00:30 after', () => {
        const list = [
            make('a', 'Joy', new Date(2026, 2, 10, 0, 5).getTime()),
            make('b', 'Joy', new Date(2026, 2, 11, 21, 0).getTime()),
            make('c', 'Joy', new Date(2026, 2, 12, 0, 30).getTime()),
        ];
        render(<Harness list={list} />);
        fireEvent.change(dateInputs().start, { target: { value: '2026-03-10' } });
        fireEvent.change(dateInputs().end, { target: { value: '2026-03-11' } });
        expect(applyFilters(list, latest).map((e) => e.id)).toEqual(['a', 'b']);
    });

    it('clearing a date input clears that bound', () => {
        render(<Harness />);
        fireEvent.change(dateInputs().end, { target: { value: '2026-03-11' } });
        fireEvent.change(dateInputs().end, { target: { value: '' } });
        expect(latest.dateEnd).toBeNull();
    });
});

describe('FilterBar Search Deeper', () => {
    beforeEach(() => {
        vi.mocked(semanticSearch).mockReset();
    });

    it('shows an error when the search fails and leaves the results alone', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(semanticSearch).mockRejectedValue(new Error('boom'));
        render(<Harness />);
        fireEvent.change(screen.getByPlaceholderText('Search your memories...'), {
            target: { value: 'family' },
        });
        fireEvent.click(screen.getByTitle('Search with AI for deeper meaning'));
        expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't search by meaning/);
        await waitFor(() => expect(latest.aiMatchedIds).toBeNull());
    });
});

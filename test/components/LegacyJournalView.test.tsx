/** The recipient portal's journal has one view; the empty Gallery tab is gone. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import LegacyJournalView from '../../components/legacy/LegacyJournalView';
import { formatLocalDate } from '../../services/utils/entryFilter';

const entry = (i: number) => ({
    id: `e${i}`,
    title: `Memory ${i}`,
    transcription: `Words ${i}`,
    mood: 'Calm',
    tags: [] as string[],
    createdAt: 1_700_000_000_000 + i * 86_400_000,
    insights: [] as any[],
});

describe('LegacyJournalView', () => {
    it('has no Gallery tab and still lists the memories', () => {
        render(
            <LegacyJournalView
                entries={[entry(1), entry(2)]}
                authorName="Grandma Rose"
                accessKey="k"
                uid="u"
                onBack={vi.fn()}
            />
        );
        expect(screen.getByText("Grandma's Journal")).toBeInTheDocument();
        expect(screen.getByText('Memory 1')).toBeInTheDocument();
        expect(screen.queryByText(/Gallery/i)).toBeNull();
        expect(screen.queryByRole('button', { name: /Gallery/i })).toBeNull();
    });

    const renderView = (entries: ReturnType<typeof entry>[]) => (
        <LegacyJournalView
            entries={entries}
            authorName="Grandma Rose"
            accessKey="k"
            uid="u"
            onBack={vi.fn()}
        />
    );

    it('shows entries that change while a filter is active, without touching the filter', () => {
        const five = [1, 2, 3, 4, 5].map(entry);
        const { rerender } = render(renderView(five));
        fireEvent.change(screen.getByPlaceholderText('Search memories...'), {
            target: { value: 'memory' },
        });
        expect(screen.getByText('Memory 3')).toBeInTheDocument();

        // An update arrives: one entry is renamed, one is added, one is removed.
        const updated = [
            { ...entry(1), title: 'Memory renamed' },
            entry(2),
            entry(3),
            entry(4),
            entry(6),
        ];
        rerender(renderView(updated));
        expect(screen.getByText('Memory renamed')).toBeInTheDocument();
        expect(screen.getByText('Memory 6')).toBeInTheDocument();
        expect(screen.queryByText('Memory 5')).toBeNull();
        expect(screen.getByPlaceholderText('Search memories...')).toHaveValue('memory');
    });

    it('includes an entry at 21:00 local on the last day of a date range ending today', () => {
        const now = new Date();
        const evening = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21, 0, 0, 0);
        const old = [1, 2, 3, 4].map(entry);
        const tonight = { ...entry(9), title: 'Tonight memory', createdAt: evening.getTime() };
        render(renderView([...old, tonight]));

        const today = formatLocalDate(evening.getTime());
        fireEvent.change(screen.getByTitle('Start date'), { target: { value: today } });
        fireEvent.change(screen.getByTitle('End date'), { target: { value: today } });

        expect(screen.getByText('Tonight memory')).toBeInTheDocument();
        expect(screen.queryByText('Memory 1')).toBeNull();
    });
});

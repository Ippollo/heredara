import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { JournalEntry, LifeThemes } from '../../types';

const mocks = vi.hoisted(() => ({
    access: { allowed: true as boolean | null, enforced: true as boolean | null, loading: false },
    journal: {
        entries: [] as unknown[],
        lifeThemesCache: null as unknown,
        reloadCoreProfile: () => Promise.resolve(),
    },
}));
vi.mock('../../hooks/useAiAccess', () => ({ useAiAccess: () => mocks.access }));
vi.mock('../../contexts/JournalContext', () => ({ useJournal: () => mocks.journal }));

import InsightsView, { insightsEmptyMessage, formatSpoken } from '../../components/InsightsView';

const entry = (id: string, duration = 13): JournalEntry =>
    ({
        id,
        title: 'A title',
        transcription: 'one two three',
        createdAt: 1,
        duration,
        inputType: 'audio',
    }) as unknown as JournalEntry;

describe('insightsEmptyMessage', () => {
    it('counts down to the entries Insights needs', () => {
        expect(insightsEmptyMessage(0, true)).toMatch(/Capture more memories/);
        expect(insightsEmptyMessage(1, true)).toBe('Record 2 more entries to unlock insights.');
        expect(insightsEmptyMessage(2, true)).toBe('Record 1 more entry to unlock insights.');
        expect(insightsEmptyMessage(3, true)).toMatch(/being prepared/);
    });

    it('explains the waitlist instead when AI is off, and not while access is unknown', () => {
        expect(insightsEmptyMessage(1, false)).toMatch(/invited to the AI features/);
        expect(insightsEmptyMessage(1, null)).toBe('Record 2 more entries to unlock insights.');
    });
});

describe('formatSpoken', () => {
    it('uses seconds under a minute and minutes after', () => {
        expect(formatSpoken(0)).toEqual({ value: 0, unit: 'minutes' });
        expect(formatSpoken(13)).toEqual({ value: 13, unit: 'seconds' });
        expect(formatSpoken(1)).toEqual({ value: 1, unit: 'second' });
        expect(formatSpoken(60)).toEqual({ value: 1, unit: 'minute' });
        expect(formatSpoken(150)).toEqual({ value: 3, unit: 'minutes' });
    });
});

describe('InsightsView empty state', () => {
    beforeEach(() => {
        mocks.access = { allowed: true, enforced: true, loading: false };
        mocks.journal.lifeThemesCache = null;
    });

    it('shows how many entries are still needed, with the stats, when there is no profile yet', () => {
        mocks.journal.entries = [entry('a')];
        render(<InsightsView onBack={() => {}} />);
        expect(screen.getByText('Record 2 more entries to unlock insights.')).toBeTruthy();
        expect(screen.getByText(/words captured/)).toBeTruthy();
        expect(screen.getByText(/seconds spoken/)).toBeTruthy();
    });

    it('shows the waitlist note to a waitlisted user', () => {
        mocks.access = { allowed: false, enforced: true, loading: false };
        mocks.journal.entries = [entry('a')];
        render(<InsightsView onBack={() => {}} />);
        expect(screen.getByText(/invited to the AI features/)).toBeTruthy();
    });

    it('shows the profile, not the empty state, once there are themes', () => {
        mocks.journal.entries = [entry('a'), entry('b'), entry('c')];
        mocks.journal.lifeThemesCache = {
            themes: [{ title: 'Craft', description: 'Making things well' }],
            lastUpdated: Date.now(),
            entryCount: 3,
        } as unknown as LifeThemes;
        render(<InsightsView onBack={() => {}} />);
        expect(screen.queryByText(/to unlock insights/)).toBeNull();
        expect(screen.getByText('Deep Themes')).toBeTruthy();
    });
});

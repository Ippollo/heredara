import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    journal: {
        entries: ['a', 'b', 'c'].map((id) => ({
            id,
            title: 'A title',
            transcription: 'one two three',
            createdAt: 1,
            duration: 13,
            inputType: 'audio',
        })),
        lifeThemesCache: null as unknown,
        reloadCoreProfile: () => Promise.resolve(),
    },
}));
vi.mock('../../hooks/useAiAccess', () => ({
    useAiAccess: () => ({ allowed: true, enforced: true, loading: false }),
}));
vi.mock('../../contexts/JournalContext', () => ({ useJournal: () => mocks.journal }));

import InsightsView from '../../components/InsightsView';
import { SLOW_NOTICE_DELAY_MS } from '../../hooks/useSlowNotice';

const NOTE = 'Still working. This one is taking a while. You can leave this page and come back.';

const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

const startRefresh = () => {
    let finish!: () => void;
    const promise = new Promise<void>((resolve) => {
        finish = resolve;
    });
    render(<InsightsView onBack={() => {}} onRefreshInsights={() => promise} />);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh analysis' }));
    return { finish };
};

describe('InsightsView slow refresh', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('says it is still going after 30 seconds, in the status region already there', async () => {
        startRefresh();
        const status = screen.getByRole('status');
        expect(status).toBeEmptyDOMElement();
        await advance(SLOW_NOTICE_DELAY_MS - 1);
        expect(screen.queryByText(NOTE)).toBeNull();
        await advance(1);
        expect(status).toHaveTextContent(NOTE);
    });

    // AppRoutes catches a failed refresh, so to this view it ends the same way.
    it('drops the line once the refresh ends, finished or failed', async () => {
        const { finish } = startRefresh();
        await advance(SLOW_NOTICE_DELAY_MS);
        expect(screen.getByText(NOTE)).toBeInTheDocument();
        await act(async () => finish());
        expect(screen.queryByText(NOTE)).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
    });
});

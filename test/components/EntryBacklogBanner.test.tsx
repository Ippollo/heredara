import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { EntryBacklog } from '../../hooks/useEntryBacklog';
import type { BacklogResult } from '../../services/entryBacklog';

const mocks = vi.hoisted(() => ({
    allowed: true as boolean | null,
    journal: {} as Record<string, unknown>,
}));
vi.mock('../../hooks/useAiAccess', () => ({
    useAiAccess: () => ({ allowed: mocks.allowed, enforced: true, loading: false }),
}));
vi.mock('../../contexts/JournalContext', () => ({ useJournal: () => mocks.journal }));

import EntryBacklogBanner, { backlogResultMessage } from '../../components/EntryBacklogBanner';

const processWaiting = vi.fn();
const dismissResult = vi.fn();
const LIMIT = "You've reached today's limit for transcriptions (5). It resets tomorrow at 6:00 PM.";
const outcome = (over: Partial<BacklogResult> = {}): BacklogResult => ({
    done: 0,
    failed: 0,
    stopped: null,
    limitMessage: null,
    ...over,
});
const show = (backlog: Partial<EntryBacklog>, entriesLoaded = true) => {
    mocks.journal = {
        entriesLoaded,
        entryBacklog: {
            waitingCount: 0,
            progress: null,
            result: null,
            processWaiting,
            dismissResult,
            ...backlog,
        },
    };
    return render(<EntryBacklogBanner />);
};
const button = (name: string) => screen.queryByRole('button', { name });

describe('EntryBacklogBanner', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        sessionStorage.clear();
        mocks.allowed = true;
    });

    it.each([
        ['on the waitlist', false, true, 3],
        ['AI access is unknown', null, true, 3],
        ['the journal has not loaded', true, false, 3],
        ['nothing is waiting', true, true, 0],
    ])('shows nothing when %s', (_name, allowed, loaded, waitingCount) => {
        mocks.allowed = allowed;
        expect(show({ waitingCount }, loaded).container.textContent).toBe('');
    });

    it('offers to process the waiting entries', () => {
        show({ waitingCount: 3 });
        expect(screen.getByRole('status')).toHaveTextContent(
            '3 saved entries are waiting for a title and summary.'
        );
        fireEvent.click(button('Process them all')!);
        expect(processWaiting).toHaveBeenCalledTimes(1);
    });

    it('uses the singular for one entry', () => {
        show({ waitingCount: 1 });
        expect(screen.getByText('1 saved entry is waiting for a title and summary.')).toBeTruthy();
        expect(button('Process it')).toBeTruthy();
    });

    it('shows progress, with nothing to press or dismiss', () => {
        show({ waitingCount: 2, progress: { current: 2, total: 3 } });
        expect(screen.getByRole('status')).toHaveTextContent('Processing 2 of 3...');
        expect(screen.queryAllByRole('button')).toHaveLength(0);
    });

    it('at a limit it says so and offers the rest', () => {
        show({
            waitingCount: 1,
            result: outcome({ done: 2, stopped: 'limit', limitMessage: LIMIT }),
        });
        expect(screen.getByText(`2 entries are done. ${LIMIT}`)).toBeTruthy();
        expect(button('Process the rest')).toBeTruthy();
    });

    it('does not offer another try when AI access is gone', () => {
        show({ waitingCount: 1, result: outcome({ stopped: 'waitlist' }) });
        expect(screen.getByText(/on the waitlist/)).toBeTruthy();
        expect(button('Process the rest')).toBeNull();
    });

    it('Dismiss hides it for the session while entries are waiting', () => {
        const first = show({ waitingCount: 2 });
        fireEvent.click(button('Dismiss')!);
        expect(first.container.textContent).toBe('');
        first.unmount();
        expect(show({ waitingCount: 2 }).container.textContent).toBe('');
    });

    it('dismissing a finished run only closes that message', () => {
        const first = show({ result: outcome({ done: 2 }) });
        fireEvent.click(button('Dismiss')!);
        expect(dismissResult).toHaveBeenCalledTimes(1);
        first.unmount();
        show({ waitingCount: 1 });
        expect(button('Process it')).toBeTruthy();
    });

    it.each([
        [outcome({ done: 1 }), /^1 entry is done\.$/],
        [outcome({ done: 3 }), /^3 entries are done\.$/],
        [outcome({ done: 1, failed: 1 }), /^1 entry is done\. 1 entry couldn't be finished\./],
        [outcome({ failed: 2 }), /^2 entries couldn't be finished\./],
        [outcome({ failed: 2, stopped: 'failures' }), /^Processing stopped/],
        [outcome({ stopped: 'unavailable' }), /^The rest couldn't be processed right now\./],
        [outcome(), /^There is nothing left to process\.$/],
    ])('result wording %#', (result, expected) => {
        expect(backlogResultMessage(result)).toMatch(expected);
    });
});

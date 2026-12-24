import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useCallback, useState } from 'react';
import { renderHook, act } from '@testing-library/react';
import type { JournalEntry } from '../../types';

const processor = vi.hoisted(() => ({ retryFailedEntry: vi.fn() }));
vi.mock('../../services/entryProcessor', () => processor);

import { useEntryBacklog } from '../../hooks/useEntryBacklog';

type RetryOptions = { onTranscript?: (e: JournalEntry) => void | Promise<void> };

const waiting = (
    id: string,
    createdAt: number,
    over: Partial<JournalEntry> = {}
): JournalEntry => ({
    id,
    createdAt,
    transcription: 'text',
    title: '',
    mood: '',
    tags: [],
    insights: [],
    inputType: 'text',
    isProcessing: false,
    processingStatus: 'failed',
    processingError: 'waiting',
    ...over,
});
const recording = (id: string, createdAt: number, transcription = '') =>
    waiting(id, createdAt, { inputType: 'audio', transcription });
const finished = (e: JournalEntry): JournalEntry => ({
    ...e,
    title: `Done ${e.id}`,
    processingStatus: null,
    processingError: null,
});

const capError = (group: string, cap = 5) =>
    Object.assign(new Error('cap'), {
        code: 'functions/resource-exhausted',
        details: { group, cap, period: 'day', resetsAt: '2099-01-01T00:00:00.000Z' },
    });
const waitlistError = Object.assign(new Error('waitlist'), {
    code: 'functions/permission-denied',
    details: { reason: 'ai-waitlist' },
});
const unavailableError = Object.assign(new Error('check'), { code: 'functions/unavailable' });

/** The hook with a list like JournalContext's. */
const setup = (initial: JournalEntry[]) =>
    renderHook(() => {
        const [entries, setEntries] = useState(initial);
        const update = useCallback(async (e: JournalEntry) => {
            setEntries((prev) => prev.map((x) => (x.id === e.id ? e : x)));
        }, []);
        return { entries, setEntries, ...useEntryBacklog(entries, update) };
    }).result;

const retriedIds = () => processor.retryFailedEntry.mock.calls.map((c) => c[0].id);
const run = (result: ReturnType<typeof setup>) =>
    act(async () => {
        await result.current.backlog.processWaiting();
    });
/** Each retry fails with the listed error, or succeeds. */
const failWith = (errors: Record<string, unknown>) =>
    processor.retryFailedEntry.mockImplementation(async (e: JournalEntry) => {
        if (errors[e.id]) throw errors[e.id];
        return finished(e);
    });
/** Retries that finish when told to. */
const heldRetries = () => {
    const release = new Map<string, () => void>();
    processor.retryFailedEntry.mockImplementation(
        (e: JournalEntry) => new Promise((resolve) => release.set(e.id, () => resolve(finished(e))))
    );
    return (id: string) => act(async () => release.get(id)!());
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    failWith({});
});
afterEach(() => vi.restoreAllMocks());

describe('useEntryBacklog', () => {
    it('counts only failed entries that can be read and are not being processed', () => {
        const result = setup([
            waiting('a', 1),
            finished(waiting('b', 2)),
            waiting('c', 3, { unreadable: true }),
            waiting('d', 4, { isProcessing: true }),
        ]);
        expect(result.current.backlog.waitingCount).toBe(1);
    });

    it('processes them oldest first, one at a time, with progress and a result', async () => {
        const finish = heldRetries();
        const result = setup([waiting('new', 3), waiting('old', 1), waiting('mid', 2)]);
        act(() => void result.current.backlog.processWaiting());
        expect(retriedIds()).toEqual(['old']);
        expect(result.current.backlog.progress).toEqual({ current: 1, total: 3 });

        await finish('old');
        expect(retriedIds()).toEqual(['old', 'mid']);
        expect(result.current.backlog.progress).toEqual({ current: 2, total: 3 });
        await finish('mid');
        await finish('new');

        expect(result.current.backlog).toMatchObject({
            waitingCount: 0,
            progress: null,
            result: { done: 3, failed: 0, stopped: null },
        });
        expect(result.current.entries.map((e) => e.title)).toEqual([
            'Done new',
            'Done old',
            'Done mid',
        ]);
    });

    it('a second start while running does nothing', async () => {
        const finish = heldRetries();
        const result = setup([waiting('a', 1)]);
        act(() => {
            void result.current.backlog.processWaiting();
            void result.current.backlog.processWaiting();
        });
        await finish('a');
        expect(retriedIds()).toEqual(['a']);
    });

    it('skips an entry deleted or finished since, and uses the latest version of the others', async () => {
        const finish = heldRetries();
        const result = setup([
            waiting('a', 1),
            waiting('deleted', 2),
            waiting('finished', 3),
            waiting('edited', 4),
        ]);
        act(() => void result.current.backlog.processWaiting());
        act(() =>
            result.current.setEntries((prev) =>
                prev
                    .filter((e) => e.id !== 'deleted')
                    .map((e) =>
                        e.id === 'finished'
                            ? finished(e)
                            : e.id === 'edited'
                              ? { ...e, transcription: 'new text' }
                              : e
                    )
            )
        );
        await finish('a');
        expect(retriedIds()).toEqual(['a', 'edited']);
        expect(processor.retryFailedEntry.mock.calls[1][0].transcription).toBe('new text');
        await finish('edited');
        expect(result.current.backlog.result).toMatchObject({ done: 2, stopped: null });
    });

    it('shows a new transcript before the entry is finished', async () => {
        let resolve!: (e: JournalEntry) => void;
        processor.retryFailedEntry.mockImplementation(
            async (e: JournalEntry, options: RetryOptions) => {
                await options.onTranscript?.({ ...e, transcription: 'heard' });
                return new Promise((r) => (resolve = r));
            }
        );
        const result = setup([recording('a', 1)]);
        await act(async () => void result.current.backlog.processWaiting());
        expect(result.current.entries[0].transcription).toBe('heard');
        await act(async () => resolve(finished(recording('a', 1, 'heard'))));
        expect(result.current.backlog.result?.done).toBe(1);
    });

    it('the transcription cap skips recordings without a transcript and does the rest', async () => {
        failWith({ rec1: capError('transcribe') });
        const result = setup([
            recording('rec1', 1),
            recording('rec2', 2),
            recording('hasTranscript', 3, 'heard'),
            waiting('text', 4),
        ]);
        await run(result);
        expect(retriedIds()).toEqual(['rec1', 'hasTranscript', 'text']);
        expect(result.current.backlog.result).toMatchObject({
            done: 2,
            failed: 0,
            stopped: 'limit',
            limitMessage: expect.stringContaining("today's limit for transcriptions (5)"),
        });
        // Left as they were, so they stay waiting.
        expect(result.current.backlog.waitingCount).toBe(2);
        expect(result.current.entries[0]).toEqual(recording('rec1', 1));
    });

    it.each([
        ['the analysis cap', capError('analyze', 10), 'limit'],
        ['the waitlist', waitlistError, 'waitlist'],
        ['a failed usage check', unavailableError, 'unavailable'],
    ])('%s ends the run and leaves the entry waiting', async (_name, error, stopped) => {
        failWith({ b: error });
        const result = setup([waiting('a', 1), waiting('b', 2), waiting('c', 3)]);
        await run(result);
        expect(retriedIds()).toEqual(['a', 'b']);
        expect(result.current.backlog.result).toMatchObject({ done: 1, failed: 0, stopped });
        expect(result.current.backlog.waitingCount).toBe(2);
    });

    it('carries on after one other failure, and leaves that entry out from then on', async () => {
        failWith({ a: new Error('no recording'), c: new Error('no recording') });
        const result = setup([waiting('a', 1), waiting('b', 2), waiting('c', 3), waiting('d', 4)]);
        await run(result);
        expect(retriedIds()).toEqual(['a', 'b', 'c', 'd']);
        expect(result.current.backlog.result).toMatchObject({ done: 2, failed: 2, stopped: null });
        expect(result.current.backlog.waitingCount).toBe(0);
    });

    it('two other failures in a row end the run', async () => {
        failWith({ a: new Error('x'), b: new Error('x') });
        const result = setup([waiting('a', 1), waiting('b', 2), waiting('c', 3)]);
        await run(result);
        expect(retriedIds()).toEqual(['a', 'b']);
        expect(result.current.backlog.result).toMatchObject({ failed: 2, stopped: 'failures' });
        expect(result.current.backlog.waitingCount).toBe(1);
    });

    it('sign-out ends the run: nothing more starts, and nothing from it reaches the state', async () => {
        const finish = heldRetries();
        const result = setup([waiting('a', 1), waiting('b', 2)]);
        act(() => void result.current.backlog.processWaiting());
        act(() => {
            result.current.cancelBacklog();
            // The next account; the same id shows that the late result is dropped.
            result.current.setEntries([waiting('a', 5)]);
        });
        expect(result.current.backlog.progress).toBeNull();

        await finish('a');
        expect(retriedIds()).toEqual(['a']);
        expect(result.current.entries).toEqual([waiting('a', 5)]);
        expect(result.current.backlog).toMatchObject({
            waitingCount: 1,
            progress: null,
            result: null,
        });
    });
});

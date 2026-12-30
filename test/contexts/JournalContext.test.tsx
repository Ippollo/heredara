import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderHook, act, waitFor, screen, render } from '@testing-library/react';
import type { JournalEntry } from '../../types';

const db = vi.hoisted(() => ({
    getAllEntries: vi.fn(),
    saveEntry: vi.fn(),
    getCoreProfile: vi.fn(),
    getUserProfile: vi.fn(),
    saveUserProfile: vi.fn(),
}));
vi.mock('../../services/dbService', () => db);
vi.mock('../../services/firebaseConfig', () => ({
    fetchRemoteConfig: vi.fn().mockResolvedValue(undefined),
}));
const processor = vi.hoisted(() => ({
    clearPendingResults: vi.fn(),
    retryFailedEntry: vi.fn(),
}));
vi.mock('../../services/entryProcessor', () => ({
    processNewEntry: vi.fn(),
    clearPendingResults: processor.clearPendingResults,
    retryFailedEntry: processor.retryFailedEntry,
    toFailedEntry: vi.fn((e: JournalEntry) => ({
        ...e,
        isProcessing: false,
        processingStatus: 'failed',
    })),
}));
// One stable user object, like the real AuthContext (a fresh one per call would change
// the callbacks that depend on `user` on every render).
const auth = vi.hoisted(() => ({ value: { user: { uid: 'u1' } } }));
vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => auth.value,
}));

import { JournalProvider, useJournal } from '../../contexts/JournalContext';
import { StatusProvider } from '../../components/StatusIndicator';

const entry = (id: string, title = id): JournalEntry => ({
    id,
    createdAt: Date.now(),
    transcription: 'text',
    title,
    mood: 'Calm',
    tags: [],
    insights: [],
    isProcessing: false,
});

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <StatusProvider>
        <JournalProvider>{children}</JournalProvider>
    </StatusProvider>
);

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.getAllEntries.mockResolvedValue([]);
    db.saveEntry.mockResolvedValue(undefined);
    db.getCoreProfile.mockResolvedValue(null);
    db.getUserProfile.mockResolvedValue(null);
    db.saveUserProfile.mockResolvedValue(undefined);
});

describe('JournalContext: loading', () => {
    it('flags a failed load, keeps no fake empty state, and Retry clears it', async () => {
        db.getAllEntries.mockRejectedValueOnce(new Error('unavailable'));
        const { result } = renderHook(() => useJournal(), { wrapper });

        await act(async () => {
            await result.current.loadEntries();
        });
        expect(result.current.entriesLoadFailed).toBe(true);
        expect(result.current.entriesLoaded).toBe(false);

        db.getAllEntries.mockResolvedValueOnce([entry('a')]);
        await act(async () => {
            await result.current.loadEntries();
        });
        expect(result.current.entriesLoadFailed).toBe(false);
        expect(result.current.entries.map((e) => e.id)).toEqual(['a']);
    });

    it('is not a failure when the journal is simply empty', async () => {
        const { result } = renderHook(() => useJournal(), { wrapper });
        expect(result.current.entriesLoaded).toBe(false);
        await act(async () => {
            await result.current.loadEntries();
        });
        expect(result.current.entriesLoadFailed).toBe(false);
        expect(result.current.entries).toEqual([]);
        expect(result.current.entriesLoaded).toBe(true);
        act(() => result.current.clearEntries());
        expect(result.current.entriesLoaded).toBe(false);
    });

    it('keeps the entries already shown when a reload fails', async () => {
        db.getAllEntries.mockResolvedValueOnce([entry('a')]);
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {
            await result.current.loadEntries();
        });
        db.getAllEntries.mockRejectedValueOnce(new Error('unavailable'));
        await act(async () => {
            await result.current.loadEntries();
        });
        expect(result.current.entriesLoadFailed).toBe(true);
        expect(result.current.entries.map((e) => e.id)).toEqual(['a']);
    });
});

describe('JournalContext: microphone', () => {
    it('remembers the choice on this device, and ignores one from the old picker', async () => {
        // test/setup.ts stubs localStorage without storing anything; use a working one here.
        const stored = new Map([['vocal_journal_selected_input_u1', 'old-mic']]);
        vi.stubGlobal('localStorage', {
            getItem: (key: string) => stored.get(key) ?? null,
            setItem: (key: string, value: string) => stored.set(key, value),
            removeItem: (key: string) => stored.delete(key),
        });
        const first = renderHook(() => useJournal(), { wrapper });
        await act(async () => {});
        expect(first.result.current.selectedInputId).toBe('default');
        act(() => first.result.current.setSelectedInputId('usb'));
        first.unmount();

        const second = renderHook(() => useJournal(), { wrapper });
        await act(async () => {});
        expect(second.result.current.selectedInputId).toBe('usb');

        // Signing out resets the screen but keeps the choice for the next sign-in.
        act(() => second.result.current.clearUserSettings());
        expect(second.result.current.selectedInputId).toBe('default');
        expect(stored.get('heredara_microphone_u1')).toBe('usb');
        vi.unstubAllGlobals();
    });
});

describe('JournalContext: gallery image cache', () => {
    const withCache = async () => {
        db.getAllEntries.mockResolvedValue([entry('a'), entry('b')]);
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {
            await result.current.loadEntries();
        });
        act(() => {
            result.current.setGalleryImageCache(
                new Map([
                    ['a', 'blob:a'],
                    ['b', 'blob:b'],
                ])
            );
        });
        return result;
    };

    it('drops only the updated entry from the cache (the rest is kept, not reloaded)', async () => {
        const result = await withCache();
        await act(async () => {
            await result.current.updateEntryState(entry('a', 'Edited'));
        });
        expect(Array.from(result.current.galleryImageCache!.entries())).toEqual([['b', 'blob:b']]);
    });

    it('drops the entry even when the save fails (its image URL may be revoked)', async () => {
        const result = await withCache();
        db.saveEntry.mockRejectedValueOnce(new Error('offline'));
        await act(async () => {
            await result.current.updateEntryState(entry('a')).catch(() => {});
        });
        expect(result.current.galleryImageCache!.has('a')).toBe(false);
        expect(result.current.galleryImageCache!.has('b')).toBe(true);
    });

    it('drops a deleted entry from the cache', async () => {
        const result = await withCache();
        act(() => result.current.deleteEntryState('b'));
        expect(Array.from(result.current.galleryImageCache!.keys())).toEqual(['a']);
    });

    it('leaves an empty cache empty', async () => {
        db.getAllEntries.mockResolvedValue([entry('a')]);
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {
            await result.current.loadEntries();
        });
        await act(async () => {
            await result.current.updateEntryState(entry('a', 'Edited'));
        });
        expect(result.current.galleryImageCache).toBeNull();
    });
});

describe('JournalContext: saves', () => {
    it('puts the previous entry back and rethrows when an update cannot be saved', async () => {
        db.getAllEntries.mockResolvedValue([entry('a', 'Old title')]);
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {
            await result.current.loadEntries();
        });

        db.saveEntry.mockRejectedValueOnce(new Error('offline'));
        let error: unknown;
        await act(async () => {
            await result.current
                .updateEntryState(entry('a', 'New title'))
                .catch((e) => (error = e));
        });

        expect(error).toBeInstanceOf(Error);
        expect(result.current.entries[0].title).toBe('Old title');
    });

    it('saves an update once and shows it in the list', async () => {
        db.getAllEntries.mockResolvedValue([entry('a', 'Old title')]);
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {
            await result.current.loadEntries();
        });
        db.saveEntry.mockClear();

        await act(async () => {
            await result.current.updateEntryState(entry('a', 'New title'));
        });

        expect(db.saveEntry).toHaveBeenCalledTimes(1);
        expect(result.current.entries[0].title).toBe('New title');
    });

    it('shows an already-saved entry in the list without writing it again', async () => {
        db.getAllEntries.mockResolvedValue([entry('a', 'Old title')]);
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {
            await result.current.loadEntries();
        });
        db.saveEntry.mockClear();

        await act(async () => {
            await result.current.updateEntryState(entry('a', 'Retried title'), {
                alreadySaved: true,
            });
        });

        expect(db.saveEntry).not.toHaveBeenCalled();
        expect(result.current.entries[0].title).toBe('Retried title');
    });

    it('removes a new entry again when it cannot be saved', async () => {
        const { result } = renderHook(() => useJournal(), { wrapper });
        db.saveEntry.mockRejectedValueOnce(new Error('offline'));
        await act(async () => {
            await result.current.addEntryState(entry('n')).catch(() => {});
        });
        expect(result.current.entries).toEqual([]);
    });

    it('restores the previous voice settings and shows an error when saving them fails', async () => {
        const Probe = () => {
            const { voiceSettings, updateVoiceSettings } = useJournal();
            return (
                <button
                    data-testid="probe"
                    onClick={() => updateVoiceSettings({ authorName: 'New Name' })}
                >
                    name:{voiceSettings.authorName || 'none'}
                </button>
            );
        };
        db.saveUserProfile.mockRejectedValue(new Error('offline'));
        render(
            <StatusProvider>
                <JournalProvider>
                    <Probe />
                </JournalProvider>
            </StatusProvider>
        );

        await act(async () => {
            screen.getByTestId('probe').click();
        });

        expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't save your settings/);
        await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('name:none'));
    });
});

describe('JournalContext: value identity', () => {
    it('keeps the same value when the provider re-renders with no changes', async () => {
        const seen: ReturnType<typeof useJournal>[] = [];
        const Probe = (): null => {
            seen.push(useJournal());
            return null;
        };
        const Parent = ({ tick }: { tick: number }) => (
            <StatusProvider>
                <JournalProvider>
                    <span>{tick}</span>
                    <Probe />
                </JournalProvider>
            </StatusProvider>
        );
        const { rerender } = render(<Parent tick={0} />);
        // Let the mount effects (profile loads) settle.
        await waitFor(() => expect(db.getUserProfile).toHaveBeenCalled());
        await act(async () => {});
        const before = seen[seen.length - 1];

        rerender(<Parent tick={1} />);
        rerender(<Parent tick={2} />);

        expect(seen[seen.length - 1]).toBe(before);
    });

    it('changes the value when something it holds changes', async () => {
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {});
        const before = result.current;
        await act(async () => {
            result.current.setSelectedInputId('mic-2');
        });
        expect(result.current).not.toBe(before);
        expect(result.current.selectedInputId).toBe('mic-2');
    });
});

describe('JournalContext: sign-out', () => {
    it('clearEntries empties the list and drops held analysis results', async () => {
        db.getAllEntries.mockResolvedValue([entry('a')]);
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {
            await result.current.loadEntries();
        });
        expect(result.current.entries).toHaveLength(1);

        act(() => result.current.clearEntries());

        expect(result.current.entries).toEqual([]);
        expect(processor.clearPendingResults).toHaveBeenCalledTimes(1);
    });
});

describe('JournalContext: waiting entries', () => {
    const failed = (id: string): JournalEntry => ({ ...entry(id, ''), processingStatus: 'failed' });
    const load = async () => {
        db.getAllEntries.mockResolvedValue([failed('a')]);
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {
            await result.current.loadEntries();
        });
        return result;
    };

    it('a run updates the list without saving the entry a second time', async () => {
        const result = await load();
        expect(result.current.entryBacklog.waitingCount).toBe(1);
        processor.retryFailedEntry.mockResolvedValue(entry('a', 'Done'));
        await act(async () => {
            await result.current.entryBacklog.processWaiting();
        });
        expect(result.current.entries[0].title).toBe('Done');
        expect(result.current.entryBacklog.result?.done).toBe(1);
        expect(db.saveEntry).not.toHaveBeenCalled();
    });

    it('clearEntries (sign-out) ends a run, and its late result is dropped', async () => {
        const result = await load();
        let finish!: (e: JournalEntry) => void;
        processor.retryFailedEntry.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        act(() => void result.current.entryBacklog.processWaiting());
        expect(result.current.entryBacklog.progress).toEqual({ current: 1, total: 1 });

        act(() => result.current.clearEntries());
        await act(async () => finish(entry('a', 'Done')));
        expect(result.current.entries).toEqual([]);
        expect(result.current.entryBacklog).toMatchObject({ progress: null, result: null });
    });
});

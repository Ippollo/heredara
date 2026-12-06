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
vi.mock('../../services/entryProcessor', () => ({
    processNewEntry: vi.fn(),
    toFailedEntry: vi.fn((e: JournalEntry) => ({
        ...e,
        isProcessing: false,
        processingStatus: 'failed',
    })),
}));
vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({ user: { uid: 'u1' } }),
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

        db.getAllEntries.mockResolvedValueOnce([entry('a')]);
        await act(async () => {
            await result.current.loadEntries();
        });
        expect(result.current.entriesLoadFailed).toBe(false);
        expect(result.current.entries.map((e) => e.id)).toEqual(['a']);
    });

    it('is not a failure when the journal is simply empty', async () => {
        const { result } = renderHook(() => useJournal(), { wrapper });
        await act(async () => {
            await result.current.loadEntries();
        });
        expect(result.current.entriesLoadFailed).toBe(false);
        expect(result.current.entries).toEqual([]);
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

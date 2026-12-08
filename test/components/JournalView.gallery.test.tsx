import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { JournalEntry } from '../../types';

vi.mock('../../services/firebaseConfig', () => ({
    auth: { currentUser: null },
    db: {},
    storage: {},
    getConfigBoolean: vi.fn(() => false),
}));

const getEntryImage = vi.hoisted(() => vi.fn());
const getEntryImageThumb = vi.hoisted(() => vi.fn());
const saveEntryImageThumb = vi.hoisted(() => vi.fn());
const makeThumbnail = vi.hoisted(() => vi.fn());
vi.mock('../../services/dbService', () => ({
    getEntryImage,
    getEntryImageThumb,
    saveEntryImageThumb,
}));
vi.mock('../../services/utils/thumbnail', () => ({ makeThumbnail }));
vi.mock('../../hooks/useImageCache', () => ({
    getCachedImageUrl: vi.fn((id: string, type: string) => `blob:${id}_${type}`),
}));
vi.mock('../../services/geminiService', () => ({ semanticSearch: vi.fn() }));
vi.mock('../../components/EntryList', () => ({ default: () => <div>list</div> }));
vi.mock('../../components/Recorder', () => ({ default: () => <div>recorder</div> }));

const journal = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('../../contexts/JournalContext', () => ({ useJournal: () => journal.state }));

import JournalView from '../../components/JournalView';

const makeEntry = (id: string, createdAt: number, extra: Partial<JournalEntry> = {}) =>
    ({
        id,
        createdAt,
        transcription: '',
        title: `Title ${id}`,
        mood: 'Calm',
        tags: [],
        insights: [],
        isProcessing: false,
        ...extra,
    }) as JournalEntry;

const snapOnly = { hasSnapshot: true, hasGeneratedImage: false };

type Deferred = { resolve: (b: Blob | undefined) => void; reject: (e: unknown) => void };
let pending: Record<string, Deferred>;
let setCache: ReturnType<typeof vi.fn>;

const key = (id: string, type: string) => `${id}:${type}`;
const blob = () => new Blob(['img']);

beforeEach(() => {
    pending = {};
    getEntryImage.mockReset();
    getEntryImageThumb.mockReset();
    saveEntryImageThumb.mockReset();
    saveEntryImageThumb.mockResolvedValue(true);
    makeThumbnail.mockReset();
    makeThumbnail.mockResolvedValue(null);
    getEntryImage.mockImplementation(
        (id: string, type: string) =>
            new Promise<Blob | undefined>((resolve, reject) => {
                pending[key(id, type)] = { resolve, reject };
            })
    );
    setCache = vi.fn();
    journal.state = {
        entries: [],
        entriesLoadFailed: false,
        loadEntries: vi.fn(),
        deleteEntryState: vi.fn(),
        updateEntryState: vi.fn(),
        galleryImageCache: null,
        setGalleryImageCache: setCache,
    };
});

const openGallery = () => {
    render(<JournalView onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Gallery/ }));
};

describe('Gallery loading', () => {
    it('does not read entries whose flags say there is no image', async () => {
        journal.state.entries = [
            makeEntry('none', 3, { hasSnapshot: false, hasGeneratedImage: false }),
            makeEntry('snap', 2, snapOnly),
        ];
        openGallery();
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledTimes(1));
        expect(getEntryImage).toHaveBeenCalledWith('snap', 'snapshot');
        expect(getEntryImage).not.toHaveBeenCalledWith('none', expect.anything());
    });

    it('loads in parallel up to the limit, newest first', async () => {
        journal.state.entries = Array.from({ length: 10 }, (_, i) =>
            makeEntry(`e${i}`, 100 - i, snapOnly)
        );
        openGallery();
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledTimes(5));
        expect(getEntryImage.mock.calls.map((c) => c[0])).toEqual(['e0', 'e1', 'e2', 'e3', 'e4']);

        // Finishing one frees a slot for the next; never more than 5 at once
        await act(async () => pending[key('e0', 'snapshot')].resolve(blob()));
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledTimes(6));
        expect(getEntryImage.mock.calls[5][0]).toBe('e5');
    });

    it('shows each image as it arrives, with placeholders for the rest', async () => {
        journal.state.entries = [makeEntry('a', 3, snapOnly), makeEntry('b', 2, snapOnly)];
        openGallery();
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledTimes(2));

        await act(async () => pending[key('b', 'snapshot')].resolve(blob()));
        await waitFor(() => expect(screen.getAllByAltText('Memory')).toHaveLength(1));
        expect(screen.getAllByTestId('gallery-placeholder')).toHaveLength(1);
        expect(setCache).not.toHaveBeenCalled();

        await act(async () => pending[key('a', 'snapshot')].resolve(blob()));
        await waitFor(() => expect(screen.getAllByAltText('Memory')).toHaveLength(2));
        expect(screen.queryByTestId('gallery-placeholder')).not.toBeInTheDocument();
        await waitFor(() => expect(setCache).toHaveBeenCalledTimes(1));
        const cached = setCache.mock.calls[0][0] as Map<string, string>;
        expect(Array.from(cached.keys()).sort()).toEqual(['a', 'b']);
    });

    it('a failed image does not block the others', async () => {
        journal.state.entries = [makeEntry('bad', 3, snapOnly), makeEntry('good', 2, snapOnly)];
        openGallery();
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledTimes(2));
        await act(async () => pending[key('bad', 'snapshot')].reject(new Error('HTTP 500')));
        await act(async () => pending[key('good', 'snapshot')].resolve(blob()));
        await waitFor(() => expect(screen.getAllByAltText('Memory')).toHaveLength(1));
        expect(screen.queryByTestId('gallery-placeholder')).not.toBeInTheDocument();
        expect(screen.getByText('Title good')).toBeInTheDocument();
    });

    it('a stale flag (true but no image) leaves no hole in the grid', async () => {
        journal.state.entries = [makeEntry('stale', 2, snapOnly), makeEntry('ok', 1, snapOnly)];
        openGallery();
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledTimes(2));
        await act(async () => pending[key('stale', 'snapshot')].resolve(undefined));
        await act(async () => pending[key('ok', 'snapshot')].resolve(blob()));
        await waitFor(() => expect(screen.getAllByAltText('Memory')).toHaveLength(1));
        expect(screen.queryByTestId('gallery-placeholder')).not.toBeInTheDocument();
    });

    it('does not read an old entry with no flags (getEntryImage would return nothing)', async () => {
        journal.state.entries = [makeEntry('old', 1), makeEntry('s', 2, snapOnly)];
        openGallery();
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledWith('s', 'snapshot'));
        await act(async () => pending[key('s', 'snapshot')].resolve(blob()));
        await waitFor(() => expect(setCache).toHaveBeenCalledTimes(1));
        expect(getEntryImage).not.toHaveBeenCalledWith('old', expect.anything());
    });

    it('uses the cache and loads nothing', () => {
        journal.state.entries = [makeEntry('c', 1, snapOnly)];
        journal.state.galleryImageCache = new Map([['c', 'blob:cached']]);
        openGallery();
        expect(screen.getByAltText('Memory')).toHaveAttribute('src', 'blob:cached');
        expect(getEntryImage).not.toHaveBeenCalled();
        expect(setCache).not.toHaveBeenCalled();
    });

    it('with a cache, loads only the entry that is not in it and adds it to the cache', async () => {
        journal.state.entries = [makeEntry('new', 2, snapOnly), makeEntry('c', 1, snapOnly)];
        journal.state.galleryImageCache = new Map([['c', 'blob:cached']]);
        openGallery();
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledTimes(1));
        expect(getEntryImage).toHaveBeenCalledWith('new', 'snapshot');
        expect(screen.getByAltText('Memory')).toHaveAttribute('src', 'blob:cached');
        expect(screen.getAllByTestId('gallery-placeholder')).toHaveLength(1);

        await act(async () => pending[key('new', 'snapshot')].resolve(blob()));
        await waitFor(() => expect(screen.getAllByAltText('Memory')).toHaveLength(2));
        await waitFor(() => expect(setCache).toHaveBeenCalledTimes(1));
        const cached = setCache.mock.calls[0][0] as Map<string, string>;
        expect(Array.from(cached.keys()).sort()).toEqual(['c', 'new']);
        expect(cached.get('c')).toBe('blob:cached');
    });

    it('with a cache, an entry whose image was removed shows no tile', async () => {
        // The context dropped 'gone' from the cache; its stored flag is now false
        journal.state.entries = [makeEntry('gone', 2, snapOnly), makeEntry('c', 1, snapOnly)];
        journal.state.galleryImageCache = new Map([['c', 'blob:cached']]);
        openGallery();
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledWith('gone', 'snapshot'));
        await act(async () => pending[key('gone', 'snapshot')].resolve(undefined));
        await waitFor(() => expect(screen.queryByTestId('gallery-placeholder')).toBeNull());
        expect(screen.getAllByAltText('Memory')).toHaveLength(1);
        expect(screen.queryByText('Title gone')).not.toBeInTheDocument();
    });

    it('with a cache, an entry that was deleted shows no tile', () => {
        journal.state.entries = [makeEntry('c', 1, snapOnly)];
        journal.state.galleryImageCache = new Map([
            ['c', 'blob:cached'],
            ['deleted', 'blob:old'],
        ]);
        openGallery();
        expect(screen.getAllByAltText('Memory')).toHaveLength(1);
        expect(getEntryImage).not.toHaveBeenCalled();
    });
});

describe('Gallery thumbnails', () => {
    it('uses the thumbnail, not the full image, when the entry has one', async () => {
        getEntryImageThumb.mockResolvedValue(blob());
        journal.state.entries = [makeEntry('t', 1, { ...snapOnly, thumbSnapshot: true })];
        openGallery();
        await waitFor(() => expect(screen.getByAltText('Memory')).toBeInTheDocument());
        expect(getEntryImageThumb).toHaveBeenCalledWith('t', 'snapshot');
        expect(screen.getByAltText('Memory')).toHaveAttribute('src', 'blob:t_snapshot_thumb');
        expect(getEntryImage).not.toHaveBeenCalled();
        expect(saveEntryImageThumb).not.toHaveBeenCalled();
    });

    it('falls back to the full image when the thumbnail cannot be loaded', async () => {
        getEntryImageThumb.mockResolvedValue(undefined);
        getEntryImage.mockResolvedValue(blob());
        journal.state.entries = [makeEntry('t', 1, { ...snapOnly, thumbSnapshot: true })];
        openGallery();
        await waitFor(() => expect(screen.getByAltText('Memory')).toBeInTheDocument());
        expect(getEntryImage).toHaveBeenCalledWith('t', 'snapshot');
        expect(screen.getByAltText('Memory')).toHaveAttribute('src', 'blob:t_snapshot');
        expect(saveEntryImageThumb).not.toHaveBeenCalled();
    });

    it('backfills a missing thumbnail from the downloaded image, with no extra download', async () => {
        const full = blob();
        const thumb = new Blob(['small']);
        getEntryImage.mockResolvedValue(full);
        makeThumbnail.mockResolvedValue(thumb);
        journal.state.entries = [makeEntry('n', 1, snapOnly)];
        openGallery();
        await waitFor(() => expect(saveEntryImageThumb).toHaveBeenCalledTimes(1));
        expect(makeThumbnail).toHaveBeenCalledWith(full);
        expect(saveEntryImageThumb).toHaveBeenCalledWith('n', 'snapshot', thumb);
        expect(getEntryImage).toHaveBeenCalledTimes(1);
        expect(getEntryImageThumb).not.toHaveBeenCalled();
    });

    it('does not make a thumbnail for an in-memory image', async () => {
        journal.state.entries = [makeEntry('m', 1, { ...snapOnly, snapshotBlob: blob() })];
        openGallery();
        await waitFor(() => expect(screen.getByAltText('Memory')).toBeInTheDocument());
        expect(getEntryImage).not.toHaveBeenCalled();
        expect(makeThumbnail).not.toHaveBeenCalled();
        expect(saveEntryImageThumb).not.toHaveBeenCalled();
    });

    it('a failed backfill is only logged and the tile stays', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        getEntryImage.mockResolvedValue(blob());
        makeThumbnail.mockResolvedValue(new Blob(['small']));
        saveEntryImageThumb.mockRejectedValue(new Error('offline'));
        journal.state.entries = [makeEntry('n', 1, snapOnly)];
        openGallery();
        await waitFor(() => expect(warn).toHaveBeenCalled());
        expect(screen.getByAltText('Memory')).toBeInTheDocument();
        warn.mockRestore();
    });
});

describe('Gallery follows entry changes', () => {
    it('loads only new entries and drops deleted ones while open', async () => {
        const a = makeEntry('a', 3, snapOnly);
        const b = makeEntry('b', 2, snapOnly);
        journal.state.entries = [a, b];
        const { rerender } = render(<JournalView onBack={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: /Gallery/ }));
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledTimes(2));
        await act(async () => pending[key('a', 'snapshot')].resolve(blob()));
        await act(async () => pending[key('b', 'snapshot')].resolve(blob()));
        await waitFor(() => expect(screen.getAllByAltText('Memory')).toHaveLength(2));

        journal.state.entries = [makeEntry('c', 4, snapOnly), a];
        rerender(<JournalView onBack={vi.fn()} />);
        await waitFor(() => expect(getEntryImage).toHaveBeenCalledTimes(3));
        expect(getEntryImage).toHaveBeenLastCalledWith('c', 'snapshot');
        await act(async () => pending[key('c', 'snapshot')].resolve(blob()));
        await waitFor(() => expect(screen.getAllByAltText('Memory')).toHaveLength(2));
        expect(screen.queryByText('Title b')).not.toBeInTheDocument();
        expect(getEntryImage).toHaveBeenCalledTimes(3);
    });
});

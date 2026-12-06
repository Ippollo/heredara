import React, { useState, useEffect, useMemo, useRef } from 'react';
import { BookOpen, Image as ImageIcon, Calendar, Filter, Book } from 'lucide-react';
import { JournalEntry } from '../types';
import EntryList from './EntryList';
import FilterBar from './FilterBar';
import LoadFailedNotice from './LoadFailedNotice';

import {
    applyFilters,
    isFilterActive,
    EMPTY_ENTRY_FILTER,
    type EntryFilter,
} from '../services/utils/entryFilter';
import { getEntryImage, getEntryImageThumb, saveEntryImageThumb } from '../services/dbService';
import { makeThumbnail } from '../services/utils/thumbnail';
import { getCachedImageUrl } from '../hooks/useImageCache';
import {
    galleryKindsToTry,
    runWithConcurrency,
    GALLERY_CONCURRENCY,
    type GalleryImageKind,
} from '../services/utils/galleryLoader';

import { useJournal } from '../contexts/JournalContext';

const FILTER_THRESHOLD = 5;

interface JournalViewProps {
    autoExpandId?: string | null;
    onBack: () => void;
}

type ViewMode = 'chronicle' | 'gallery';

// Gallery Item Component (displayed after preload)
const GalleryItem: React.FC<{
    entry: JournalEntry;
    imageUrl: string;
    onClick: () => void;
}> = ({ entry, imageUrl, onClick }) => {
    const [isImageLoaded, setIsImageLoaded] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    return (
        <div
            ref={containerRef}
            onClick={onClick}
            className="bg-white p-3 rounded-2xl shadow-md hover:shadow-xl transition-all duration-300 border border-brand-100 group relative cursor-pointer"
        >
            <div className="rounded-xl overflow-hidden relative">
                {!isImageLoaded && (
                    <div className="absolute inset-0 bg-linear-to-r from-brand-100 via-brand-50 to-brand-100 bg-size-[200%_100%] animate-shimmer rounded-lg" />
                )}
                <img
                    src={imageUrl}
                    alt="Memory"
                    className={`w-full object-cover rounded-lg transition-opacity duration-300 ${isImageLoaded ? 'opacity-100' : 'opacity-0'}`}
                    onLoad={() => setIsImageLoaded(true)}
                />
                <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <BookOpen className="w-8 h-8 text-white" />
                </div>
            </div>
            <div className="mt-3 px-1">
                <p className="font-serif font-bold text-brand-900 text-sm line-clamp-1">
                    {entry.title}
                </p>
                <p className="text-[10px] text-brand-600 uppercase tracking-wider font-bold mt-1">
                    {new Date(entry.createdAt).toLocaleDateString()}
                </p>
            </div>
        </div>
    );
};

// Gallery tile shown while an entry's image is still loading
const GalleryPlaceholder: React.FC = () => (
    <div
        data-testid="gallery-placeholder"
        aria-hidden="true"
        className="bg-white p-3 rounded-2xl shadow-md border border-brand-100"
    >
        <div className="aspect-4/3 rounded-lg bg-linear-to-r from-brand-100 via-brand-50 to-brand-100 bg-size-[200%_100%] animate-shimmer" />
    </div>
);

// Gallery View: loads images a few at a time, newest first, and shows each as it arrives
const GalleryView: React.FC<{
    entries: JournalEntry[];
    onItemClick: (entryId: string) => void;
    cachedImages?: Map<string, string> | null;
    onCacheUpdate?: (images: Map<string, string>) => void;
}> = ({ entries, onItemClick, cachedImages, onCacheUpdate }) => {
    // Use cache immediately if available
    const [isLoading, setIsLoading] = useState(!cachedImages);
    const [loadedImages, setLoadedImages] = useState<Map<string, string>>(
        cachedImages || new Map()
    );
    // Entries whose image is queued or being fetched (shown as placeholders)
    const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
    const hasLoadedRef = useRef(false);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    useEffect(() => {
        // Skip if already loaded from cache or loading has started
        if (hasLoadedRef.current) return;
        if (entries.length === 0) {
            setIsLoading(false);
            return;
        }
        hasLoadedRef.current = true;

        // `entries` arrives newest first. Entries whose flags say "no image" are not read.
        // With a session cache, only entries it does not hold are loaded (the journal
        // context drops an entry from the cache when its image or the entry changes).
        const imageMap = new Map<string, string>(cachedImages ?? []);
        const queue = entries
            .map((entry) => ({ entry, kinds: galleryKindsToTry(entry) }))
            .filter((item) => item.kinds.length > 0 && !imageMap.has(item.entry.id));
        setPendingIds(new Set(queue.map((item) => item.entry.id)));
        if (cachedImages && queue.length === 0) {
            setIsLoading(false);
            return;
        }

        // Full-size images downloaded for entries that have no thumbnail yet
        const backfill: { id: string; kind: GalleryImageKind; blob: Blob }[] = [];

        const loadOne = async ({ entry, kinds }: (typeof queue)[number]) => {
            try {
                for (const kind of kinds) {
                    const memoryBlob =
                        kind === 'snapshot' ? entry.snapshotBlob : entry.generatedImageBlob;
                    const hasThumb =
                        (kind === 'snapshot' ? entry.thumbSnapshot : entry.thumbArt) === true;
                    let blob: Blob | undefined = memoryBlob;
                    let cacheType: 'snapshot' | 'art' | 'snapshot_thumb' | 'art_thumb' = kind;
                    // A stored thumbnail is much smaller; fall back to the full image if it fails
                    if (!blob && hasThumb) {
                        blob = await getEntryImageThumb(entry.id, kind).catch(
                            (): undefined => undefined
                        );
                        if (blob) cacheType = `${kind}_thumb`;
                    }
                    if (!blob) {
                        blob = await getEntryImage(entry.id, kind);
                        if (blob && !memoryBlob && !hasThumb) {
                            backfill.push({ id: entry.id, kind, blob });
                        }
                    }
                    if (!blob) continue;
                    const url = getCachedImageUrl(entry.id, cacheType, blob);
                    if (!url) continue;
                    imageMap.set(entry.id, url);
                    if (mountedRef.current) {
                        setLoadedImages((prev) => new Map(prev).set(entry.id, url));
                    }
                    return;
                }
            } finally {
                // A failed or missing image just drops its placeholder
                if (mountedRef.current) {
                    setPendingIds((prev) => {
                        const next = new Set(prev);
                        next.delete(entry.id);
                        return next;
                    });
                }
            }
        };

        const preloadImages = async () => {
            await runWithConcurrency(
                queue,
                GALLERY_CONCURRENCY,
                loadOne,
                () => !mountedRef.current
            );
            if (!mountedRef.current) return;

            // Update parent cache for session persistence, only once everything has been tried
            if (onCacheUpdate) {
                onCacheUpdate(imageMap);
            }

            setIsLoading(false);

            // Thumbnails for what had to be downloaded in full: best effort, two at a
            // time, from the blobs already in hand (no extra downloads).
            await runWithConcurrency(
                backfill,
                2,
                async ({ id, kind, blob }) => {
                    try {
                        const thumb = await makeThumbnail(blob);
                        if (thumb) await saveEntryImageThumb(id, kind, thumb);
                    } catch (e) {
                        console.warn('Thumbnail backfill failed', e);
                    }
                },
                () => !mountedRef.current
            );
        };

        preloadImages();
        // cachedImages is read once, on the first run; later changes must not reload.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entries, onCacheUpdate]);

    // Loading state - ornate gilded frame with shimmer
    if (isLoading && loadedImages.size === 0) {
        return (
            <div className="flex flex-col items-center justify-center h-full min-h-[400px] text-center space-y-6 animate-in fade-in">
                {/* Ornate picture frame */}
                <div className="relative">
                    {/* Outer decorative frame */}
                    <div className="w-36 h-28 rounded-sm bg-linear-to-br from-brand-400 via-brand-300 to-brand-400 p-1 shadow-xl">
                        {/* Inner gold border */}
                        <div className="w-full h-full bg-linear-to-br from-brand-200 via-brand-100 to-brand-200 p-1 rounded-sm">
                            {/* Canvas area - darker so shimmer is visible */}
                            <div className="relative w-full h-full bg-brand-200 rounded-sm overflow-hidden">
                                {/* Shimmer swipe overlay - same as memoryscape */}
                                <div
                                    className="absolute inset-0 animate-shimmer-swipe"
                                    style={{
                                        background:
                                            'linear-gradient(90deg, transparent, rgba(255,255,255,0.7), transparent)',
                                        transform: 'skewX(-20deg) translateX(-150%)',
                                    }}
                                />
                            </div>
                        </div>
                    </div>
                    {/* Corner flourishes */}
                    <div className="absolute -top-1 -left-1 w-3 h-3 border-t-2 border-l-2 border-brand-500 rounded-tl-sm" />
                    <div className="absolute -top-1 -right-1 w-3 h-3 border-t-2 border-r-2 border-brand-500 rounded-tr-sm" />
                    <div className="absolute -bottom-1 -left-1 w-3 h-3 border-b-2 border-l-2 border-brand-500 rounded-bl-sm" />
                    <div className="absolute -bottom-1 -right-1 w-3 h-3 border-b-2 border-r-2 border-brand-500 rounded-br-sm" />
                </div>
                <h3 className="text-xl font-serif font-bold text-brand-900">
                    Gathering your gallery...
                </h3>
            </div>
        );
    }

    // Empty state
    if (loadedImages.size === 0) {
        return (
            <div className="text-center py-20 animate-in fade-in">
                <ImageIcon className="w-16 h-16 mx-auto mb-4 text-brand-200" />
                <h3 className="font-serif text-xl text-brand-800 font-bold">Your Visual Archive</h3>
                <p className="text-brand-600 mt-2">
                    Generate art or upload photos to your entries to populate the gallery.
                </p>
            </div>
        );
    }

    // Loaded gallery
    return (
        <div className="animate-in fade-in duration-500">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {entries
                    .filter((e) => loadedImages.has(e.id) || pendingIds.has(e.id))
                    .map((entry) =>
                        loadedImages.has(entry.id) ? (
                            <GalleryItem
                                key={entry.id}
                                entry={entry}
                                imageUrl={loadedImages.get(entry.id)!}
                                onClick={() => onItemClick(entry.id)}
                            />
                        ) : (
                            <GalleryPlaceholder key={entry.id} />
                        )
                    )}
            </div>
        </div>
    );
};

const JournalView: React.FC<JournalViewProps> = ({ autoExpandId: propsAutoExpandId }) => {
    const {
        entries,
        deleteEntryState: onEntryDeleted,
        updateEntryState: onEntryUpdated,
        entriesLoadFailed,
        loadEntries,
        galleryImageCache: cachedGalleryImages,
        setGalleryImageCache: onGalleryCacheUpdate,
    } = useJournal();
    const [viewMode, setViewMode] = useState<ViewMode>('chronicle');

    const [filter, setFilter] = useState<EntryFilter>(EMPTY_ENTRY_FILTER);
    const [localExpandId, setLocalExpandId] = useState<string | null>(null);

    // Combine prop and local expand ID
    const autoExpandId = localExpandId || propsAutoExpandId;

    // Filter state
    const realEntryCount = entries.filter((e) => !e.isProcessing).length;
    const showFilterBar = realEntryCount >= FILTER_THRESHOLD;
    const entriesUntilUnlock = FILTER_THRESHOLD - realEntryCount;
    // Computed from the live entries so edits, deletes and new entries show straight away
    const activeEntries = useMemo(
        () =>
            isFilterActive(filter)
                ? applyFilters(
                      entries.filter((e) => !e.isProcessing),
                      filter
                  )
                : entries,
        [entries, filter]
    );

    // --- Grouping entries by month for Chronicle ---
    const groupedEntries = useMemo(() => {
        const sorted = [...activeEntries].sort((a, b) => b.createdAt - a.createdAt);

        const groups: { [key: string]: JournalEntry[] } = {};
        sorted.forEach((entry) => {
            const date = new Date(entry.createdAt);
            const key = date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
            if (!groups[key]) groups[key] = [];
            groups[key].push(entry);
        });
        return groups;
    }, [activeEntries]);

    // Handle gallery item click
    const handleGalleryItemClick = (entryId: string) => {
        setLocalExpandId(entryId);
        setViewMode('chronicle');
        setTimeout(
            () =>
                document
                    .getElementById(`entry-${entryId}`)
                    ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
            100
        );
    };

    return (
        <div className="flex flex-col h-full overflow-hidden">
            {/* --- Top Navigation Bar --- */}
            <div className="shrink-0 flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 relative">
                {/* Left: Title */}
                <div className="flex items-center gap-3 z-10">
                    <div className="p-2.5 bg-brand-600 rounded-xl shadow-md">
                        <Book className="w-6 h-6 text-white" />
                    </div>
                    <div>
                        <h2 className="font-serif font-bold text-brand-900 text-2xl">Journal</h2>
                        <p className="text-brand-600 text-xs font-bold uppercase tracking-widest mt-1">
                            {entriesLoadFailed && entries.length === 0
                                ? 'Journal not loaded'
                                : `${entries.length} Memories Collected`}
                        </p>
                    </div>
                </div>

                {/* Center: View Toggle Buttons (Absolute centered on desktop) */}
                <div className="flex justify-center w-full md:w-auto order-3 md:order-0 md:absolute md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 z-0 mt-2 md:mt-0">
                    <div className="flex items-center gap-2 bg-white p-1 rounded-xl border border-brand-100 shadow-sm overflow-x-auto">
                        <button
                            onClick={() => setViewMode('chronicle')}
                            className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wide transition-all flex items-center gap-2 ${viewMode === 'chronicle' ? 'bg-brand-600 text-white shadow-md' : 'text-brand-600 hover:bg-brand-50'}`}
                        >
                            <Calendar className="w-3.5 h-3.5" /> Chronicle
                        </button>
                        <button
                            onClick={() => setViewMode('gallery')}
                            className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wide transition-all flex items-center gap-2 ${viewMode === 'gallery' ? 'bg-brand-600 text-white shadow-md' : 'text-brand-600 hover:bg-brand-50'}`}
                        >
                            <ImageIcon className="w-3.5 h-3.5" /> Gallery
                        </button>
                    </div>
                </div>
            </div>

            {/* --- Main Content Area --- */}
            <div className="flex-1 overflow-y-auto custom-scrollbar relative pr-2">
                <div className="max-w-5xl mx-auto pb-24">
                    {entriesLoadFailed && (
                        <LoadFailedNotice onRetry={loadEntries} className="mb-6" />
                    )}

                    {/* --- FilterBar or Teaser (Above chronicle) --- */}
                    {viewMode === 'chronicle' &&
                        (showFilterBar ? (
                            <FilterBar
                                entries={entries.filter((e) => !e.isProcessing)}
                                filter={filter}
                                onFilterChange={setFilter}
                            />
                        ) : (
                            realEntryCount > 0 && (
                                <div className="bg-paper-50/50 border border-dashed border-paper-200 rounded-2xl p-4 text-center animate-in fade-in mb-6">
                                    <p className="text-sm text-brand-600">
                                        <span className="font-bold text-brand-600">
                                            Add {entriesUntilUnlock} more{' '}
                                            {entriesUntilUnlock === 1 ? 'memory' : 'memories'}
                                        </span>{' '}
                                        to unlock search & filters
                                    </p>
                                </div>
                            )
                        ))}

                    {/* --- MODE: CHRONICLE --- */}
                    {viewMode === 'chronicle' && (
                        <div className="space-y-12">
                            {Object.entries(groupedEntries).map(([period, groupEntries]) => (
                                <div
                                    key={period}
                                    className="relative pl-8 md:pl-12 border-l-2 border-brand-100 ml-4 md:ml-0"
                                >
                                    {/* Timeline Dot & Header */}
                                    <div className="absolute -left-[9px] top-0 w-4 h-4 rounded-full bg-brand-200 border-4 border-[#fdf8f6]"></div>
                                    <h3 className="text-xl font-serif font-bold text-brand-800 mb-6 pl-2 inline-block rounded-r-lg">
                                        {period}
                                    </h3>

                                    <div className="space-y-6">
                                        <EntryList
                                            entries={groupEntries}
                                            onEntryDeleted={onEntryDeleted}
                                            onEntryUpdated={onEntryUpdated}
                                            autoExpandId={autoExpandId}
                                        />
                                    </div>
                                </div>
                            ))}
                            {Object.keys(groupedEntries).length === 0 && !entriesLoadFailed && (
                                <div className="text-center py-20 opacity-50">
                                    <Filter className="w-12 h-12 mx-auto mb-4 text-brand-300" />
                                    <p className="font-serif text-brand-600">
                                        No memories found for this search.
                                    </p>
                                </div>
                            )}
                        </div>
                    )}

                    {/* --- MODE: GALLERY (Preloaded) --- */}
                    {viewMode === 'gallery' && !(entriesLoadFailed && entries.length === 0) && (
                        <GalleryView
                            entries={[...activeEntries].sort((a, b) => b.createdAt - a.createdAt)}
                            onItemClick={handleGalleryItemClick}
                            cachedImages={cachedGalleryImages}
                            onCacheUpdate={onGalleryCacheUpdate}
                        />
                    )}
                </div>
            </div>
        </div>
    );
};

export default JournalView;

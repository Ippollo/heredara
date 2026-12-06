/**
 * LegacyJournalView - Read-only journal view for Legacy Portal
 *
 * Matches the main app's JournalView aesthetic and functionality,
 * but without any editing capabilities.
 */

import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { toObjectUrlIfData } from '../../services/utils/mediaUrl';
import {
    EMPTY_ENTRY_FILTER,
    applyFilters,
    endOfLocalDay,
    formatLocalDate,
    startOfLocalDay,
    type EntryFilter,
} from '../../services/utils/entryFilter';
import type { JournalEntry } from '../../types';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import {
    Book,
    Calendar,
    Search,
    Filter,
    ArrowLeft,
    ChevronDown,
    ChevronUp,
    Play,
    Pause,
    Lightbulb,
    Clock,
    Compass,
    Eye,
    HelpCircle,
    X,
    Loader2,
} from 'lucide-react';

// Helper to get insight icon based on type
const getInsightIcon = (type: string) => {
    switch (type.toLowerCase()) {
        case 'philosophy':
            return <Lightbulb className="w-3.5 h-3.5" />;
        case 'memory':
            return <Clock className="w-3.5 h-3.5" />;
        case 'advice':
            return <Compass className="w-3.5 h-3.5" />;
        case 'observation':
            return <Eye className="w-3.5 h-3.5" />;
        case 'question':
            return <HelpCircle className="w-3.5 h-3.5" />;
        default:
            return <Lightbulb className="w-3.5 h-3.5" />;
    }
};

interface LegacyEntry {
    id: string;
    title: string;
    summary?: string;
    transcription: string;
    mood: string;
    tags: string[];
    createdAt: number;
    insights: any[];
    audioUrl?: string;
    imageUrl?: string;
    hasAudio?: boolean;
    hasImage?: boolean;
    duration?: number;
    inputType?: 'audio' | 'text';
}

interface LegacyJournalViewProps {
    entries: LegacyEntry[];
    authorName: string;
    accessKey: string;
    uid: string;
    onBack: () => void;
}

// ============================================
// Filter Bar Component
// ============================================
const LegacyFilterBar: React.FC<{
    entries: LegacyEntry[];
    filter: EntryFilter;
    onFilterChange: (filter: EntryFilter) => void;
}> = ({ entries, filter, onFilterChange }) => {
    const selectedMood = filter.mood;
    const searchQuery = filter.query;
    // The date inputs show the local day of the stored timestamps.
    const dateStart = filter.dateStart ? formatLocalDate(filter.dateStart) : '';
    const dateEnd = filter.dateEnd ? formatLocalDate(filter.dateEnd) : '';

    // Extract unique moods from entries
    const uniqueMoods = useMemo(() => {
        const moods = new Set<string>();
        entries.forEach((e) => {
            if (e.mood && e.mood !== 'Locked') {
                moods.add(e.mood);
            }
        });
        return Array.from(moods).slice(0, 6);
    }, [entries]);

    const handleMoodChange = (mood: string | null) => {
        onFilterChange({ ...filter, mood });
    };

    const handleSearchChange = (query: string) => {
        onFilterChange({ ...filter, query });
    };

    const handleDateChange = (start: string, end: string) => {
        onFilterChange({
            ...filter,
            dateStart: startOfLocalDay(start),
            dateEnd: endOfLocalDay(end),
        });
    };

    const hasActiveFilters = selectedMood || searchQuery || dateStart || dateEnd;

    return (
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl border border-paper-200 p-4 mb-6 shadow-sm animate-in fade-in slide-in-from-top-2">
            {/* Mood Pills */}
            <div className="flex flex-wrap gap-2 mb-4">
                <button
                    onClick={() => handleMoodChange(null)}
                    className={`px-3 py-1.5 text-xs font-bold rounded-full transition-all ${
                        !selectedMood
                            ? 'bg-brand-600 text-white shadow-md'
                            : 'bg-paper-100 text-brand-600 hover:bg-paper-200'
                    }`}
                >
                    All
                </button>
                {uniqueMoods.map((mood) => (
                    <button
                        key={mood}
                        onClick={() => handleMoodChange(selectedMood === mood ? null : mood)}
                        className={`px-3 py-1.5 text-xs font-bold rounded-full transition-all ${
                            selectedMood === mood
                                ? 'bg-brand-600 text-white shadow-md'
                                : 'bg-paper-100 text-brand-600 hover:bg-paper-200'
                        }`}
                    >
                        {mood}
                    </button>
                ))}
            </div>

            {/* Search Row */}
            <div className="flex gap-2 items-center flex-wrap">
                {/* Search Input */}
                <div className="flex-1 min-w-[200px] relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-brand-300" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => handleSearchChange(e.target.value)}
                        placeholder="Search memories..."
                        className="w-full pl-10 pr-4 py-2.5 bg-paper-50 border border-paper-200 rounded-xl text-sm text-brand-800 placeholder:text-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200 focus:border-brand-300 transition-all"
                    />
                </div>

                {/* Date Picker */}
                <div className="flex items-center gap-1 bg-paper-50 border border-paper-200 rounded-xl px-2">
                    <Calendar className="w-4 h-4 text-brand-300" />
                    <input
                        type="date"
                        value={dateStart}
                        onChange={(e) => handleDateChange(e.target.value, dateEnd)}
                        className="py-2 px-1 text-xs bg-transparent text-brand-600 focus:outline-none w-[100px]"
                        title="Start date"
                    />
                    <span className="text-brand-300 text-xs">–</span>
                    <input
                        type="date"
                        value={dateEnd}
                        onChange={(e) => handleDateChange(dateStart, e.target.value)}
                        className="py-2 px-1 text-xs bg-transparent text-brand-600 focus:outline-none w-[100px]"
                        title="End date"
                    />
                </div>

                {/* Clear Button */}
                {hasActiveFilters && (
                    <button
                        onClick={() => {
                            onFilterChange(EMPTY_ENTRY_FILTER);
                        }}
                        className="px-3 py-2 text-xs font-bold text-brand-600 hover:text-brand-700 hover:bg-paper-100 rounded-xl transition-colors"
                    >
                        Clear
                    </button>
                )}
            </div>
        </div>
    );
};

// ============================================
// Image Lightbox
// ============================================
const LegacyLightbox: React.FC<{ imageUrl: string; onClose: () => void }> = ({
    imageUrl,
    onClose,
}) => {
    const dialogRef = useRef<HTMLDivElement>(null);
    useFocusTrap(dialogRef, { onEscape: onClose });
    return (
        <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Picture"
            tabIndex={-1}
            className="fixed inset-0 z-100 bg-black/95 flex items-center justify-center p-4 animate-in fade-in duration-200 outline-none"
            onClick={onClose}
        >
            <button
                aria-label="Close picture"
                onClick={onClose}
                className="absolute top-4 right-4 text-white/50 hover:text-white p-2"
                title="Close"
            >
                <X className="w-8 h-8" />
            </button>
            <img
                src={imageUrl}
                alt="Full size"
                className="max-w-full max-h-full object-contain rounded-sm shadow-2xl"
                onClick={(e) => e.stopPropagation()}
            />
        </div>
    );
};

// ============================================
// Read-Only Entry Card Component
// ============================================
const LegacyEntryCard: React.FC<{
    entry: LegacyEntry;
    defaultExpanded?: boolean;
    onFetchMedia: (entryId: string, mediaType: 'audio' | 'image') => Promise<string>;
}> = ({ entry, defaultExpanded = false, onFetchMedia }) => {
    const [isExpanded, setIsExpanded] = useState(defaultExpanded);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(entry.duration || 0);
    const [lightboxOpen, setLightboxOpen] = useState(false);
    const [audioUrl, setAudioUrl] = useState<string | null>(entry.audioUrl || null);
    const [imageUrl, setImageUrl] = useState<string | null>(entry.imageUrl || null);
    const [loadingAudio, setLoadingAudio] = useState(false);
    const [loadingImage, setLoadingImage] = useState(false);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const revokeAudioUrlRef = useRef<() => void>(() => {});

    // Stop playback and free the audio's object URL (if any) when the card unmounts.
    useEffect(
        () => () => {
            audioRef.current?.pause();
            revokeAudioUrlRef.current();
        },
        []
    );

    const showAudioPlayer = entry.hasAudio || !!audioUrl;
    const showImage = entry.hasImage || !!imageUrl;

    const dateDisplay = new Date(entry.createdAt).toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });

    const formatTime = (seconds: number): string => {
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    const toggleAudio = async () => {
        // If we have a loaded audio element, toggle play/pause
        if (isPlaying && audioRef.current) {
            audioRef.current.pause();
            setIsPlaying(false);
            return;
        }

        if (audioRef.current) {
            audioRef.current.play();
            setIsPlaying(true);
            return;
        }

        // Need to fetch the audio URL first
        let url = audioUrl;
        if (!url) {
            setLoadingAudio(true);
            try {
                url = await onFetchMedia(entry.id, 'audio');
                setAudioUrl(url);
            } catch (e) {
                console.error('[Legacy] Failed to load audio:', e);
                setLoadingAudio(false);
                return;
            }
            setLoadingAudio(false);
        }

        // Create new audio element. A data: URL (which the CSP's media-src doesn't
        // allow) is played from a blob: URL instead; an https URL is used as is.
        const playable = toObjectUrlIfData(url);
        revokeAudioUrlRef.current = playable.revoke;
        const audio = new Audio(playable.url);
        audioRef.current = audio;

        audio.addEventListener('loadedmetadata', () => {
            if (audio.duration !== Infinity && !isNaN(audio.duration)) {
                setDuration(audio.duration);
            }
        });
        audio.addEventListener('timeupdate', () => setCurrentTime(audio.currentTime));
        audio.addEventListener('ended', () => {
            setIsPlaying(false);
            setCurrentTime(0);
        });

        try {
            await audio.play();
            setIsPlaying(true);
        } catch (e) {
            console.error('[Legacy] Audio playback failed:', e);
        }
    };

    // Lazy-load image when card is expanded
    const loadImage = useCallback(async () => {
        if (imageUrl || loadingImage || !entry.hasImage) return;
        setLoadingImage(true);
        try {
            const url = await onFetchMedia(entry.id, 'image');
            setImageUrl(url);
        } catch (e) {
            console.error('[Legacy] Failed to load image:', e);
        }
        setLoadingImage(false);
    }, [imageUrl, loadingImage, entry.hasImage, entry.id, onFetchMedia]);

    const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
        const time = parseFloat(e.target.value);
        setCurrentTime(time);
        if (audioRef.current) {
            audioRef.current.currentTime = time;
        }
    };

    // Collapsed view
    if (!isExpanded) {
        return (
            <div
                className="bg-white p-5 rounded-2xl border border-paper-200 shadow-sm hover:shadow-md transition-all duration-300 group hover:border-paper-300 cursor-pointer"
                onClick={() => {
                    setIsExpanded(true);
                    loadImage();
                }}
            >
                {/* Header */}
                <div className="flex justify-between items-start mb-3">
                    <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-brand-600 uppercase tracking-widest">
                            {dateDisplay}
                        </span>
                        {entry.mood && (
                            <span className="px-2 py-0.5 bg-paper-100 text-brand-600 rounded-full text-[10px] font-bold uppercase border border-paper-200">
                                {entry.mood}
                            </span>
                        )}
                    </div>
                    <ChevronDown className="w-5 h-5 text-brand-300 group-hover:text-brand-500 transition-colors shrink-0" />
                </div>

                {/* Title */}
                <h3 className="text-lg font-serif font-bold text-brand-900 mb-2">
                    {entry.title || 'Untitled Memory'}
                </h3>

                {/* Audio Player (if available) */}
                {showAudioPlayer && (
                    <div
                        className="flex items-center gap-3 p-3 bg-paper-50 rounded-xl border border-paper-200 mb-3"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <button
                            aria-label={
                                loadingAudio
                                    ? 'Loading recording'
                                    : isPlaying
                                      ? 'Pause recording'
                                      : 'Play recording'
                            }
                            onClick={toggleAudio}
                            disabled={loadingAudio}
                            className="shrink-0 w-10 h-10 bg-brand-600 text-white rounded-full flex items-center justify-center hover:bg-brand-700 transition-all shadow-md active:scale-95 disabled:opacity-50"
                            title={loadingAudio ? 'Loading...' : isPlaying ? 'Pause' : 'Play'}
                        >
                            {loadingAudio ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                            ) : isPlaying ? (
                                <Pause className="w-4 h-4 fill-current" />
                            ) : (
                                <Play className="w-4 h-4 fill-current ml-0.5" />
                            )}
                        </button>
                        <div className="flex-1 flex flex-col justify-center gap-1">
                            <input
                                type="range"
                                min="0"
                                max={duration || 100}
                                value={currentTime}
                                onChange={handleSeek}
                                className="w-full h-1.5 bg-brand-200 rounded-lg appearance-none cursor-pointer accent-brand-600 focus:outline-none"
                                title="Audio playback position"
                            />
                            <div className="flex justify-between text-[9px] font-bold text-brand-600 uppercase tracking-widest px-0.5">
                                <span>{formatTime(currentTime)}</span>
                                <span>{formatTime(duration)}</span>
                            </div>
                        </div>
                    </div>
                )}

                {/* Summary */}
                {(entry.summary || entry.transcription) && (
                    <p className="text-sm text-brand-600 line-clamp-3 leading-relaxed">
                        {entry.summary || entry.transcription}
                    </p>
                )}
            </div>
        );
    }

    // Expanded view
    return (
        <>
            <div className="bg-white rounded-2xl shadow-lg border-2 border-paper-300 overflow-hidden animate-in fade-in duration-200">
                {/* Header */}
                <div className="px-6 py-4 bg-paper-100 border-b border-paper-200 flex justify-between items-center">
                    <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-brand-400" />
                        <span className="text-xs font-bold text-brand-600 uppercase tracking-widest">
                            {dateDisplay}
                        </span>
                    </div>
                    <button
                        aria-label="Collapse entry"
                        onClick={() => setIsExpanded(false)}
                        className="p-1.5 text-brand-600 hover:text-brand-800 rounded-full hover:bg-paper-200 transition-colors"
                        title="Collapse"
                    >
                        <ChevronUp className="w-5 h-5" />
                    </button>
                </div>

                <div className="p-6 md:p-8 flex flex-col gap-6">
                    {/* Title */}
                    <h3 className="text-2xl md:text-3xl font-serif font-bold text-brand-900 leading-tight">
                        {entry.title || 'Untitled Memory'}
                    </h3>

                    {/* Mood and Tags */}
                    <div className="flex items-center gap-2 flex-wrap">
                        {entry.mood && (
                            <span className="px-2 py-0.5 bg-brand-100 text-brand-700 text-xs font-bold rounded">
                                {entry.mood}
                            </span>
                        )}
                        {entry.tags.slice(0, 5).map((tag) => (
                            <span key={tag} className="text-xs text-brand-600">
                                #{tag}
                            </span>
                        ))}
                    </div>

                    {/* Audio Player */}
                    {showAudioPlayer && (
                        <div className="p-3 bg-paper-50 rounded-xl border border-paper-200 flex items-center gap-4 shadow-sm">
                            <button
                                aria-label={
                                    loadingAudio
                                        ? 'Loading recording'
                                        : isPlaying
                                          ? 'Pause recording'
                                          : 'Play recording'
                                }
                                onClick={toggleAudio}
                                disabled={loadingAudio}
                                className="shrink-0 w-12 h-12 bg-brand-600 text-white rounded-full flex items-center justify-center hover:bg-brand-700 transition-all shadow-md active:scale-95 disabled:opacity-50"
                                title={loadingAudio ? 'Loading...' : isPlaying ? 'Pause' : 'Play'}
                            >
                                {loadingAudio ? (
                                    <Loader2 className="w-5 h-5 animate-spin" />
                                ) : isPlaying ? (
                                    <Pause className="w-5 h-5 fill-current" />
                                ) : (
                                    <Play className="w-5 h-5 fill-current ml-0.5" />
                                )}
                            </button>
                            <div className="flex-1 flex flex-col justify-center gap-1">
                                <input
                                    type="range"
                                    min="0"
                                    max={duration || 100}
                                    value={currentTime}
                                    onChange={handleSeek}
                                    className="w-full h-2 bg-brand-200 rounded-lg appearance-none cursor-pointer accent-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-400"
                                    title="Audio playback position"
                                />
                                <div className="flex justify-between text-[10px] font-bold text-brand-600 uppercase tracking-widest px-1">
                                    <span>{formatTime(currentTime)}</span>
                                    <span>{formatTime(duration)}</span>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Image */}
                    {showImage && (
                        <div className="w-full max-w-md mx-auto">
                            {loadingImage ? (
                                <div className="w-full h-48 rounded-xl border border-paper-200 bg-paper-50 flex items-center justify-center">
                                    <Loader2 className="w-6 h-6 text-brand-400 animate-spin" />
                                </div>
                            ) : imageUrl ? (
                                <img
                                    src={imageUrl}
                                    alt={entry.title || 'Memory image'}
                                    className="w-full h-auto rounded-xl border border-paper-200 shadow-sm cursor-pointer hover:opacity-90 transition-opacity"
                                    onClick={() => setLightboxOpen(true)}
                                />
                            ) : null}
                        </div>
                    )}

                    {/* Summary */}
                    {entry.summary && (
                        <div className="pl-4 border-l-2 border-brand-200">
                            <p className="text-sm md:text-base text-brand-700 italic leading-relaxed">
                                {entry.summary}
                            </p>
                        </div>
                    )}

                    {/* Insights */}
                    {entry.insights && entry.insights.length > 0 && (
                        <div className="grid grid-cols-1 gap-3">
                            {entry.insights.map((insight, idx) => (
                                <div
                                    key={idx}
                                    className="p-4 rounded-xl border bg-paper-50 border-paper-200"
                                >
                                    <div className="flex items-center gap-1.5 mb-2">
                                        <span className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-brand-600">
                                            {getInsightIcon(insight.type)} {insight.type}
                                        </span>
                                    </div>
                                    <h4 className="font-serif font-bold text-sm text-brand-900 mb-1">
                                        {insight.title}
                                    </h4>
                                    <p className="text-xs text-brand-600 leading-relaxed">
                                        {insight.content}
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Full Transcription */}
                    <div className="border-t border-paper-200 pt-6">
                        <h4 className="text-[10px] font-bold text-brand-600 uppercase tracking-widest mb-4">
                            Full Entry
                        </h4>
                        <div className="text-brand-800 font-serif text-base leading-loose whitespace-pre-wrap">
                            {entry.transcription}
                        </div>
                    </div>
                </div>
            </div>

            {/* Lightbox */}
            {lightboxOpen && imageUrl && (
                <LegacyLightbox imageUrl={imageUrl} onClose={() => setLightboxOpen(false)} />
            )}
        </>
    );
};

// ============================================
// Main Journal View Component
// ============================================
const LegacyJournalView: React.FC<LegacyJournalViewProps> = ({
    entries,
    authorName,
    accessKey,
    uid,
    onBack,
}) => {
    // The filter is state; the visible list is derived from the live entries on every
    // render, so entries that change while a filter is active show straight away.
    const [filter, setFilter] = useState<EntryFilter>(EMPTY_ENTRY_FILTER);

    const activeEntries = useMemo(
        () =>
            applyFilters(entries as unknown as JournalEntry[], filter) as unknown as LegacyEntry[],
        [entries, filter]
    );

    // Group entries by month for Chronicle view
    const groupedEntries = useMemo(() => {
        const sorted = [...activeEntries].sort((a, b) => b.createdAt - a.createdAt);

        const groups: { [key: string]: LegacyEntry[] } = {};
        sorted.forEach((entry) => {
            const date = new Date(entry.createdAt);
            const key = date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
            if (!groups[key]) groups[key] = [];
            groups[key].push(entry);
        });
        return groups;
    }, [activeEntries]);

    const firstName = authorName.split(' ')[0] || authorName;

    // Media fetch handler passed to each card
    const handleFetchMedia = useCallback(
        async (entryId: string, mediaType: 'audio' | 'image') => {
            const { fetchLegacyMedia } = await import('../../services/legacyService');
            return fetchLegacyMedia(accessKey, uid, entryId, mediaType);
        },
        [accessKey, uid]
    );

    return (
        <div className="min-h-screen bg-brand-50">
            {/* Header */}
            <header className="sticky top-0 bg-white/80 backdrop-blur-md border-b border-paper-200 z-20">
                <div className="max-w-5xl mx-auto px-4 py-4">
                    <div className="flex items-center justify-between gap-4 relative">
                        {/* Left: Title */}
                        <div className="flex items-center gap-3">
                            <div className="p-2.5 bg-brand-600 rounded-xl shadow-md">
                                <Book className="w-5 h-5 text-white" />
                            </div>
                            <div>
                                <h2 className="font-serif font-bold text-brand-900 text-xl">
                                    {firstName}'s Journal
                                </h2>
                                <p className="text-brand-600 text-[10px] font-bold uppercase tracking-widest">
                                    {entries.length} Memories
                                </p>
                            </div>
                        </div>

                        {/* Right: Back Button */}
                        <button
                            onClick={onBack}
                            className="flex items-center gap-2 text-brand-600 hover:text-brand-700 transition-colors"
                        >
                            <span className="text-sm font-bold">Back</span>
                            <ArrowLeft className="w-5 h-5 rotate-180" />
                        </button>
                    </div>
                </div>
            </header>

            {/* Main Content */}
            <main className="max-w-5xl mx-auto px-4 py-8">
                {/* Filter Bar */}
                {entries.length >= 5 && (
                    <LegacyFilterBar entries={entries} filter={filter} onFilterChange={setFilter} />
                )}

                {/* Chronicle: the only view (the Gallery tab was removed) */}
                <div className="space-y-12">
                    {Object.entries(groupedEntries).map(([period, groupEntries]) => (
                        <div
                            key={period}
                            className="relative pl-8 md:pl-12 border-l-2 border-brand-100 ml-4 md:ml-0"
                        >
                            {/* Timeline Dot & Header */}
                            <div className="absolute -left-[9px] top-0 w-4 h-4 rounded-full bg-brand-200 border-4 border-brand-50" />
                            <h3 className="text-xl font-serif font-bold text-brand-800 mb-6 pl-2">
                                {period}
                            </h3>

                            <div className="space-y-6">
                                {groupEntries.map((entry) => (
                                    <LegacyEntryCard
                                        key={entry.id}
                                        entry={entry}
                                        onFetchMedia={handleFetchMedia}
                                    />
                                ))}
                            </div>
                        </div>
                    ))}

                    {Object.keys(groupedEntries).length === 0 && (
                        <div className="text-center py-20 opacity-50">
                            <Filter className="w-12 h-12 mx-auto mb-4 text-brand-300" />
                            <p className="font-serif text-brand-600">
                                No memories found for this search.
                            </p>
                        </div>
                    )}
                </div>
            </main>
        </div>
    );
};

export default LegacyJournalView;

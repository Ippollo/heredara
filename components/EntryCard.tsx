import React, { useState, useEffect, useRef } from 'react';
import { checkUploadSize, uploadErrorMessage } from '../services/utils/uploadLimits';
import { JournalEntry, MemoryScapeMedium } from '../types';
import {
    Calendar,
    Play,
    Pause,
    Trash2,
    Share2,
    ChevronUp,
    MoreVertical,
    Check,
    Lightbulb,
    Clock,
    Compass,
    Eye,
    HelpCircle,
    X,
    Sparkles,
} from 'lucide-react';
import { getEntryAudio, getEntryImage, deleteEntryImage, deleteEntry } from '../services/dbService';
import { generateMemoryScape } from '../services/geminiService';
import {
    AI_WAITLIST_BASE_MESSAGE,
    getUsageLimitMessage,
    isNoResponseError,
} from '../services/usageLimitMessage';
import { useAiAccess } from '../hooks/useAiAccess';
import { useRetryInFlight } from '../hooks/useRetryInFlight';
import { formatTime } from '../services/utils';
import { getCachedImageUrl, updateCachedImage, removeCachedImage } from '../hooks/useImageCache';
import { loadLastMedium } from './MemoryScapeControls';
import EditableText from './EditableText';
import { useStatus } from './StatusIndicator';
import { logError } from '../services/loggingService';
import EntryCardCollapsed from './entry-card/EntryCardCollapsed';
import EntryStatusBanner from './entry-card/EntryStatusBanner';
import EntryImagePanel from './entry-card/EntryImagePanel';
import EntryTranscription from './entry-card/EntryTranscription';
import ImageLightbox from './entry-card/ImageLightbox';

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

export interface EntryCardProps {
    entry: JournalEntry;
    onEntryDeleted: (id: string) => void;
    /**
     * Saves the entry and shows it in the list (once). A rejection means it could not be
     * saved. `alreadySaved` is for an entry that was just written (a retry, which saves
     * with backoff): the list is updated and nothing is written again.
     */
    onEntryUpdated: (
        entry: JournalEntry,
        options?: { alreadySaved?: boolean }
    ) => void | Promise<void>;
    defaultExpanded: boolean;
    autoScroll?: boolean;
}

const EntryCard: React.FC<EntryCardProps> = React.memo(
    ({ entry, onEntryDeleted, onEntryUpdated, defaultExpanded, autoScroll }) => {
        const { pushMessage } = useStatus();
        const [isCardExpanded, setIsCardExpanded] = useState(defaultExpanded);
        const [imageUrl, setImageUrl] = useState<string | null>(null);
        const [isImageLoading, setIsImageLoading] = useState(true);
        const [isPlaying, setIsPlaying] = useState(false);
        // Until the user opens or closes it, the text shows only on a failed entry, which has
        // no summary to read instead.
        const [transcriptionChoice, setTranscriptionChoice] = useState<boolean | null>(null);
        const isTranscriptionOpen =
            transcriptionChoice ?? (entry.processingStatus === 'failed' && !!entry.transcription);
        const { allowed: aiAllowed } = useAiAccess();
        const [isMenuOpen, setIsMenuOpen] = useState(false);
        const [isGeneratingArt, setIsGeneratingArt] = useState(false);
        const [lightboxOpen, setLightboxOpen] = useState(false);
        const [audioDuration, setAudioDuration] = useState(entry.duration || 0);
        const [currentTime, setCurrentTime] = useState(0);
        const [ownBusyLabel, setBusyLabel] = useState<string | null>(null);
        // A retry can also be started outside this card ("Process them all" on Home).
        const retryInFlight = useRetryInFlight(entry.id);
        const busyLabel = ownBusyLabel ?? (retryInFlight ? 'Processing...' : null);
        const [confirmEntryDelete, setConfirmEntryDelete] = useState(false);
        const [confirmImageDelete, setConfirmImageDelete] = useState(false);
        const [medium, setMedium] = useState<MemoryScapeMedium>(loadLastMedium);
        const audioRef = useRef<HTMLAudioElement | null>(null);
        const audioUrlRef = useRef<string | null>(null);
        const [previousImageBlob, setPreviousImageBlob] = useState<Blob | null>(null);

        useEffect(() => {
            if (autoScroll) {
                setTimeout(() => {
                    document
                        .getElementById(`entry-${entry.id}`)
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 100);
            }
            loadImage();
            // Mount-only: loadImage is recreated every render, so listing it (or entry.id/autoScroll) would re-run the scroll and image load each render.
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, []);

        useEffect(() => {
            loadImage();
            // Re-load only when the image blobs change; loadImage is recreated every render.
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [entry.snapshotBlob, entry.generatedImageBlob]);
        useEffect(() => {
            if (defaultExpanded) setIsCardExpanded(true);
        }, [defaultExpanded]);
        useEffect(() => {
            // Preload audio duration - skip if already persisted on entry
            let cancelled = false;
            let preloadUrl: string | null = null;
            const releasePreload = () => {
                if (preloadUrl) {
                    URL.revokeObjectURL(preloadUrl);
                    preloadUrl = null;
                }
            };
            const loadAudioDuration = async () => {
                // If duration is already stored, use it directly (no fetch needed)
                if (entry.duration && entry.duration > 0) {
                    setAudioDuration(entry.duration);
                    return;
                }
                try {
                    let blob = entry.audioBlob;
                    if (!blob) blob = await getEntryAudio(entry.id);
                    if (blob && !cancelled) {
                        preloadUrl = URL.createObjectURL(blob);
                        const audio = new Audio(preloadUrl);
                        audio.addEventListener('loadedmetadata', () => {
                            if (
                                !cancelled &&
                                audio.duration !== Infinity &&
                                !isNaN(audio.duration)
                            ) {
                                setAudioDuration(audio.duration);
                            }
                            releasePreload();
                        });
                        audio.addEventListener('error', releasePreload);
                    }
                } catch (e) {
                    if (!cancelled) console.error('Failed to preload audio duration:', e);
                }
            };
            loadAudioDuration();
            // Note: Image URL lifecycle is now managed by useImageCache - no manual revocation needed
            return () => {
                cancelled = true;
                releasePreload();
            };
            // Mount-only audio-duration preload; re-running on entry changes would refetch the audio.
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, []);

        // Release the playback audio and its object URL on unmount or when the entry's audio changes.
        useEffect(() => {
            return () => {
                if (audioRef.current) {
                    audioRef.current.pause();
                    audioRef.current = null;
                }
                if (audioUrlRef.current) {
                    URL.revokeObjectURL(audioUrlRef.current);
                    audioUrlRef.current = null;
                }
                setIsPlaying(false);
                setCurrentTime(0);
            };
        }, [entry.id, entry.audioBlob]);

        const loadImage = async (forceRefetch = false) => {
            setIsImageLoading(true);
            try {
                // If forceRefetch, skip cache entirely (used after image load errors)
                if (!forceRefetch) {
                    // First check cache
                    const cachedSnapshot = getCachedImageUrl(entry.id, 'snapshot');
                    const cachedArt = getCachedImageUrl(entry.id, 'art');
                    if (cachedSnapshot) {
                        setImageUrl(cachedSnapshot);
                        setIsImageLoading(false);
                        return;
                    }
                    if (cachedArt) {
                        setImageUrl(cachedArt);
                        setIsImageLoading(false);
                        return;
                    }
                } else {
                    // Clear any stale cache entries before refetching
                    removeCachedImage(entry.id, 'snapshot');
                    removeCachedImage(entry.id, 'art');
                }

                // Try entry blobs first
                let blob = entry.snapshotBlob || entry.generatedImageBlob;
                let imageType: 'snapshot' | 'art' = entry.snapshotBlob ? 'snapshot' : 'art';

                // Fetch from storage if no blob
                if (!blob) {
                    blob = await getEntryImage(entry.id, 'snapshot');
                    imageType = 'snapshot';
                }
                if (!blob) {
                    blob = await getEntryImage(entry.id, 'art');
                    imageType = 'art';
                }

                if (blob) {
                    const url = updateCachedImage(entry.id, imageType, blob);
                    setImageUrl(url);
                } else {
                    setImageUrl(null);
                }
            } catch (e) {
                console.warn('Failed to load image:', e);
                setImageUrl(null);
            } finally {
                setIsImageLoading(false);
            }
        };

        // Handle image load errors (stale blob URLs) - triggers refetch from storage
        const [hasImageError, setHasImageError] = useState(false);
        const handleImageError = () => {
            if (hasImageError) return; // Prevent infinite retry loop
            setHasImageError(true);
            console.warn(`Image load failed for entry ${entry.id}, refetching from storage...`);
            setImageUrl(null); // Clear the broken URL
            loadImage(true); // Force refetch from storage
        };
        // Saves an edited entry through the list's update (one write; it shows the change
        // at once and puts the old entry back if the save fails). Returns false after
        // showing an error, so the caller can put back whatever it changed on screen.
        const persist = async (updated: JournalEntry, failureMessage: string): Promise<boolean> => {
            try {
                await onEntryUpdated(updated);
                return true;
            } catch (e) {
                // Never log the entry itself.
                logError(e instanceof Error ? e : new Error('Saving an entry change failed'), {
                    where: 'EntryCard.persist',
                });
                pushMessage('error', uploadErrorMessage(e) ?? failureMessage);
                return false;
            }
        };
        const updateField = async (field: keyof JournalEntry, value: any) => {
            let finalValue = value;
            if (field === 'createdAt' && typeof value === 'string') {
                finalValue = new Date(value).getTime();
            }
            const updated = { ...entry, [field]: finalValue };
            await persist(
                updated,
                "Couldn't save your change. Check your connection and try again."
            );
        };
        const handleShare = async () => {
            const textToShare = `${entry.title}\n\n${entry.summary || ''}\n\n${entry.transcription}`;
            if (navigator.share) {
                try {
                    await navigator.share({ title: entry.title, text: textToShare });
                } catch {
                    // User cancelled or share failed
                }
            } else {
                try {
                    await navigator.clipboard.writeText(textToShare);
                    pushMessage('success', 'Copied to clipboard.');
                } catch {
                    // Clipboard write failed
                }
            }
        };
        const handleDelete = async (e: React.MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (!confirmEntryDelete) {
                setConfirmEntryDelete(true);
                setTimeout(() => setConfirmEntryDelete(false), 3000);
                return;
            }
            setIsMenuOpen(false);
            setBusyLabel('Deleting...');
            try {
                await deleteEntry(entry.id);
                onEntryDeleted(entry.id);
            } catch {
                setBusyLabel(null);
                pushMessage('error', 'Could not delete entry.');
            }
        };
        const toggleAudio = async (e?: React.MouseEvent) => {
            e?.stopPropagation();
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
            try {
                let blob = entry.audioBlob;
                if (!blob) blob = await getEntryAudio(entry.id);
                if (!blob) {
                    pushMessage('error', 'No audio recording found.');
                    return;
                }
                const url = URL.createObjectURL(blob);
                audioUrlRef.current = url;
                const audio = new Audio(url);
                audioRef.current = audio;
                audio.addEventListener('loadedmetadata', () => {
                    if (audio.duration !== Infinity && !isNaN(audio.duration))
                        setAudioDuration(audio.duration);
                });
                audio.addEventListener('timeupdate', () => setCurrentTime(audio.currentTime));
                audio.addEventListener('ended', () => {
                    setIsPlaying(false);
                    setCurrentTime(0);
                });
                await audio.play();
                setIsPlaying(true);
            } catch {
                pushMessage('error', 'Could not play audio.');
            }
        };
        const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
            const time = parseFloat(e.target.value);
            setCurrentTime(time);
            if (audioRef.current) {
                audioRef.current.currentTime = time;
            }
        };
        const handleGenerateArt = async () => {
            setIsGeneratingArt(true);
            try {
                // Save current state for undo
                let currentBlob = entry.snapshotBlob || entry.generatedImageBlob;
                if (!currentBlob) currentBlob = await getEntryImage(entry.id, 'snapshot');
                if (!currentBlob) currentBlob = await getEntryImage(entry.id, 'art');
                if (currentBlob) setPreviousImageBlob(currentBlob);

                const blob = await generateMemoryScape(entry, medium);

                // Fix: Explicitly clear snapshotBlob to switch to "MemoryScape Mode"
                const updated = {
                    ...entry,
                    generatedImageBlob: blob,
                    snapshotBlob: undefined as Blob | undefined,
                };

                // Clean up cache for the snapshot we are effectively removing
                if (entry.snapshotBlob) removeCachedImage(entry.id, 'snapshot');

                // Update the 'art' cache so the UI reflects it immediately (even if useEffect runs)
                const newUrl = updateCachedImage(entry.id, 'art', blob);

                if (
                    await persist(
                        updated,
                        "Couldn't save the new image. Check your connection and try again."
                    )
                ) {
                    setImageUrl(newUrl);
                } else {
                    // Put back the image that was showing before.
                    removeCachedImage(entry.id, 'art');
                    loadImage(true);
                }
            } catch (e) {
                const code = (e as { code?: string } | null)?.code;
                pushMessage(
                    'error',
                    getUsageLimitMessage(e) ??
                        (code === 'functions/failed-precondition' && e instanceof Error
                            ? e.message
                            : isNoResponseError(e)
                              ? "The connection dropped before your image arrived. Keep Heredara open while it's being made, then try again."
                              : "Couldn't create the image. Please try again.")
                );
            } finally {
                setIsGeneratingArt(false);
            }
        };
        const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            const sizeError = file ? checkUploadSize(file, 'image') : null;
            if (sizeError) pushMessage('error', sizeError);
            if (file && !sizeError) {
                const updated = {
                    ...entry,
                    snapshotBlob: file,
                    generatedImageBlob: undefined as Blob | undefined,
                };
                if (
                    await persist(
                        updated,
                        "Couldn't save the photo. Check your connection and try again."
                    )
                ) {
                    removeCachedImage(entry.id, 'art');
                    setImageUrl(updateCachedImage(entry.id, 'snapshot', file));
                }
            }
            if (e.target) {
                e.target.value = '';
            }
        };
        const handleDeleteImage = async (e: React.MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (!confirmImageDelete) {
                setConfirmImageDelete(true);
                setTimeout(() => setConfirmImageDelete(false), 3000);
                return;
            }

            // Fix: Explicitly remove from cache BEFORE updating state
            // This prevents the "ghosting" bug where the old URL is still valid/cached
            removeCachedImage(entry.id, 'art');
            removeCachedImage(entry.id, 'snapshot');

            setImageUrl(null);
            setConfirmImageDelete(false);
            setPreviousImageBlob(null);

            try {
                await deleteEntryImage(entry.id, 'art');
                await deleteEntryImage(entry.id, 'snapshot');
                const updated = {
                    ...entry,
                    generatedImageBlob: undefined as Blob | undefined,
                    snapshotBlob: undefined as Blob | undefined,
                };
                if (
                    !(await persist(
                        updated,
                        "Couldn't remove the image. Check your connection and try again."
                    ))
                ) {
                    loadImage(true);
                }
            } catch (e) {
                logError(e instanceof Error ? e : new Error('Removing an image failed'), {
                    where: 'EntryCard.handleDeleteImage',
                });
                pushMessage('error', "Couldn't remove the image. Try again.");
                // The image was hidden at once; show whatever is still stored.
                loadImage(true);
                // Its cached URL was revoked above, so the Gallery must load this entry's
                // image again. The entry itself is unchanged: nothing is saved.
                void onEntryUpdated(entry, { alreadySaved: true });
            }
        };
        const handleUndoImage = async () => {
            if (!previousImageBlob) return;
            const updated = {
                ...entry,
                generatedImageBlob: previousImageBlob,
                snapshotBlob: undefined as Blob | undefined,
            };
            if (
                !(await persist(
                    updated,
                    "Couldn't restore the previous image. Check your connection and try again."
                ))
            ) {
                return;
            }
            removeCachedImage(entry.id, 'snapshot');
            setImageUrl(updateCachedImage(entry.id, 'art', previousImageBlob));
            setPreviousImageBlob(null);
        };
        const handleInsightUpdate = async (index: number, newTitle: string, newContent: string) => {
            const newInsights = [...entry.insights];
            newInsights[index] = {
                ...newInsights[index],
                title: newTitle,
                content: newContent,
            };
            await updateField('insights', newInsights);
        };
        const handleInsightDelete = async (index: number) => {
            const newInsights = entry.insights.filter((_, i) => i !== index);
            await updateField('insights', newInsights);
        };

        // Re-analysis and retry run on local state only. The stored entry is not touched
        // until a new result is ready, so a failure leaves it exactly as it was.
        const handleReanalyze = async () => {
            setIsMenuOpen(false);
            if (busyLabel) return;
            setBusyLabel('Re-analyzing...');
            try {
                // A recording is transcribed again on the server from its stored audio,
                // then analyzed; a text entry is analyzed from its text. Throws on failure.
                const { reanalyzeEntry } = await import('../services/entryProcessor');
                const updated = await reanalyzeEntry(entry);

                // The list's update saves the entry (and puts the old one back on failure).
                await onEntryUpdated(updated);
            } catch (e) {
                console.error('Re-analysis failed', e);
                pushMessage(
                    'error',
                    getUsageLimitMessage(e) ?? 'Re-analysis failed. Your entry was not changed.'
                );
            } finally {
                setBusyLabel(null);
            }
        };

        // Try again for a failed entry: saves a kept result, or re-runs analysis from
        // the saved transcript, audio or text. On another failure the failed state stays
        // (with a new transcript, when one was made).
        const handleRetry = async () => {
            if (busyLabel) return;
            setBusyLabel('Trying again...');
            try {
                const { retryFailedEntry } = await import('../services/entryProcessor');
                // retryFailedEntry saves as it goes (with backoff), so the list only takes
                // each version over: first a new transcript, if one was made, then the result.
                const updated = await retryFailedEntry(entry, {
                    onTranscript: (withTranscript) =>
                        onEntryUpdated(withTranscript, { alreadySaved: true }),
                });
                await onEntryUpdated(updated, { alreadySaved: true });
            } catch (e) {
                console.error('Retry failed', e);
                pushMessage(
                    'error',
                    getUsageLimitMessage(e) ??
                        'Still could not finish this entry. It is saved; try again later.'
                );
            } finally {
                setBusyLabel(null);
            }
        };

        // Format as local datetime string for datetime-local input (which expects local time)
        const formatLocalDateTime = (timestamp: number): string => {
            const date = new Date(timestamp);
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const day = String(date.getDate()).padStart(2, '0');
            const hours = String(date.getHours()).padStart(2, '0');
            const minutes = String(date.getMinutes()).padStart(2, '0');
            return `${year}-${month}-${day}T${hours}:${minutes}`;
        };
        const dateInputValue = formatLocalDateTime(entry.createdAt);
        const dateDisplay = new Date(entry.createdAt).toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });

        const handleExpandCard = () => {
            setIsCardExpanded(true);
            setTimeout(() => {
                document
                    .getElementById(`entry-${entry.id}`)
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 100);
        };

        const statusBanner = (
            <EntryStatusBanner
                busyLabel={busyLabel}
                failed={entry.processingStatus === 'failed'}
                message={entry.processingError}
                waitlisted={!!entry.processingError?.startsWith(AI_WAITLIST_BASE_MESSAGE)}
                aiAllowed={aiAllowed}
                onRetry={handleRetry}
            />
        );

        if (!isCardExpanded) {
            return (
                <EntryCardCollapsed
                    entry={entry}
                    dateDisplay={dateDisplay}
                    imageUrl={imageUrl}
                    isImageLoading={isImageLoading}
                    isPlaying={isPlaying}
                    audioDuration={audioDuration}
                    currentTime={currentTime}
                    onExpand={handleExpandCard}
                    onToggleAudio={toggleAudio}
                    onSeek={handleSeek}
                    statusBanner={statusBanner}
                />
            );
        }

        return (
            <>
                <div
                    id={`entry-${entry.id}`}
                    className="bg-white rounded-2xl shadow-lg border-2 border-paper-300 overflow-hidden group/card relative animate-in fade-in duration-200"
                >
                    <div className="px-6 py-4 bg-paper-100 border-b border-paper-200 flex justify-between items-center sticky top-0 z-40">
                        <div className="flex items-center gap-2">
                            <Calendar className="w-4 h-4 text-brand-400" />
                            <EditableText
                                value={dateInputValue}
                                inputType="datetime-local"
                                onSave={(val) => updateField('createdAt', val)}
                                className="text-xs font-bold text-brand-600 uppercase tracking-widest bg-transparent"
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                                aria-label="Collapse entry"
                                onClick={() => setIsCardExpanded(false)}
                                className="p-1.5 text-brand-600 hover:text-brand-800 rounded-full hover:bg-paper-200 transition-colors"
                                title="Collapse"
                            >
                                <ChevronUp className="w-5 h-5" />
                            </button>
                            <div className="relative">
                                <button
                                    aria-label="More options"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setIsMenuOpen(!isMenuOpen);
                                    }}
                                    className="p-1.5 text-brand-600 hover:text-brand-800 rounded-full transition-colors"
                                    title="More Options"
                                >
                                    <MoreVertical className="w-4 h-4" />
                                </button>
                                {isMenuOpen && (
                                    <div className="absolute right-0 top-full mt-1 w-44 bg-white rounded-xl shadow-xl border border-paper-200 z-50 overflow-hidden animate-in fade-in zoom-in-95">
                                        <button
                                            type="button"
                                            disabled={!!busyLabel}
                                            onClick={() => {
                                                handleReanalyze();
                                            }}
                                            className="w-full text-left px-4 py-3 text-xs font-bold text-brand-600 hover:bg-paper-50 flex items-center gap-2"
                                        >
                                            <Sparkles className="w-3 h-3" /> Re-analyze
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                handleShare();
                                                setIsMenuOpen(false);
                                            }}
                                            className="w-full text-left px-4 py-3 text-xs font-bold text-brand-600 hover:bg-paper-50 flex items-center gap-2"
                                        >
                                            <Share2 className="w-3 h-3" /> Share
                                        </button>
                                        <button
                                            type="button"
                                            disabled={!!busyLabel}
                                            onClick={handleDelete}
                                            className={`w-full text-left px-4 py-3 text-xs font-bold flex items-center gap-2 border-t border-paper-100 transition-colors ${confirmEntryDelete ? 'bg-red-500 text-white hover:bg-red-600' : 'text-red-500 hover:bg-red-50'}`}
                                        >
                                            {confirmEntryDelete ? (
                                                <>
                                                    <Check className="w-3 h-3" /> Confirm Delete?
                                                </>
                                            ) : (
                                                <>
                                                    <Trash2 className="w-3 h-3" /> Delete Entry
                                                </>
                                            )}
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                    <div className="p-6 md:p-8 flex flex-col gap-6">
                        {statusBanner}
                        <div className="flex items-start justify-between gap-4">
                            <EditableText
                                as="h3"
                                value={entry.title}
                                onSave={(val) => updateField('title', val)}
                                className="text-2xl md:text-3xl font-serif font-bold text-brand-900 leading-tight flex-1"
                                placeholder="Untitled Memory"
                            />
                        </div>
                        {(entry.inputType === 'audio' || !entry.inputType) && (
                            <div className="p-3 bg-paper-50 rounded-xl border border-paper-200 flex items-center gap-4 animate-in fade-in slide-in-from-top-2 shadow-sm">
                                <button
                                    aria-label={isPlaying ? 'Pause recording' : 'Play recording'}
                                    onClick={toggleAudio}
                                    className="shrink-0 w-12 h-12 bg-brand-600 text-white rounded-full flex items-center justify-center hover:bg-brand-700 transition-all shadow-md active:scale-95"
                                    title={isPlaying ? 'Pause' : 'Play'}
                                >
                                    {isPlaying ? (
                                        <Pause className="w-5 h-5 fill-current" />
                                    ) : (
                                        <Play className="w-5 h-5 fill-current ml-0.5" />
                                    )}
                                </button>
                                <div className="flex-1 flex flex-col justify-center gap-1">
                                    <input
                                        type="range"
                                        min="0"
                                        max={audioDuration || 100}
                                        value={currentTime}
                                        onChange={handleSeek}
                                        className="w-full h-2 bg-brand-200 rounded-lg appearance-none cursor-pointer accent-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-400"
                                        title="Audio playback position"
                                    />
                                    <div className="flex justify-between text-[10px] font-bold text-brand-600 uppercase tracking-widest px-1">
                                        <span>{formatTime(currentTime)}</span>
                                        <span>{formatTime(audioDuration)}</span>
                                    </div>
                                </div>
                            </div>
                        )}
                        <div className="flex flex-col md:flex-row gap-8">
                            <EntryImagePanel
                                entry={entry}
                                imageUrl={imageUrl}
                                isGeneratingArt={isGeneratingArt}
                                medium={medium}
                                confirmImageDelete={confirmImageDelete}
                                previousImageBlob={previousImageBlob}
                                onSetMedium={setMedium}
                                onGenerateArt={handleGenerateArt}
                                onUploadImage={handleUploadImage}
                                onDeleteImage={handleDeleteImage}
                                onUndoImage={handleUndoImage}
                                onImageError={handleImageError}
                                onLightboxOpen={() => setLightboxOpen(true)}
                            />
                            <div className="flex-1 min-w-0">
                                <div className="mb-6 pl-4 border-l-2 border-brand-200">
                                    <EditableText
                                        value={entry.summary || ''}
                                        onSave={(val) => updateField('summary', val)}
                                        multiline
                                        className="text-sm md:text-base text-brand-700 italic leading-relaxed bg-transparent"
                                        placeholder="Write a summary..."
                                    />
                                </div>

                                {entry.insights && entry.insights.length > 0 && (
                                    <div className="grid grid-cols-1 gap-3 mb-8">
                                        {entry.insights.map((insight, idx) => (
                                            <div
                                                key={idx}
                                                className="group/insight p-4 rounded-xl border bg-paper-50 border-paper-200 hover:border-paper-300 transition-colors relative"
                                            >
                                                <div className="flex justify-between items-center mb-2">
                                                    <span className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-brand-600">
                                                        {getInsightIcon(insight.type)}{' '}
                                                        {insight.type}
                                                    </span>
                                                    <button
                                                        aria-label="Delete insight"
                                                        onClick={() => handleInsightDelete(idx)}
                                                        className="opacity-0 group-hover/insight:opacity-100 text-gray-300 hover:text-red-500 transition-opacity"
                                                        title="Delete insight"
                                                    >
                                                        <X className="w-3 h-3" />
                                                    </button>
                                                </div>
                                                <EditableText
                                                    value={insight.title}
                                                    onSave={(val) =>
                                                        handleInsightUpdate(
                                                            idx,
                                                            val,
                                                            insight.content
                                                        )
                                                    }
                                                    className="font-serif font-bold text-sm text-brand-900 mb-1 block"
                                                />
                                                <EditableText
                                                    value={insight.content}
                                                    onSave={(val) =>
                                                        handleInsightUpdate(idx, insight.title, val)
                                                    }
                                                    multiline
                                                    className="text-xs text-brand-600 leading-relaxed block bg-transparent"
                                                />
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <EntryTranscription
                            entry={entry}
                            isTranscriptionOpen={isTranscriptionOpen}
                            onToggleTranscription={() =>
                                setTranscriptionChoice(!isTranscriptionOpen)
                            }
                            onUpdateField={updateField}
                        />
                    </div>
                </div>
                {lightboxOpen && imageUrl && (
                    <ImageLightbox
                        imageUrl={imageUrl}
                        onClose={() => setLightboxOpen(false)}
                        onImageError={handleImageError}
                    />
                )}
            </>
        );
    }
);

export default EntryCard;

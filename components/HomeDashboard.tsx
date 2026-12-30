import React, { useEffect, useMemo, useRef } from 'react';
import { ArrowRight, Calendar, Feather, Sparkles, BookOpen } from 'lucide-react';
import Recorder from './Recorder';
import LoadFailedNotice from './LoadFailedNotice';
import AiWaitlistBanner from './AiWaitlistBanner';
import ConfirmEmailBanner from './ConfirmEmailBanner';
import EntryBacklogBanner from './EntryBacklogBanner';
import { useJournal } from '../contexts/JournalContext';
import { STATIC_PROMPTS, fromBiographerResponse, pickDailyPrompt } from '../services/promptCatalog';
import { JournalEntry, Prompt } from '../types';

type RecorderProps = React.ComponentProps<typeof Recorder>;

interface HomeDashboardProps {
    /** Puts a prompt in the recorder. Never starts recording. */
    onSelectPrompt: (prompt: Prompt) => void;
    onOpenPromptPicker: () => void;
    /** Opens the Journal with this entry expanded. */
    onOpenEntry: (entryId: string) => void;
    onClearPrompt: () => void;
    onRecordingComplete: (audioBlob: Blob, duration: number) => void;
    onTextComplete: (text: string) => void;
    recorderProps: Pick<
        RecorderProps,
        | 'recorderState'
        | 'setRecorderState'
        | 'selectedPrompt'
        | 'selectedInputId'
        | 'onInputIdChange'
    >;
}

// Entries that can be opened as a memory (not still processing, not unreadable).
const isOpenable = (e: JournalEntry) => !e.isProcessing && !e.unreadable;

const plainText = (text: string | undefined) => (text || '').replace(/\*+/g, '');

const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 5) return 'Good Night';
    if (hour < 12) return 'Good Morning';
    if (hour < 18) return 'Good Afternoon';
    return 'Good Evening';
};

const HomeDashboard: React.FC<HomeDashboardProps> = ({
    onSelectPrompt,
    onOpenPromptPicker,
    onOpenEntry,
    onClearPrompt,
    onRecordingComplete,
    onTextComplete,
    recorderProps,
}) => {
    const { entries, voiceSettings, biographerCache, entriesLoadFailed, loadEntries } =
        useJournal();
    // A failed load must not look like a new, empty journal.
    const showLoadFailed = !!entriesLoadFailed && entries.length === 0;
    const authorName = voiceSettings.authorName || '';
    const recorderRef = useRef<HTMLDivElement>(null);

    // Deterministic daily prompt: AI prompts when cached, else the built-in ones
    const dailyPrompt = useMemo(
        (): Prompt =>
            pickDailyPrompt(fromBiographerResponse(biographerCache)?.prompts ?? STATIC_PROMPTS),
        [biographerCache]
    );

    // On This Day: an entry from this date in a previous year
    const flashbackEntry = useMemo(() => {
        const today = new Date();
        return entries.find((e) => {
            const d = new Date(e.createdAt);
            return (
                isOpenable(e) &&
                d.getDate() === today.getDate() &&
                d.getMonth() === today.getMonth() &&
                d.getFullYear() !== today.getFullYear()
            );
        });
    }, [entries]);

    const latestEntry = useMemo(() => entries.find(isOpenable) || null, [entries]);
    const memoryEntry = flashbackEntry || latestEntry;

    // A chosen prompt shows in the recorder; on a phone the recorder may be scrolled away.
    const selectedPromptId = recorderProps.selectedPrompt?.id;
    useEffect(() => {
        if (selectedPromptId) {
            recorderRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        }
    }, [selectedPromptId]);

    const memoryCardClass =
        'md:col-span-2 bg-white rounded-3xl p-6 lg:p-8 border border-brand-100 shadow-sm flex flex-col justify-between min-h-[200px] relative overflow-hidden text-left w-full';

    const memoryCardBody = (
        <>
            {/* Decorative background */}
            <span className="absolute top-0 right-0 w-40 h-40 bg-brand-50 rounded-full -mr-16 -mt-16 blur-2xl opacity-50 group-hover:opacity-100 transition-opacity"></span>

            <span className="relative z-10 block">
                <span className="flex items-center gap-2 mb-4">
                    <span className="p-2 rounded-lg bg-brand-100 text-brand-600">
                        {flashbackEntry ? (
                            <Calendar className="w-5 h-5" />
                        ) : (
                            <BookOpen className="w-5 h-5" />
                        )}
                    </span>
                    <span className="text-xs font-bold uppercase tracking-widest text-brand-600">
                        {flashbackEntry
                            ? 'On This Day'
                            : latestEntry
                              ? 'Latest Memory'
                              : 'Get Started'}
                    </span>
                </span>

                {flashbackEntry ? (
                    <>
                        <span className="text-xl lg:text-2xl font-serif font-bold text-brand-900 mb-2 line-clamp-1">
                            {flashbackEntry.title}
                        </span>
                        <span className="text-brand-600 text-sm italic line-clamp-2">
                            &ldquo;
                            {plainText(flashbackEntry.summary || flashbackEntry.transcription)}
                            &rdquo;
                        </span>
                        <span className="block text-xs font-bold text-brand-600 mt-2">
                            {new Date(flashbackEntry.createdAt).getFullYear()}
                        </span>
                    </>
                ) : latestEntry ? (
                    <>
                        <span className="text-xl lg:text-2xl font-serif font-bold text-brand-900 mb-1 line-clamp-1">
                            {latestEntry.title}
                        </span>
                        <span className="text-brand-600 text-sm leading-relaxed mt-2 line-clamp-2">
                            {plainText(latestEntry.summary || latestEntry.transcription)}
                        </span>
                        <span className="block text-xs font-bold text-brand-600 mt-2">
                            {new Date(latestEntry.createdAt).toLocaleDateString(undefined, {
                                month: 'short',
                                day: 'numeric',
                            })}
                        </span>
                    </>
                ) : (
                    <>
                        <span className="block text-xl lg:text-2xl font-serif font-bold text-brand-900 mb-1">
                            Your Story Begins
                        </span>
                        <span className="text-brand-600 text-sm leading-relaxed mt-2 line-clamp-2">
                            Record your first memory using the microphone above.
                        </span>
                    </>
                )}
            </span>

            {memoryEntry && (
                <span className="relative z-10 mt-4 flex items-center text-xs font-bold uppercase tracking-wide transition-colors text-brand-600 group-hover:text-brand-800">
                    {flashbackEntry
                        ? flashbackEntry.inputType === 'text'
                            ? 'Read Back'
                            : 'Listen Back'
                        : 'Open This Memory'}{' '}
                    <ArrowRight className="w-3 h-3 ml-1 group-hover:translate-x-1 transition-transform" />
                </span>
            )}
        </>
    );

    return (
        <div className="h-full w-full flex flex-col p-4 md:p-6 lg:p-8 overflow-y-auto scrollbar-hide">
            {/* Below lg the page scrolls, so this grows with its content (min-h-full and
                shrink-0, not h-full): pb-20 then clears the phone's bottom bar instead of the
                last card sitting under it. From lg the dashboard fits the screen, and scrolls only
                when it can't (a short window). */}
            <div className="max-w-6xl mx-auto w-full min-h-full shrink-0 lg:shrink lg:h-full flex flex-col gap-6 lg:gap-8 pb-20 lg:pb-0">
                {/* GREETING HEADER */}
                <div className="shrink-0 animate-in fade-in slide-in-from-top-4 duration-700">
                    <h1 className="text-3xl md:text-4xl lg:text-5xl font-serif font-bold text-brand-900 tracking-tight">
                        {getGreeting()}, {authorName ? authorName.split(' ')[0] : 'Friend'}.
                    </h1>
                    <p className="text-brand-600 font-medium mt-2 text-sm uppercase tracking-widest">
                        {new Date().toLocaleDateString(undefined, {
                            weekday: 'long',
                            month: 'long',
                            day: 'numeric',
                        })}
                    </p>
                </div>

                <AiWaitlistBanner />
                <EntryBacklogBanner />
                <ConfirmEmailBanner />

                {/* MAIN CONTENT AREA */}
                <div className="flex-1 min-h-0 flex flex-col gap-6 lg:gap-8">
                    {/* HERO: RECORDER. Grows to fill the screen, and never gets shorter than its
                        contents (basis-auto, shrink-0): a prompt makes it taller instead of
                        pushing the record button out of the box. */}
                    <div
                        ref={recorderRef}
                        className="grow shrink-0 basis-auto flex flex-col min-h-[350px] shadow-2xl shadow-brand-900/20 rounded-3xl overflow-hidden relative animate-in fade-in zoom-in duration-500 scroll-mt-20"
                    >
                        <Recorder
                            {...recorderProps}
                            onRecordingComplete={onRecordingComplete}
                            onTextComplete={onTextComplete}
                            onClearPrompt={onClearPrompt}
                            className="flex-1 w-full border-none rounded-none"
                            variant="dark"
                        />
                    </div>

                    {/* BOTTOM GRID. A minimum height, not a fixed one: long text makes the cards taller
                        instead of hiding their links. */}
                    <div className="shrink-0 grid grid-cols-1 md:grid-cols-3 gap-6 lg:min-h-[240px] animate-in fade-in slide-in-from-bottom-4 duration-700 delay-100">
                        {/* 1. On This Day, Latest Memory, or Get Started (2/3 width) */}
                        {memoryEntry ? (
                            <button
                                type="button"
                                onClick={() => onOpenEntry(memoryEntry.id)}
                                className={`${memoryCardClass} hover:shadow-md hover:border-brand-300 transition-all cursor-pointer group`}
                            >
                                {memoryCardBody}
                            </button>
                        ) : showLoadFailed ? (
                            <div className="md:col-span-2 flex items-center">
                                <LoadFailedNotice onRetry={loadEntries} className="w-full" />
                            </div>
                        ) : (
                            <div className={memoryCardClass}>{memoryCardBody}</div>
                        )}

                        {/* 2. Today's question (1/3 width) */}
                        <div className="bg-[#fdfbf9] rounded-3xl p-6 lg:p-8 border border-brand-100 shadow-sm hover:shadow-md hover:border-brand-300 transition-all flex flex-col min-h-[200px] relative overflow-hidden group">
                            <div className="absolute -bottom-4 -right-4 pointer-events-none">
                                <Feather className="w-24 h-24 text-brand-100 opacity-30 rotate-12 group-hover:rotate-6 transition-transform" />
                            </div>

                            <div className="relative z-10 flex items-center justify-between gap-2 mb-3 -mt-1">
                                <div className="flex items-center gap-2 min-w-0">
                                    {/* Icon hidden on narrow phones so "More prompts" fits */}
                                    <div className="hidden min-[400px]:block p-2 bg-brand-100 text-brand-600 rounded-lg">
                                        <Sparkles className="w-5 h-5" />
                                    </div>
                                    <span className="text-xs font-bold uppercase tracking-widest text-brand-600 truncate">
                                        Today&rsquo;s question
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={onOpenPromptPicker}
                                    className="shrink-0 min-h-11 -mr-2 px-3 rounded-xl flex items-center text-sm font-bold text-brand-600 underline underline-offset-4 decoration-brand-200 hover:text-brand-800 hover:decoration-brand-500 transition-colors"
                                >
                                    More prompts
                                </button>
                            </div>

                            <button
                                type="button"
                                onClick={() => onSelectPrompt(dailyPrompt)}
                                className="relative z-10 flex-1 flex flex-col justify-between text-left rounded-xl -mx-2 px-2 py-1"
                            >
                                <span className="block">
                                    {dailyPrompt.gapIdentified && (
                                        <span className="inline-block mb-3 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest rounded-full bg-brand-100 text-brand-600">
                                            {dailyPrompt.gapIdentified}
                                        </span>
                                    )}
                                    <span className="font-serif text-lg text-brand-800 leading-relaxed line-clamp-3">
                                        &ldquo;{dailyPrompt.text}&rdquo;
                                    </span>
                                </span>
                                <span className="mt-4 flex items-center text-xs font-bold text-brand-600 uppercase tracking-wide group-hover:text-brand-800 transition-colors">
                                    Use This Question{' '}
                                    <ArrowRight className="w-3 h-3 ml-1 group-hover:translate-x-1 transition-transform" />
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default HomeDashboard;

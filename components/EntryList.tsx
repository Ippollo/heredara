import React, { useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import { JournalEntry } from '../types';
import EntryCard, { EntryCardProps } from './EntryCard';
import { useProcessingProgress, DEFAULT_PROCESSING_MESSAGE } from '../hooks/useProcessingProgress';

/** Inline processing card with smooth timed progress */
const ProcessingCard: React.FC<{ entry: JournalEntry }> = ({ entry }) => {
    const { progress, message } = useProcessingProgress(
        entry.processingStage,
        entry.isProcessing ?? false
    );
    const hasTranscript =
        entry.inputType === 'audio' &&
        !!entry.transcription &&
        entry.transcription !== 'Transcribing...';

    return (
        <div className="bg-white rounded-2xl p-10 border border-paper-200 shadow-sm flex flex-col items-center justify-center text-center">
            {/* Shimmer Bar */}
            <div className="w-full max-w-sm mb-8">
                <div
                    className="relative h-1.5 bg-paper-200 rounded-full overflow-hidden"
                    role="progressbar"
                    aria-valuenow={Math.round(progress)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Processing progress"
                >
                    <div
                        className="absolute inset-y-0 left-0 bg-linear-to-r from-brand-400 via-brand-500 to-brand-600 rounded-full transition-[width] duration-300 ease-out"
                        style={{ width: `${progress}%` }}
                    />
                    <div
                        className="absolute inset-0 bg-linear-to-r from-transparent via-white/20 to-transparent animate-shimmer"
                        style={{ backgroundSize: '200% 100%' }}
                    />
                </div>
            </div>

            {/* Stage Message */}
            <p className="font-serif text-xl text-brand-700">
                {message || DEFAULT_PROCESSING_MESSAGE}
            </p>

            {/* A recording's transcript, shown as soon as it is in */}
            {hasTranscript && (
                <div
                    className="w-full mt-8 max-h-80 overflow-y-auto text-left"
                    data-testid="processing-transcript"
                >
                    <p className="text-brand-700 leading-relaxed whitespace-pre-wrap">
                        {entry.transcription}
                    </p>
                </div>
            )}
        </div>
    );
};

/**
 * A document saved by an older app version with passcode encryption, which this
 * version cannot read. Read-only: no edit, re-analyze, image or delete actions, so
 * nothing can overwrite the stored data.
 */
const UnreadableEntryCard: React.FC<{ entry: JournalEntry }> = ({ entry }) => (
    <div
        className="bg-paper-50 rounded-2xl p-6 border border-dashed border-paper-300 flex items-start gap-4"
        data-testid="unreadable-entry"
    >
        <LockKeyhole className="w-5 h-5 text-brand-400 shrink-0 mt-1" />
        <div>
            <p className="font-serif text-lg text-brand-800">{entry.title}</p>
            {entry.createdAt > 0 && (
                <p className="text-xs text-brand-600 mb-2">
                    {new Date(entry.createdAt).toLocaleDateString()}
                </p>
            )}
            <p className="text-sm text-brand-600 leading-relaxed">{entry.summary}</p>
        </div>
    </div>
);

interface EntryListProps {
    entries: JournalEntry[];
    onEntryDeleted: (id: string) => void;
    onEntryUpdated: EntryCardProps['onEntryUpdated'];
    autoExpandId?: string | null;
}

const EntryList: React.FC<EntryListProps> = ({
    entries,
    onEntryDeleted,
    onEntryUpdated,
    autoExpandId,
}) => {
    const [pageCount, setPageCount] = useState(10);
    // An entry asked to open (e.g. On This Day) is shown even if it is further down.
    const expandIndex = autoExpandId ? entries.findIndex((e) => e.id === autoExpandId) : -1;
    const displayCount = Math.max(pageCount, expandIndex + 1);
    const visibleEntries = entries.slice(0, displayCount);
    const hasMore = entries.length > displayCount;

    if (entries.length === 0) return null;

    return (
        <div className="w-full space-y-4 pb-12">
            {visibleEntries.map((entry) => {
                if (entry.isProcessing) {
                    return <ProcessingCard key={entry.id} entry={entry} />;
                }
                if (entry.unreadable) {
                    return <UnreadableEntryCard key={entry.id} entry={entry} />;
                }
                return (
                    <EntryCard
                        key={entry.id}
                        entry={entry}
                        onEntryDeleted={onEntryDeleted}
                        onEntryUpdated={onEntryUpdated}
                        defaultExpanded={entry.id === autoExpandId}
                        autoScroll={entry.id === autoExpandId}
                    />
                );
            })}
            {hasMore && (
                <div className="flex justify-center pt-4">
                    <button
                        onClick={() => setPageCount(displayCount + 10)}
                        className="px-6 py-2 bg-white border border-paper-200 text-brand-600 rounded-full font-bold text-sm hover:bg-paper-50 transition-colors shadow-sm"
                    >
                        Load More Memories
                    </button>
                </div>
            )}
        </div>
    );
};

export default EntryList;

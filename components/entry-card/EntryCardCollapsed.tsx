/**
 * EntryCardCollapsed - Compact collapsed view of a journal entry
 */

import React from 'react';
import { JournalEntry } from '../../types';
import { ChevronDown, ImageOff, Play, Pause } from 'lucide-react';
import SimpleMarkdown from '../SimpleMarkdown';
import { formatTime } from '../../services/utils';

interface EntryCardCollapsedProps {
    entry: JournalEntry;
    dateDisplay: string;
    imageUrl: string | null;
    isImageLoading: boolean;
    isPlaying: boolean;
    audioDuration: number;
    currentTime: number;
    onExpand: () => void;
    onToggleAudio: (e?: React.MouseEvent) => void;
    onSeek: (e: React.ChangeEvent<HTMLInputElement>) => void;
    /** Progress or failure banner (renders nothing when idle). */
    statusBanner?: React.ReactNode;
}

const EntryCardCollapsed: React.FC<EntryCardCollapsedProps> = ({
    entry,
    dateDisplay,
    imageUrl,
    isImageLoading,
    isPlaying,
    audioDuration,
    currentTime,
    onExpand,
    onToggleAudio,
    onSeek,
    statusBanner,
}) => {
    return (
        <div
            id={`entry-${entry.id}`}
            className="bg-white p-5 rounded-2xl border border-paper-200 shadow-sm hover:shadow-md transition-all duration-300 group hover:border-paper-300 relative"
        >
            {/* Header with date, mood, and expand button - clickable to expand */}
            <div
                className="flex justify-between items-start mb-3 cursor-pointer"
                onClick={onExpand}
            >
                <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-brand-600 uppercase tracking-widest">
                        {dateDisplay}
                    </span>
                    {entry.mood && (
                        <span className="px-2 py-0.5 bg-paper-100 text-brand-600 rounded-full text-[10px] font-bold uppercase border border-paper-200">
                            {entry.mood}
                        </span>
                    )}
                    {!isImageLoading && !imageUrl && (
                        <span
                            className="flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-600 rounded-full text-[10px] font-bold uppercase border border-amber-200"
                            title="No image"
                        >
                            <ImageOff className="w-3 h-3" />
                        </span>
                    )}
                </div>
                <ChevronDown className="w-5 h-5 text-brand-300 group-hover:text-brand-500 transition-colors shrink-0" />
            </div>

            {/* Title - clickable to expand */}
            <h3
                className="text-lg font-serif font-bold text-brand-900 mb-2 cursor-pointer hover:text-brand-700 transition-colors"
                onClick={onExpand}
            >
                {entry.title || 'Untitled Memory'}
            </h3>

            {statusBanner}

            {/* Audio Player - front and center, stops propagation to not trigger expand */}
            {(entry.inputType === 'audio' || !entry.inputType) && (
                <div
                    className="flex items-center gap-3 p-3 bg-paper-50 rounded-xl border border-paper-200 mb-3"
                    onClick={(e) => e.stopPropagation()}
                >
                    <button
                        aria-label={isPlaying ? 'Pause recording' : 'Play recording'}
                        onClick={onToggleAudio}
                        className="shrink-0 w-10 h-10 bg-brand-600 text-white rounded-full flex items-center justify-center hover:bg-brand-700 transition-all shadow-md active:scale-95"
                        title={isPlaying ? 'Pause' : 'Play'}
                    >
                        {isPlaying ? (
                            <Pause className="w-4 h-4 fill-current" />
                        ) : (
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                        )}
                    </button>
                    <div className="flex-1 flex flex-col justify-center gap-1">
                        <input
                            type="range"
                            min="0"
                            max={audioDuration || 100}
                            value={currentTime}
                            onChange={onSeek}
                            className="w-full h-1.5 bg-brand-200 rounded-lg appearance-none cursor-pointer accent-brand-600 focus:outline-none"
                            title="Audio playback position"
                        />
                        <div className="flex justify-between text-[9px] font-bold text-brand-600 uppercase tracking-widest px-0.5">
                            <span>{formatTime(currentTime)}</span>
                            <span>{formatTime(audioDuration)}</span>
                        </div>
                    </div>
                </div>
            )}

            {/* Summary - expanded to 3 lines, clickable to expand */}
            {(entry.summary || entry.transcription) && (
                <div
                    className="text-sm text-brand-600 line-clamp-3 leading-relaxed cursor-pointer hover:text-brand-700 transition-colors"
                    onClick={onExpand}
                >
                    <SimpleMarkdown>{entry.summary || entry.transcription}</SimpleMarkdown>
                </div>
            )}
        </div>
    );
};

export default EntryCardCollapsed;

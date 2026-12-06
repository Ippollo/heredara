/**
 * MentorHeader - Header component for MentorChat
 */

import React from 'react';
import { Bookmark, History, PhoneOff } from 'lucide-react';

interface MentorHeaderProps {
    pinnedCount: number;
    onShowPinned: () => void;
    onNewSession: () => void;
    onClose: () => void;
}

const MentorHeader: React.FC<MentorHeaderProps> = ({
    pinnedCount,
    onShowPinned,
    onNewSession,
    onClose,
}) => {
    return (
        <div className="shrink-0 flex justify-between items-start mb-6 md:mb-8 animate-in fade-in slide-in-from-top-4 duration-700">
            <div>
                <h1 className="text-3xl md:text-4xl lg:text-5xl font-serif font-bold text-brand-900 tracking-tight">
                    Mentor
                </h1>
                <p className="text-brand-600 font-medium mt-2 text-sm uppercase tracking-widest">
                    Reflecting on your memories
                </p>
            </div>

            <div className="flex items-center gap-3">
                {/* View Pinned Insights Button */}
                <button
                    aria-label="View pinned insights"
                    onClick={onShowPinned}
                    className="p-2 text-brand-600 hover:text-brand-800 rounded-full transition-colors relative group"
                    title="View Pinned Insights"
                >
                    <Bookmark className="w-5 h-5" />
                    {pinnedCount > 0 && (
                        <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-brand-500 rounded-full border border-white" />
                    )}
                </button>

                {/* New Session Button */}
                <button
                    aria-label="Start new session"
                    onClick={onNewSession}
                    className="p-2 text-brand-600 hover:text-brand-800 rounded-full transition-colors"
                    title="Start New Session"
                >
                    <History className="w-5 h-5" />
                </button>
                <button
                    aria-label="Close mentor"
                    onClick={onClose}
                    className="md:hidden p-2 text-brand-600 hover:text-brand-800 rounded-full transition-colors"
                    title="Close Mentor"
                >
                    <PhoneOff className="w-5 h-5" />
                </button>
            </div>
        </div>
    );
};

export default MentorHeader;

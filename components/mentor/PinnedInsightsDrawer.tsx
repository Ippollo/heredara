/**
 * PinnedInsightsDrawer - Side drawer for viewing pinned insights
 */

import React from 'react';
import { ArrowRight, Bookmark } from 'lucide-react';
import { ChatMessage } from '../../hooks/useMentorChat';

interface PinnedInsightsDrawerProps {
    isOpen: boolean;
    onClose: () => void;
    messages: ChatMessage[];
    pinnedIds: Set<string>;
    onUnpin: (id: string, text: string) => void;
}

const PinnedInsightsDrawer: React.FC<PinnedInsightsDrawerProps> = ({
    isOpen,
    onClose,
    messages,
    pinnedIds,
    onUnpin,
}) => {
    if (!isOpen) return null;

    const pinnedMessages = messages.filter((m) => pinnedIds.has(m.id));

    return (
        <div className="absolute inset-0 z-40 flex justify-end">
            {/* Backdrop */}
            <div className="absolute inset-0 bg-black/20 backdrop-blur-[1px]" onClick={onClose} />

            {/* Drawer */}
            <div className="relative w-full max-w-sm bg-paper-50 h-full shadow-2xl flex flex-col animate-in slide-in-from-right duration-300">
                {/* Header */}
                <div className="p-6 border-b border-paper-300 bg-white flex items-center justify-between">
                    <h3 className="font-serif text-xl font-bold text-brand-800">Pinned Wisdom</h3>
                    <button
                        aria-label="Close pinned insights"
                        onClick={onClose}
                        className="p-1 hover:bg-paper-100 rounded-full text-brand-600"
                    >
                        <ArrowRight className="w-5 h-5" />
                    </button>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    {pinnedMessages.length === 0 ? (
                        <div className="text-center py-12 px-6">
                            <div className="w-12 h-12 bg-paper-200 rounded-full flex items-center justify-center mx-auto mb-4 text-brand-300">
                                <Bookmark className="w-6 h-6" />
                            </div>
                            <p className="text-brand-600 font-serif">No pinned insights yet.</p>
                            <p className="text-sm text-brand-600 mt-2">
                                Click the bookmark icon on any wise words from your mentor to save
                                them here.
                            </p>
                        </div>
                    ) : (
                        pinnedMessages.map((msg) => (
                            <div
                                key={`pin-drawer-${msg.id}`}
                                className="bg-white p-4 rounded-xl border border-paper-200 shadow-sm group relative"
                            >
                                <p className="font-serif text-brand-800 text-sm leading-relaxed">
                                    {msg.text}
                                </p>
                                <button
                                    aria-label="Unpin insight"
                                    onClick={() => onUnpin(msg.id, msg.text)}
                                    className="absolute top-2 right-2 p-1.5 text-brand-600 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity bg-white/80 rounded-full"
                                    title="Unpin"
                                >
                                    <Bookmark className="w-4 h-4 fill-current" />
                                </button>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
};

export default PinnedInsightsDrawer;

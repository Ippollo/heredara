/**
 * MentorMessageList - Message display component for MentorChat
 */

import React from 'react';
import { User, Compass, Bookmark } from 'lucide-react';
import { ChatMessage, isErrorMessage } from '../../hooks/useMentorChat';
import { useSlowNotice } from '../../hooks/useSlowNotice';

interface MentorMessageListProps {
    messages: ChatMessage[];
    pinnedIds: Set<string>;
    onPinMessage: (id: string, text: string) => void;
}

const MentorLabel: React.FC = () => (
    <div className="flex items-center gap-2">
        <Compass className="w-3.5 h-3.5" />
        <span className="text-[11px] font-bold uppercase tracking-widest">Mentor</span>
    </div>
);

// Sub-component: Thinking Indicator. Mounted only while a reply is pending, and stands in
// for the reply: same label, same place.
const ThinkingIndicator: React.FC = () => {
    const isSlow = useSlowNotice(true);

    return (
        <div className="max-w-3xl mx-auto w-full animate-in fade-in duration-300">
            <div className="mb-2 text-brand-600">
                <MentorLabel />
            </div>
            <div className="pl-5">
                <div className="flex items-center gap-1.5 h-8 opacity-60">
                    <div
                        className="w-1.5 h-1.5 rounded-full bg-brand-400 animate-bounce"
                        style={{ animationDelay: '0ms', animationDuration: '1s' }}
                    />
                    <div
                        className="w-1.5 h-1.5 rounded-full bg-brand-400 animate-bounce"
                        style={{ animationDelay: '150ms', animationDuration: '1s' }}
                    />
                    <div
                        className="w-1.5 h-1.5 rounded-full bg-brand-400 animate-bounce"
                        style={{ animationDelay: '300ms', animationDuration: '1s' }}
                    />
                </div>
                {/* Its space is held from the start, so nothing moves or ends up below the fold. */}
                <p role="status" className="min-h-10 sm:min-h-5 text-sm leading-5 text-brand-600">
                    {isSlow ? 'Still thinking. This one is taking a while.' : ''}
                </p>
            </div>
        </div>
    );
};

const MentorMessageList: React.FC<
    MentorMessageListProps & { isTyping: boolean; messagesEndRef: React.RefObject<HTMLDivElement> }
> = ({ messages, pinnedIds, onPinMessage, isTyping, messagesEndRef }) => {
    // The empty placeholder of a pending reply is shown by ThinkingIndicator instead.
    const shown = messages.filter((m) => !(m.isStreaming && !m.text));

    return (
        <div className="flex-1 overflow-y-auto p-6 sm:p-10 space-y-6 custom-scrollbar">
            {shown.map((msg, index) => {
                const isUser = msg.role === 'user';
                const isLastMessage = index === shown.length - 1;
                const nextIsUser = index < shown.length - 1 && shown[index + 1].role === 'user';
                const isPinned = pinnedIds.has(msg.id);

                return (
                    <div
                        key={msg.id}
                        className="max-w-3xl mx-auto w-full animate-in fade-in slide-in-from-bottom-4 duration-700"
                    >
                        {/* Editorial Label */}
                        <div
                            className={`flex items-center gap-2 mb-2 ${isUser ? 'text-brand-600' : 'text-brand-600'}`}
                        >
                            {isUser ? (
                                <>
                                    <User className="w-3.5 h-3.5" />
                                    <span className="text-[11px] font-bold uppercase tracking-widest">
                                        You
                                    </span>
                                </>
                            ) : (
                                <div className="flex items-center justify-between w-full">
                                    <MentorLabel />
                                    {/* Pin Button */}
                                    {msg.id !== 'intro' && !isErrorMessage(msg) && (
                                        <button
                                            aria-label={
                                                isPinned ? 'Insight pinned' : 'Pin this insight'
                                            }
                                            onClick={() => onPinMessage(msg.id, msg.text)}
                                            disabled={isPinned}
                                            className={`p-1.5 rounded-full transition-all ${
                                                isPinned
                                                    ? 'text-brand-600 bg-brand-50'
                                                    : 'text-brand-200 hover:text-brand-600 hover:bg-brand-50'
                                            }`}
                                            title={isPinned ? 'Pinned!' : 'Pin this insight'}
                                        >
                                            <Bookmark
                                                className={`w-3.5 h-3.5 ${isPinned ? 'fill-current' : ''}`}
                                            />
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Message Content */}
                        <div
                            className={`text-lg leading-relaxed pl-5 border-l-2 ${
                                isUser
                                    ? 'font-sans text-brand-700 border-brand-200'
                                    : 'font-serif text-brand-900 text-xl border-brand-400'
                            }`}
                        >
                            {msg.text}
                        </div>

                        {/* Divider between exchanges */}
                        {!isUser && nextIsUser && !isLastMessage && (
                            <div className="mt-6 mb-2 flex items-center justify-center gap-2 opacity-30">
                                <div className="w-8 h-px bg-brand-300" />
                                <div className="w-1.5 h-1.5 rounded-full bg-brand-300" />
                                <div className="w-8 h-px bg-brand-300" />
                            </div>
                        )}
                    </div>
                );
            })}

            {/* Typing Indicator */}
            {isTyping && <ThinkingIndicator />}

            <div ref={messagesEndRef} className="h-12" />
        </div>
    );
};

export default MentorMessageList;
export { ThinkingIndicator };

/**
 * MentorInputArea - Input area component for MentorChat
 */

import React, { useRef, useCallback, useLayoutEffect } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';

interface MentorInputAreaProps {
    inputText: string;
    onInputChange: (value: string) => void;
    onSend: () => void;
    isTyping: boolean;
    /** No AI access yet: a note replaces the input. */
    waitlisted?: boolean;
}

const MentorInputArea: React.FC<MentorInputAreaProps> = ({
    inputText,
    onInputChange,
    onSend,
    isTyping,
    waitlisted = false,
}) => {
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    // Fit the box to its text. Follows the value, not typing, so it also shrinks back
    // when the text is cleared after sending.
    useLayoutEffect(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;
        textarea.style.height = 'auto';
        if (inputText) textarea.style.height = `${Math.min(textarea.scrollHeight, 150)}px`;
    }, [inputText]);

    const handleInput = useCallback(
        (e: React.ChangeEvent<HTMLTextAreaElement>) => {
            onInputChange(e.target.value);
        },
        [onInputChange]
    );

    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                onSend();
            }
        },
        [onSend]
    );

    if (waitlisted) {
        return (
            <div className="p-6 bg-white border-t border-paper-300">
                <p role="status" className="max-w-md mx-auto text-center text-sm text-brand-800">
                    You&rsquo;re on the waitlist for AI features. The Mentor will turn on when
                    you&rsquo;re invited. Entries you record now will be here for it to reflect on.
                </p>
            </div>
        );
    }

    return (
        <div className="p-4 sm:p-6 bg-white border-t border-paper-300">
            <div className="max-w-3xl mx-auto flex flex-col gap-3">
                <div className="flex items-end gap-3">
                    {/* Text Input */}
                    <div className="flex-1 bg-white rounded-3xl border border-paper-300 shadow-sm focus-within:border-brand-500 focus-within:shadow-md transition-all flex items-center min-h-14">
                        <textarea
                            ref={textareaRef}
                            value={inputText}
                            onChange={handleInput}
                            onKeyDown={handleKeyDown}
                            aria-label="Message your mentor"
                            placeholder="Write a message..."
                            rows={1}
                            className="w-full bg-transparent border-none focus:ring-0 outline-none px-4 sm:px-5 text-brand-800 placeholder-brand-600 resize-none text-base font-serif leading-relaxed max-h-32 py-3"
                            style={{ height: 'auto' }}
                        />
                    </div>

                    {/* Action Button */}
                    <button
                        aria-label="Send message"
                        onClick={onSend}
                        disabled={isTyping || !inputText.trim()}
                        className={`shrink-0 w-14 h-14 rounded-full flex items-center justify-center shadow-lg transition-all active:scale-95 border border-transparent ${
                            inputText.trim()
                                ? 'bg-brand-600 text-white hover:bg-brand-700'
                                : 'bg-brand-200 text-brand-600 cursor-not-allowed'
                        }`}
                        title="Send Message"
                    >
                        {isTyping ? (
                            <Loader2 className="w-6 h-6 animate-spin" />
                        ) : (
                            <ArrowRight className="w-6 h-6" />
                        )}
                    </button>
                </div>
            </div>
            <div className="text-center mt-3">
                <span className="text-[9px] font-bold text-brand-600 uppercase tracking-[0.2em]">
                    Private Conversation
                </span>
                <p className="mt-1 max-w-md mx-auto text-xs text-brand-600">
                    The Mentor is an AI, not a substitute for professional help. In an emergency,
                    contact local emergency services.
                </p>
            </div>
        </div>
    );
};

export default MentorInputArea;

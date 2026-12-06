/**
 * CloneChatView - Digital Clone chat interface for Legacy Portal
 *
 * A warm, editorial chat interface for recipients to converse with
 * the digital reflection of their loved one.
 *
 * Styled to match the main app's Mentor chat aesthetic.
 */

import React, { useState, useEffect, useRef } from 'react';
import { useLegacyCloneChat, CloneChatMessage } from '../../hooks/useLegacyCloneChat';
import {
    ArrowLeft,
    ArrowRight,
    RefreshCw,
    AlertCircle,
    RotateCcw,
    X,
    User,
    Infinity as InfinityIcon,
} from 'lucide-react';

interface CloneChatViewProps {
    accessKey: string;
    legacyKey: string;
    authorName: string;
    recipientName: string;
    onBack: () => void;
}

// Thinking/Typing Indicator (matches Mentor style)
const ThinkingIndicator: React.FC<{ authorName: string }> = ({ authorName }) => (
    <div className="max-w-3xl mx-auto w-full animate-in fade-in duration-300 my-4">
        <div className="flex items-center gap-2 mb-2 text-brand-600">
            <InfinityIcon className="w-3.5 h-3.5" />
            <span className="text-[11px] font-bold uppercase tracking-widest">{authorName}</span>
        </div>
        <div className="pl-5 border-l-2 border-brand-400">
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
        </div>
    </div>
);

const CloneChatView: React.FC<CloneChatViewProps> = ({
    accessKey,
    legacyKey,
    authorName,
    recipientName,
    onBack,
}) => {
    const [input, setInput] = useState('');
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    const {
        messages,
        isTyping,
        error,
        sendMessage,
        initializeChat,
        resetChat,
        retryLastMessage,
        clearError,
    } = useLegacyCloneChat({
        accessKey,
        legacyKey,
        authorName,
        recipientName,
    });

    // Initialize on mount
    useEffect(() => {
        initializeChat();
    }, [initializeChat]);

    // Scroll to bottom on new messages
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    const handleSend = async () => {
        if (!input.trim() || isTyping) return;
        const text = input.trim();
        setInput('');
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
        }
        await sendMessage(text);
        textareaRef.current?.focus();
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    };

    const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        setInput(e.target.value);
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 150)}px`;
        }
    };

    const firstName = authorName.split(' ')[0] || authorName;

    return (
        <div className="min-h-screen bg-brand-50 flex flex-col">
            {/* Header */}
            <header className="bg-white border-b border-paper-300 px-4 py-4 sticky top-0 z-10">
                <div className="max-w-3xl mx-auto flex items-center justify-between">
                    <button
                        onClick={onBack}
                        className="flex items-center gap-2 text-brand-600 hover:text-brand-700 transition-colors"
                    >
                        <ArrowLeft className="w-5 h-5" />
                        <span className="text-sm font-bold">Back</span>
                    </button>
                    <div className="p-2.5 bg-brand-600 rounded-xl shadow-md">
                        <InfinityIcon className="w-5 h-5 text-white" />
                    </div>
                    <button
                        aria-label="Start new conversation"
                        onClick={resetChat}
                        className="p-2 text-brand-600 hover:text-brand-800 rounded-full transition-colors"
                        title="Start new conversation"
                    >
                        <RefreshCw className="w-4 h-4" />
                    </button>
                </div>
            </header>

            {/* Main Chat Area */}
            <div className="flex-1 flex flex-col min-h-0 max-w-4xl mx-auto w-full p-4 sm:p-6">
                <div className="flex-1 flex flex-col bg-paper-50 rounded-3xl shadow-sm border border-paper-300 overflow-hidden">
                    {/* Messages */}
                    <main className="flex-1 overflow-y-auto p-6 sm:p-10 space-y-6 custom-scrollbar">
                        {messages.map((msg, index) => (
                            <MessageBubble
                                key={msg.id}
                                message={msg}
                                authorName={firstName}
                                onRetry={msg.error ? retryLastMessage : undefined}
                                isRetrying={msg.error && isTyping}
                                isLastCloneMessage={
                                    !msg.error &&
                                    msg.role === 'model' &&
                                    index === messages.length - 1
                                }
                            />
                        ))}

                        {isTyping && <ThinkingIndicator authorName={firstName} />}

                        <div ref={messagesEndRef} className="h-4" />
                    </main>

                    {/* Error Banner */}
                    {error && (
                        <div className="mx-6 mb-4 animate-in slide-in-from-bottom duration-300">
                            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-3">
                                <AlertCircle className="w-5 h-5 text-red-500 shrink-0" />
                                <p className="text-red-800 text-sm flex-1">{error.message}</p>
                                <button
                                    onClick={clearError}
                                    className="text-red-400 hover:text-red-600 transition-colors p-1"
                                    aria-label="Dismiss error"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Input */}
                    <footer className="p-4 sm:p-6 bg-white border-t border-paper-300">
                        <div className="max-w-3xl mx-auto flex flex-col gap-3">
                            <div className="flex items-end gap-3">
                                {/* Text Input */}
                                <div className="flex-1 bg-white rounded-3xl border border-paper-300 shadow-sm focus-within:border-brand-500 focus-within:shadow-md transition-all flex items-center min-h-14">
                                    <textarea
                                        ref={textareaRef}
                                        value={input}
                                        onChange={handleInput}
                                        onKeyDown={handleKeyDown}
                                        placeholder={`Message ${firstName}...`}
                                        rows={1}
                                        className="w-full bg-transparent border-none focus:ring-0 outline-none px-5 text-brand-800 placeholder-brand-600 resize-none text-base font-serif leading-relaxed max-h-32 py-3"
                                        style={{ height: 'auto' }}
                                        disabled={isTyping}
                                    />
                                </div>

                                {/* Send Button */}
                                <button
                                    aria-label="Send message"
                                    onClick={handleSend}
                                    disabled={!input.trim() || isTyping}
                                    className={`shrink-0 w-14 h-14 rounded-full flex items-center justify-center shadow-lg transition-all active:scale-95 border border-transparent ${
                                        input.trim()
                                            ? 'bg-brand-600 text-white hover:bg-brand-700'
                                            : 'bg-brand-200 text-brand-600 cursor-not-allowed'
                                    }`}
                                    title="Send Message"
                                >
                                    <ArrowRight className="w-6 h-6" />
                                </button>
                            </div>
                        </div>
                    </footer>
                </div>
            </div>
        </div>
    );
};

/**
 * Individual message - Editorial style matching Mentor
 */
const MessageBubble: React.FC<{
    message: CloneChatMessage;
    authorName: string;
    onRetry?: () => void;
    isRetrying?: boolean;
    isLastCloneMessage?: boolean;
}> = ({ message, authorName, onRetry, isRetrying }) => {
    const isUser = message.role === 'user';
    const isError = message.error;

    if (isError) {
        return (
            <div className="max-w-3xl mx-auto w-full animate-in fade-in slide-in-from-bottom-4 duration-700">
                <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                    <div className="flex items-center gap-2 mb-2">
                        <AlertCircle className="w-4 h-4 text-red-500" />
                        <span className="text-sm text-red-800">{message.text}</span>
                    </div>
                    {onRetry && (
                        <button
                            onClick={onRetry}
                            disabled={isRetrying}
                            className="flex items-center gap-2 px-3 py-1.5 bg-red-100 hover:bg-red-200 rounded-lg text-sm text-red-700 transition-colors disabled:opacity-50"
                        >
                            {isRetrying ? (
                                <>
                                    <div className="w-3 h-3 border-2 border-red-400 border-t-transparent rounded-full animate-spin" />
                                    Retrying...
                                </>
                            ) : (
                                <>
                                    <RotateCcw className="w-3 h-3" />
                                    Try again
                                </>
                            )}
                        </button>
                    )}
                </div>
            </div>
        );
    }

    // Strip markdown formatting (asterisks, underscores) from text
    const stripMarkdown = (text: string): string => {
        return text
            .replace(/\*\*(.*?)\*\*/g, '$1') // **bold**
            .replace(/\*(.*?)\*/g, '$1') // *italic*
            .replace(/__(.*?)__/g, '$1') // __bold__
            .replace(/_(.*?)_/g, '$1'); // _italic_
    };

    const displayText = isUser ? message.text : stripMarkdown(message.text);

    return (
        <div className="max-w-3xl mx-auto w-full animate-in fade-in slide-in-from-bottom-4 duration-700">
            {/* Editorial Label */}
            <div
                className={`flex items-center gap-2 mb-2 ${isUser ? 'text-brand-600' : 'text-brand-600'}`}
            >
                {isUser ? (
                    <>
                        <User className="w-3.5 h-3.5" />
                        <span className="text-[11px] font-bold uppercase tracking-widest">You</span>
                    </>
                ) : (
                    <>
                        <InfinityIcon className="w-3.5 h-3.5" />
                        <span className="text-[11px] font-bold uppercase tracking-widest">
                            {authorName}
                        </span>
                    </>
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
                {displayText}
            </div>
        </div>
    );
};

export default CloneChatView;

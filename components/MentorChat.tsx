/**
 * MentorChat - Main mentor chat component
 *
 * Refactored to use custom hooks and sub-components for better maintainability.
 * Original: 992 lines → Refactored: ~180 lines
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Bookmark } from 'lucide-react';

// Hooks
import { usePinnedInsights } from '../hooks/usePinnedInsights';
import { useMentorChat } from '../hooks/useMentorChat';
import { useAiAccess } from '../hooks/useAiAccess';

// Sub-components
import { MentorHeader, MentorMessageList, MentorInputArea, PinnedInsightsDrawer } from './mentor';

import { useJournal } from '../contexts/JournalContext';
import { useConfirm } from './ConfirmDialog';

interface MentorChatProps {
    onClose: () => void;
}

const MentorChat: React.FC<MentorChatProps> = ({ onClose }) => {
    const { voiceSettings } = useJournal();

    // Session state
    const [inputText, setInputText] = useState('');
    const [showPinnedDrawer, setShowPinnedDrawer] = useState(false);

    // Refs
    const messagesEndRef = useRef<HTMLDivElement>(null);

    // The Mentor's context (core profile, writing voice, recent entries) is built on the
    // server for each turn; nothing about it is loaded or sent from here.

    // Initialize hooks
    const pinnedInsights = usePinnedInsights();
    const { confirm, confirmDialog } = useConfirm();

    // Only a definite "no" counts; while loading or unknown the chat works as usual.
    const waitlisted = useAiAccess().allowed === false;

    const mentorChat = useMentorChat({
        authorName: voiceSettings?.authorName,
    });

    // Scroll to bottom on new messages
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [mentorChat.messages]);

    // Initialize chat on mount
    useEffect(() => {
        mentorChat.initializeChat();
        // Run once on mount; mentorChat is a new object every render, so listing it would re-initialize the chat.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /**
     * Handle new session request
     */
    const handleNewSession = useCallback(async () => {
        const ok = await confirm({
            title: 'Start a new session?',
            message: 'This will clear the current conversation.',
            confirmLabel: 'Start new session',
            cancelLabel: 'Cancel',
            destructive: true,
        });
        if (ok) mentorChat.resetSession();
    }, [mentorChat, confirm]);

    /**
     * Handle sending a message
     */
    const handleSendMessage = useCallback(async () => {
        if (!inputText.trim()) return;
        await mentorChat.sendMessage(inputText);
        setInputText('');
    }, [inputText, mentorChat]);

    return (
        <div className="max-w-6xl mx-auto w-full h-full flex flex-col gap-6 lg:gap-8 pb-20 lg:pb-0 relative">
            {/* Pin Toast */}
            {pinnedInsights.showToast && (
                <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 animate-in fade-in slide-in-from-top-2 duration-300">
                    <div className="flex items-center gap-2 px-4 py-2 bg-brand-600 text-white rounded-full shadow-lg text-sm font-medium">
                        <Bookmark className="w-4 h-4 fill-current" />
                        Insight pinned!
                    </div>
                </div>
            )}

            {/* Header */}
            <MentorHeader
                pinnedCount={pinnedInsights.pinnedCount}
                onShowPinned={() => setShowPinnedDrawer(true)}
                onNewSession={handleNewSession}
                onClose={onClose}
            />

            {/* Pinned Insights Drawer */}
            <PinnedInsightsDrawer
                isOpen={showPinnedDrawer}
                onClose={() => setShowPinnedDrawer(false)}
                messages={mentorChat.messages}
                pinnedIds={pinnedInsights.pinnedIds}
                onUnpin={pinnedInsights.togglePin}
            />

            {/* Main Chat Area */}
            <div className="flex-1 flex flex-col min-h-[350px] shadow-2xl rounded-3xl overflow-hidden relative transition-all duration-500 border bg-white border-brand-100 shadow-brand-100/50">
                {/* Messages */}
                <MentorMessageList
                    messages={
                        // The greeting asks for a reply a waitlisted user can't send.
                        waitlisted
                            ? mentorChat.messages.filter((m) => m.id !== 'intro')
                            : mentorChat.messages
                    }
                    pinnedIds={pinnedInsights.pinnedIds}
                    onPinMessage={pinnedInsights.togglePin}
                    isTyping={mentorChat.isTyping}
                    messagesEndRef={messagesEndRef}
                />

                {/* Input Area */}
                <MentorInputArea
                    inputText={inputText}
                    onInputChange={setInputText}
                    onSend={handleSendMessage}
                    isTyping={mentorChat.isTyping}
                    waitlisted={waitlisted}
                />
            </div>

            {/* Hidden spacer to match the Home page's bottom cards (240px). 
                This forces the main Mentor card above to be the exact same physical size 
                as the Home recorder card, preventing vertical stretching that makes the visualizer look grainy. */}
            <div className="shrink-0 h-[200px] lg:h-[240px] pointer-events-none" />
            {confirmDialog}
        </div>
    );
};

export default MentorChat;

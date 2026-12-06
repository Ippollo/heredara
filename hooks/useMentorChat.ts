/**
 * useMentorChat - Hook for text-based mentor chat
 *
 * Handles message state and dispatches turns to the mentorChat Cloud Function.
 * The current conversation is kept on this device (text only, last 50 messages) until
 * "New session", so leaving the Mentor view does not lose it.
 */

import { useState, useCallback, useEffect } from 'react';
import { auth } from '../services/firebaseConfig';
import { getUsageLimitMessage } from '../services/usageLimitMessage';
import { loadMentorChat, saveMentorChat, clearMentorChat } from '../services/unsavedWork';

export interface ChatMessage {
    id: string;
    role: 'user' | 'model';
    text: string;
    isStreaming?: boolean;
}

interface UseMentorChatOptions {
    authorName?: string;
}

export function useMentorChat({ authorName }: UseMentorChatOptions) {
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [isTyping, setIsTyping] = useState(false);

    /**
     * Initialize chat with greeting message
     */
    const initializeChat = useCallback(() => {
        const saved = loadMentorChat(auth.currentUser?.uid);
        if (saved.length > 0) {
            setMessages(saved);
            return;
        }
        const name = authorName?.split(' ')[0] || 'Friend';
        const introText = `Hello, ${name}. What's on your mind?`;
        setMessages([{ id: 'intro', role: 'model', text: introText }]);
    }, [authorName]);

    /**
     * Reset the chat session
     */
    const resetSession = useCallback(() => {
        clearMentorChat(auth.currentUser?.uid);
        setMessages([]);
        initializeChat();
    }, [initializeChat]);

    // Keep the conversation on this device; a lone greeting is not worth keeping.
    useEffect(() => {
        if (messages.length === 0) return;
        const uid = auth.currentUser?.uid;
        const stored = messages.filter((m) => m.id !== 'err' && !m.isStreaming);
        if (stored.every((m) => m.id === 'intro')) clearMentorChat(uid);
        else saveMentorChat(uid, stored);
    }, [messages]);

    /**
     * Send a message and get streaming response
     */
    const sendMessage = useCallback(
        async (inputText: string) => {
            if (!inputText.trim()) return;

            console.time('⏱️ [Mentor] Total Response Time');

            const userMsg: ChatMessage = {
                id: Date.now().toString(),
                role: 'user',
                text: inputText,
            };
            setMessages((prev) => [...prev, userMsg]);
            setIsTyping(true);
            const botMsgId = (Date.now() + 1).toString();

            try {
                // Prepare conversation history
                // handleMentorChat expects { role, text } and builds the parts itself.
                const history = messages
                    .filter((m) => m.id !== 'intro' && m.id !== 'err')
                    .map((m) => ({ role: m.role, text: m.text }));

                // Placeholder shows the typing indicator until the reply lands.
                setMessages((prev) => [
                    ...prev,
                    { id: botMsgId, role: 'model', text: '', isStreaming: true },
                ]);

                // Runs server-side; the API key never reaches the browser.
                const { mentorChat } = await import('../services/geminiService');
                const replyText = await mentorChat(history, inputText);

                setMessages((prev) =>
                    prev.map((m) =>
                        m.id === botMsgId ? { ...m, text: replyText, isStreaming: false } : m
                    )
                );

                console.timeEnd('⏱️ [Mentor] Total Response Time');
            } catch (err) {
                console.error('[Mentor] Chat error:', err);
                setMessages((prev) => {
                    const filtered = prev.filter((m) => m.id !== botMsgId);
                    return [
                        ...filtered,
                        {
                            id: 'err',
                            role: 'model',
                            text:
                                getUsageLimitMessage(err) ??
                                "I'm having trouble right now. Please try again.",
                        },
                    ];
                });
            } finally {
                setIsTyping(false);
            }
        },
        [messages]
    );

    /**
     * Get conversation transcript for saving
     */
    const getTranscript = useCallback(() => {
        return messages
            .filter((m) => m.id !== 'intro' && m.id !== 'err')
            .map((m) => `${m.role === 'user' ? 'Me' : 'Mentor'}: ${m.text}`)
            .join('\n\n');
    }, [messages]);

    return {
        messages,
        isTyping,
        sendMessage,
        resetSession,
        initializeChat,
        getTranscript,
        setMessages,
    };
}

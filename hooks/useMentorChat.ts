/**
 * useMentorChat - Hook for text-based mentor chat
 *
 * Handles message state and dispatches turns to the mentorChat Cloud Function.
 * The current conversation is kept on this device (text only, last 50 messages) until
 * "New session", so leaving the Mentor view does not lose it.
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { auth } from '../services/firebaseConfig';
import { getUsageLimitMessage } from '../services/usageLimitMessage';
import { loadMentorChat, saveMentorChat, clearMentorChat } from '../services/unsavedWork';
import { reportFailure } from '../services/failureReport';

export interface ChatMessage {
    id: string;
    role: 'user' | 'model';
    text: string;
    isStreaming?: boolean;
}

const newId = (prefix = '') => `${prefix}${crypto.randomUUID()}`;

/** Error bubbles get an id starting with 'err-' so they can be told apart and kept out of history. */
export const isErrorMessage = (m: { id: string }) => m.id.startsWith('err-');

interface UseMentorChatOptions {
    authorName?: string;
}

export function useMentorChat({ authorName }: UseMentorChatOptions) {
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [isTyping, setIsTyping] = useState(false);
    const inFlightRef = useRef(false);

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
        const stored = messages.filter((m) => !isErrorMessage(m) && !m.isStreaming);
        if (stored.every((m) => m.id === 'intro')) clearMentorChat(uid);
        else saveMentorChat(uid, stored);
    }, [messages]);

    /**
     * Send a message and get streaming response
     */
    const sendMessage = useCallback(
        async (inputText: string) => {
            if (!inputText.trim() || inFlightRef.current) return;
            inFlightRef.current = true;

            const userMsg: ChatMessage = {
                id: newId(),
                role: 'user',
                text: inputText,
            };
            setMessages((prev) => [...prev, userMsg]);
            setIsTyping(true);
            const botMsgId = newId();

            try {
                // Prepare conversation history
                // handleMentorChat expects { role, text } and builds the parts itself.
                const history = messages
                    .filter((m) => m.id !== 'intro' && !isErrorMessage(m))
                    .map((m) => ({ role: m.role, text: m.text }));

                // Placeholder shows the typing indicator until the reply lands.
                setMessages((prev) => [
                    ...prev,
                    { id: botMsgId, role: 'model', text: '', isStreaming: true },
                ]);

                // Runs server-side; the API key never reaches the browser.
                // A failed call is reported by geminiService; only a failed load is reported here.
                const { mentorChat } = await import('../services/geminiService').catch(
                    (loadError: unknown) => {
                        reportFailure('Mentor', 'load', loadError);
                        throw loadError;
                    }
                );
                const replyText = await mentorChat(history, inputText);

                setMessages((prev) =>
                    prev.map((m) =>
                        m.id === botMsgId ? { ...m, text: replyText, isStreaming: false } : m
                    )
                );
            } catch (err) {
                console.error('[Mentor] Chat error:', err);
                setMessages((prev) => {
                    const filtered = prev.filter((m) => m.id !== botMsgId);
                    return [
                        ...filtered,
                        {
                            id: newId('err-'),
                            role: 'model',
                            text:
                                getUsageLimitMessage(err) ??
                                "I'm having trouble right now. Please try again.",
                        },
                    ];
                });
            } finally {
                inFlightRef.current = false;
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
            .filter((m) => m.id !== 'intro' && !isErrorMessage(m))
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

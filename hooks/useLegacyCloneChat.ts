/**
 * useLegacyCloneChat - Hook for Legacy Portal Digital Clone chat
 *
 * Manages message state and communicates with the public legacy API.
 */

import { useState, useCallback, useRef } from 'react';
import { sendLegacyChatMessage } from '../services/legacyService';

const newId = () => crypto.randomUUID();

export interface CloneChatMessage {
    id: string;
    role: 'user' | 'model';
    text: string;
    isStreaming?: boolean;
    error?: boolean; // Marks a failed response
}

export interface ChatError {
    message: string;
    lastUserMessage?: string; // The message that failed, for retry
    timestamp: number;
}

interface UseLegacyCloneChatOptions {
    accessKey: string;
    legacyKey: string;
    authorName: string;
    recipientName: string;
}

export function useLegacyCloneChat({
    accessKey,
    legacyKey,
    recipientName,
}: UseLegacyCloneChatOptions) {
    const [messages, setMessages] = useState<CloneChatMessage[]>([]);
    const [isTyping, setIsTyping] = useState(false);
    const [error, setError] = useState<ChatError | null>(null);
    const inFlightRef = useRef(false);

    /**
     * Initialize chat with greeting
     */
    const initializeChat = useCallback(() => {
        const introText = `Hello, ${recipientName}. It's so good to hear from you. What's on your mind?`;
        setMessages([
            {
                id: 'intro',
                role: 'model',
                text: introText,
            },
        ]);
    }, [recipientName]);

    /**
     * Send a message to the Clone
     */
    const sendMessage = useCallback(
        async (inputText: string, isRetry: boolean = false) => {
            if (!inputText.trim() || inFlightRef.current) return;
            inFlightRef.current = true;

            // Clear existing error state
            setError(null);

            // Remove any existing error messages when retrying
            if (isRetry) {
                setMessages((prev) => prev.filter((m) => !m.error));
            }

            // Add user message (unless retrying - message already exists)
            if (!isRetry) {
                const userMsg: CloneChatMessage = {
                    id: newId(),
                    role: 'user',
                    text: inputText,
                };
                setMessages((prev) => [...prev, userMsg]);
            }
            setIsTyping(true);

            const botMsgId = newId();

            try {
                // Prepare history (exclude intro and error messages)
                const history = messages
                    .filter((m) => m.id !== 'intro' && !m.error)
                    .map((m) => ({ role: m.role, text: m.text }));

                // Call API
                const response = await sendLegacyChatMessage(
                    accessKey,
                    legacyKey,
                    inputText,
                    history
                );

                // Add response message
                setMessages((prev) => [
                    ...prev.filter((m) => m.id !== botMsgId),
                    {
                        id: botMsgId,
                        role: 'model',
                        text: response,
                    },
                ]);
            } catch (err: any) {
                console.error('[Clone Chat] Error:', err);

                // Set detailed error with the message that failed
                setError({
                    message: err.message || 'Failed to get response',
                    lastUserMessage: inputText,
                    timestamp: Date.now(),
                });

                // Add error indicator message
                setMessages((prev) => [
                    ...prev.filter((m) => m.id !== botMsgId),
                    {
                        id: botMsgId,
                        role: 'model',
                        text: "I'm having trouble connecting right now.",
                        error: true,
                    },
                ]);
            } finally {
                inFlightRef.current = false;
                setIsTyping(false);
            }
        },
        [messages, accessKey, legacyKey]
    );

    /**
     * Retry the last failed message
     */
    const retryLastMessage = useCallback(async () => {
        if (!error?.lastUserMessage) return;
        await sendMessage(error.lastUserMessage, true);
    }, [error, sendMessage]);

    /**
     * Reset the chat
     */
    const resetChat = useCallback(() => {
        setMessages([]);
        setError(null);
        initializeChat();
    }, [initializeChat]);

    return {
        messages,
        isTyping,
        error,
        sendMessage,
        initializeChat,
        resetChat,
        retryLastMessage,
        clearError: () => setError(null),
        setMessages,
    };
}

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useMentorChat } from '../../hooks/useMentorChat';
import { MAX_STORED_MENTOR_MESSAGES, mentorChatKey } from '../../services/unsavedWork';

vi.mock('../../services/firebaseConfig', () => ({
    auth: { currentUser: { uid: 'u1' } },
}));

let store: Record<string, string>;

const mount = () => renderHook(() => useMentorChat({ authorName: 'Ann Lee' }));

describe('useMentorChat keeps the conversation', () => {
    beforeEach(() => {
        store = {};
        (localStorage.getItem as any).mockImplementation((k: string) => store[k] ?? null);
        (localStorage.setItem as any).mockImplementation((k: string, v: string) => {
            store[k] = v;
        });
        (localStorage.removeItem as any).mockImplementation((k: string) => {
            delete store[k];
        });
    });

    it('restores the conversation after a remount', () => {
        const first = mount();
        act(() => first.result.current.initializeChat());
        act(() =>
            first.result.current.setMessages((prev) => [
                ...prev,
                { id: '1', role: 'user', text: 'Hi there' },
                { id: '2', role: 'model', text: 'Hello back' },
            ])
        );
        first.unmount();

        const second = mount();
        act(() => second.result.current.initializeChat());
        expect(second.result.current.messages.map((m) => m.text)).toEqual([
            "Hello, Ann. What's on your mind?",
            'Hi there',
            'Hello back',
        ]);
    });

    it('shows the greeting when nothing was kept', () => {
        const { result } = mount();
        act(() => result.current.initializeChat());
        expect(result.current.messages).toHaveLength(1);
        expect(result.current.messages[0].id).toBe('intro');
        expect(store[mentorChatKey('u1')]).toBeUndefined();
    });

    it('New session clears the kept conversation', () => {
        const first = mount();
        act(() => first.result.current.initializeChat());
        act(() =>
            first.result.current.setMessages((prev) => [
                ...prev,
                { id: '1', role: 'user', text: 'Hi there' },
            ])
        );
        expect(store[mentorChatKey('u1')]).toBeDefined();

        act(() => first.result.current.resetSession());
        expect(store[mentorChatKey('u1')]).toBeUndefined();
        expect(first.result.current.messages).toHaveLength(1);
        first.unmount();

        const second = mount();
        act(() => second.result.current.initializeChat());
        expect(second.result.current.messages).toHaveLength(1);
        expect(second.result.current.messages[0].id).toBe('intro');
    });

    it('stores text only, at most the last 50 messages, without placeholders', () => {
        const { result } = mount();
        act(() => result.current.initializeChat());
        act(() =>
            result.current.setMessages(
                Array.from({ length: 60 }, (_, i) => ({
                    id: String(i),
                    role: i % 2 ? ('model' as const) : ('user' as const),
                    text: 'm' + i,
                }))
            )
        );
        act(() =>
            result.current.setMessages((prev) => [
                ...prev,
                { id: 'pending', role: 'model', text: '', isStreaming: true },
            ])
        );
        const saved = JSON.parse(store[mentorChatKey('u1')]);
        expect(saved).toHaveLength(MAX_STORED_MENTOR_MESSAGES);
        expect(saved[saved.length - 1].text).toBe('m59');
        expect(Object.keys(saved[0]).sort()).toEqual(['id', 'role', 'text']);
    });
});

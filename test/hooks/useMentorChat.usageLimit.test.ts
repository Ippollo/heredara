process.env.TZ = 'America/New_York';

import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ mentorChat: vi.fn() }));
vi.mock('../../services/firebaseConfig', () => ({ auth: { currentUser: { uid: 'u1' } } }));
vi.mock('../../services/geminiService', () => ({ mentorChat: mocks.mentorChat }));

import { useMentorChat } from '../../hooks/useMentorChat';

const mount = () => renderHook(() => useMentorChat({ authorName: 'Ann Lee' }));

describe('useMentorChat at a usage limit', () => {
    it('shows the limit message as the error reply', async () => {
        mocks.mentorChat.mockRejectedValue(
            Object.assign(new Error('server text'), {
                code: 'functions/resource-exhausted',
                details: {
                    group: 'mentor',
                    cap: 75,
                    period: 'day',
                    resetsAt: '2099-01-01T00:00:00.000Z',
                },
            })
        );
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { result } = mount();
        act(() => result.current.initializeChat());

        await act(async () => {
            await result.current.sendMessage('Hello');
        });

        const last = result.current.messages.at(-1)!;
        expect(last.id).toMatch(/^err-/);
        expect(last.text).toContain("You've reached today's limit for Mentor messages (75).");
        expect(last.text).toMatch(/It resets /);
        expect(last.text).not.toContain('having trouble');
    });

    it('keeps the generic line for other errors', async () => {
        mocks.mentorChat.mockRejectedValue(new Error('boom'));
        const { result } = mount();
        act(() => result.current.initializeChat());

        await act(async () => {
            await result.current.sendMessage('Hello');
        });

        expect(result.current.messages.at(-1)!.text).toBe(
            "I'm having trouble right now. Please try again."
        );
    });

    it('gives each error bubble a unique id and ignores a send while one is in flight', async () => {
        mocks.mentorChat.mockRejectedValue(new Error('boom'));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { result } = mount();
        act(() => result.current.initializeChat());

        await act(async () => {
            await result.current.sendMessage('One');
        });
        await act(async () => {
            await result.current.sendMessage('Two');
        });
        const ids = result.current.messages.map((m) => m.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.filter((id) => id.startsWith('err-'))).toHaveLength(2);
        expect(result.current.getTranscript()).not.toContain('having trouble');

        mocks.mentorChat.mockClear();
        let release!: (v: string) => void;
        mocks.mentorChat.mockReturnValue(new Promise<string>((r) => (release = r)));
        await act(async () => {
            void result.current.sendMessage('Three');
            void result.current.sendMessage('Four');
        });
        expect(mocks.mentorChat).toHaveBeenCalledTimes(1);
        await act(async () => release('ok'));
    });
});

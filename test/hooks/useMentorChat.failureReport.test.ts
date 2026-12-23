import { describe, it, expect, vi, type Mock } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import * as Sentry from '@sentry/react';
import { captured, reportsOf, SECRET } from '../utils/sentryCapture';

vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));
vi.mock('../../services/firebaseConfig', () => ({ auth: { currentUser: { uid: 'u1' } } }));
vi.mock('../../services/geminiService', () => {
    throw new Error('MARKER-journal-text');
});

import { useMentorChat } from '../../hooks/useMentorChat';

describe('useMentorChat failure reports', () => {
    it('reports once when the AI module does not load', async () => {
        const capture = Sentry.captureException as unknown as Mock;
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { result } = renderHook(() => useMentorChat({ authorName: 'Ann' }));
        act(() => result.current.initializeChat());

        await act(async () => {
            await result.current.sendMessage(SECRET);
        });

        expect(reportsOf(capture).map((r) => r.message)).toEqual(['Mentor failed: load (Error)']);
        expect(captured(capture)).not.toContain(SECRET);
        expect(result.current.messages.at(-1)!.text).toBe(
            "I'm having trouble right now. Please try again."
        );
    });
});

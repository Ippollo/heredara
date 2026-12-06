import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { BiographerResponse, JournalEntry } from '../../types';

const mocks = vi.hoisted(() => ({
    getCoreProfile: vi.fn(),
    getBiographerAnalysis: vi.fn(),
    setBiographerCache: vi.fn(),
}));

vi.mock('../../services/dbService', () => ({ getCoreProfile: mocks.getCoreProfile }));
vi.mock('../../services/geminiService', () => ({
    getBiographerAnalysis: mocks.getBiographerAnalysis,
}));

let journalState: { entries: JournalEntry[]; biographerCache: BiographerResponse | null };
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({ ...journalState, setBiographerCache: mocks.setBiographerCache }),
}));

import { usePromptSet } from '../../hooks/usePromptSet';

const entries = (n: number): JournalEntry[] =>
    Array.from({ length: n }, (_, i): JournalEntry => ({
        id: `e${i}`,
        createdAt: i,
        transcription: 'text',
        title: `T${i}`,
        mood: 'Calm',
        tags: [],
        insights: [],
        isProcessing: false,
    }));

describe('usePromptSet refresh', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        journalState = { entries: entries(6), biographerCache: null };
        mocks.getCoreProfile.mockResolvedValue(null);
    });

    it('reports a failed refresh and keeps the current prompts', async () => {
        mocks.getBiographerAnalysis.mockRejectedValue(new Error('Cloud Function returned error'));
        const { result } = renderHook(() => usePromptSet());
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        const before = result.current.prompts;

        await act(async () => {
            await result.current.refresh();
        });

        expect(result.current.refreshStatus).toBe('failed');
        expect(result.current.prompts).toBe(before);
        expect(mocks.setBiographerCache).not.toHaveBeenCalled();
    });

    it('goes back to idle and uses the new prompts after a good refresh', async () => {
        mocks.getBiographerAnalysis.mockResolvedValue({
            prompts: [{ id: 'ai-1', text: 'Where did you grow up?', category: 'biography' }],
            pillars: [],
        });
        const { result } = renderHook(() => usePromptSet());
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        await act(async () => {
            await result.current.refresh();
        });

        expect(result.current.refreshStatus).toBe('idle');
        expect(result.current.prompts.map((p) => p.id)).toEqual(['ai-1']);
        expect(mocks.setBiographerCache).toHaveBeenCalledTimes(1);
    });
});

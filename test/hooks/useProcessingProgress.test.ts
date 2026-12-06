import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useProcessingProgress } from '../../hooks/useProcessingProgress';

describe('useProcessingProgress', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('returns 100 progress when not processing (completion state)', () => {
        const { result } = renderHook(() => useProcessingProgress(undefined, false));

        // When isProcessing is false, hook treats it as "completed" → 100
        expect(result.current.progress).toBe(100);
        expect(result.current.message).toBe('');
    });

    it('resets progress to 0 after completion delay', () => {
        const { result } = renderHook(() => useProcessingProgress(undefined, false));

        // After the 1s reset timeout, progress goes back to 0
        act(() => {
            vi.advanceTimersByTime(1100);
        });

        expect(result.current.progress).toBe(0);
    });

    it('returns default message for saving stage (too fast for unique message)', () => {
        const { result } = renderHook(() => useProcessingProgress('saving', true));

        expect(result.current.message).toBe('Preserving your memory...');
    });

    it('returns correct message for analyzing stage', () => {
        const { result } = renderHook(() => useProcessingProgress('analyzing', true));

        expect(result.current.message).toBe('Listening to your story...');
    });

    it('returns default message for finalizing stage (too fast for unique message)', () => {
        const { result } = renderHook(() => useProcessingProgress('finalizing', true));

        expect(result.current.message).toBe('Preserving your memory...');
    });

    it('progress increases over time when processing', async () => {
        // Use real timers for this test since rAF needs real timing
        vi.useRealTimers();

        const { result } = renderHook(() => useProcessingProgress('analyzing', true));

        const initialProgress = result.current.progress;

        // Wait a short time for progress to advance
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 200));
        });

        expect(result.current.progress).toBeGreaterThan(initialProgress);

        // Restore fake timers for remaining tests
        vi.useFakeTimers();
    });

    it('jumps to 100 when processing completes', () => {
        type Stage = 'saving' | 'analyzing' | 'finalizing';
        const { result, rerender } = renderHook(
            ({ stage, processing }: { stage: Stage; processing: boolean }) =>
                useProcessingProgress(stage, processing),
            {
                initialProps: {
                    stage: 'analyzing' as Stage,
                    processing: true,
                },
            }
        );

        // Complete processing
        rerender({ stage: 'analyzing' as Stage, processing: false });

        expect(result.current.progress).toBe(100);
    });

    it('updates message when stage changes', () => {
        type Stage = 'saving' | 'analyzing' | 'finalizing';
        const { result, rerender } = renderHook(
            ({ stage, processing }: { stage: Stage; processing: boolean }) =>
                useProcessingProgress(stage, processing),
            {
                initialProps: {
                    stage: 'analyzing' as Stage,
                    processing: true,
                },
            }
        );

        expect(result.current.message).toBe('Listening to your story...');

        rerender({ stage: 'finalizing' as Stage, processing: true });

        expect(result.current.message).toBe('Preserving your memory...');
    });
});

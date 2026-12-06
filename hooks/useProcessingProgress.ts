import { useState, useEffect, useRef, useCallback } from 'react';
import { ProcessingStage } from '../types';

export const DEFAULT_PROCESSING_MESSAGE = 'Preserving your memory...';

const STAGE_MESSAGES: Partial<Record<ProcessingStage, string>> = {
    analyzing: 'Listening to your story...',
    reflecting: 'Reflecting on your words...',
};

/**
 * Minimum progress value each stage should start at.
 * This ensures the bar always jumps forward on stage transitions.
 */
const STAGE_MIN_PROGRESS: Record<ProcessingStage, number> = {
    saving: 0,
    analyzing: 10,
    reflecting: 60,
    finalizing: 85,
};

/**
 * Maximum progress value each stage can reach before the next stage.
 * The bar decelerates as it approaches this ceiling.
 */
const STAGE_MAX_PROGRESS: Record<ProcessingStage, number> = {
    saving: 10,
    analyzing: 85,
    reflecting: 90,
    finalizing: 95,
};

interface UseProcessingProgressResult {
    progress: number;
    message: string;
}

/** How long (ms) the bar takes to fill from min to max within a stage */
const FILL_DURATION = 15000;

/**
 * Hook that provides smooth, timed progress for upload processing.
 *
 * Uses requestAnimationFrame to continuously fill the progress bar,
 * decelerating as it approaches stage ceilings. Jumps forward on
 * stage transitions and completes instantly when processing finishes.
 */
export function useProcessingProgress(
    processingStage: ProcessingStage | undefined,
    isProcessing: boolean
): UseProcessingProgressResult {
    const [progress, setProgress] = useState(0);
    const rafRef = useRef<number | null>(null);
    const startTimeRef = useRef<number>(0);
    const startProgressRef = useRef<number>(0);

    const stage = processingStage || 'saving';
    const message = isProcessing ? STAGE_MESSAGES[stage] || DEFAULT_PROCESSING_MESSAGE : '';

    const animate = useCallback(() => {
        if (!isProcessing) return;

        const elapsed = Date.now() - startTimeRef.current;
        const stageMin = STAGE_MIN_PROGRESS[stage];
        const stageMax = STAGE_MAX_PROGRESS[stage];
        const range = stageMax - stageMin;

        // Ease-out: fast start, decelerates toward ceiling
        const t = Math.min(elapsed / FILL_DURATION, 1);
        const eased = 1 - Math.pow(1 - t, 3); // cubic ease-out

        const target = stageMin + range * eased;
        const newProgress = Math.max(startProgressRef.current, target);

        setProgress(newProgress);

        if (t < 1) {
            rafRef.current = requestAnimationFrame(animate);
        }
    }, [isProcessing, stage]);

    // Start/restart animation when stage changes
    useEffect(() => {
        if (!isProcessing) {
            // Processing complete — jump to 100
            setProgress(100);
            if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
            return;
        }

        // Jump to stage minimum if we're below it
        const stageMin = STAGE_MIN_PROGRESS[stage];
        setProgress((prev) => {
            const next = Math.max(prev, stageMin);
            startProgressRef.current = next;
            return next;
        });
        startTimeRef.current = Date.now();

        // Start animation loop
        rafRef.current = requestAnimationFrame(animate);

        return () => {
            if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };
    }, [isProcessing, stage, animate]);

    // Reset when processing starts fresh
    useEffect(() => {
        if (isProcessing) return;
        // After a brief delay, reset progress for next use
        const timeout = setTimeout(() => setProgress(0), 1000);
        return () => clearTimeout(timeout);
    }, [isProcessing]);

    return { progress, message };
}

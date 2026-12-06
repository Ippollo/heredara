import { describe, it, expect } from 'vitest';
import type { JournalEntry } from '../../types';
import { galleryKindsToTry, runWithConcurrency } from '../../services/utils/galleryLoader';

const base: JournalEntry = {
    id: 'e',
    createdAt: 1,
    transcription: '',
    title: 't',
    mood: 'Calm',
    tags: [],
    insights: [],
    isProcessing: false,
};

describe('galleryKindsToTry', () => {
    it('reads nothing when both flags are false', () => {
        expect(
            galleryKindsToTry({ ...base, hasSnapshot: false, hasGeneratedImage: false })
        ).toEqual([]);
    });

    it('tries only the kind whose flag is true', () => {
        expect(galleryKindsToTry({ ...base, hasSnapshot: true, hasGeneratedImage: false })).toEqual(
            ['snapshot']
        );
        expect(galleryKindsToTry({ ...base, hasSnapshot: false, hasGeneratedImage: true })).toEqual(
            ['art']
        );
    });

    it('skips an old entry whose flags are missing (getEntryImage needs the flag)', () => {
        expect(galleryKindsToTry(base)).toEqual([]);
    });

    it('treats an in-memory blob as present even if its flag is false', () => {
        const blob = new Blob(['x']);
        expect(
            galleryKindsToTry({
                ...base,
                hasSnapshot: false,
                hasGeneratedImage: false,
                snapshotBlob: blob,
            })
        ).toEqual(['snapshot']);
    });
});

describe('runWithConcurrency', () => {
    it('never runs more than the limit at once, and starts them in order', async () => {
        let running = 0;
        let peak = 0;
        const started: number[] = [];
        await runWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, async (n) => {
            started.push(n);
            running++;
            peak = Math.max(peak, running);
            await new Promise((r) => setTimeout(r, 5));
            running--;
        });
        expect(peak).toBe(4);
        expect(started).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });

    it('keeps going when one worker throws', async () => {
        const done: number[] = [];
        await runWithConcurrency([1, 2, 3, 4], 2, async (n) => {
            if (n === 2) throw new Error('boom');
            done.push(n);
        });
        expect(done.sort()).toEqual([1, 3, 4]);
    });

    it('stops starting new items once shouldStop is true', async () => {
        const done: number[] = [];
        await runWithConcurrency(
            [1, 2, 3, 4],
            1,
            async (n) => {
                done.push(n);
            },
            () => done.length >= 2
        );
        expect(done).toEqual([1, 2]);
    });
});

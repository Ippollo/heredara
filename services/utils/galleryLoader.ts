import type { JournalEntry } from '../../types';

export type GalleryImageKind = 'snapshot' | 'art';

/** How many images the gallery fetches at the same time. */
export const GALLERY_CONCURRENCY = 5;

/**
 * Which image kinds are worth loading for an entry, in the order to try them.
 *
 * - An image already held in memory counts as present.
 * - Otherwise only a flag set to true is worth a read. A missing flag (an old entry
 *   from before the flags) is skipped: getEntryImage only loads an image whose stored
 *   flag is true, so reading it would cost a Firestore read and return nothing.
 */
export const galleryKindsToTry = (entry: JournalEntry): GalleryImageKind[] => {
    const kinds: GalleryImageKind[] = [];
    if (entry.snapshotBlob || entry.hasSnapshot === true) kinds.push('snapshot');
    if (entry.generatedImageBlob || entry.hasGeneratedImage === true) kinds.push('art');
    return kinds;
};

/**
 * Runs `worker` over `items` with at most `limit` running at once, starting them in
 * list order. A worker that throws is skipped and does not stop the others.
 * `shouldStop` is checked before each start (e.g. the gallery was closed).
 */
export const runWithConcurrency = async <T>(
    items: readonly T[],
    limit: number,
    worker: (item: T) => Promise<void>,
    shouldStop: () => boolean = () => false
): Promise<void> => {
    let next = 0;
    const lane = async () => {
        while (next < items.length && !shouldStop()) {
            const item = items[next++];
            try {
                await worker(item);
            } catch {
                // One failed image must not block the rest.
            }
        }
    };
    const lanes = Math.max(1, Math.min(limit, items.length));
    await Promise.all(Array.from({ length: lanes }, lane));
};

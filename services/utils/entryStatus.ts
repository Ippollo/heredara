import type { JournalEntry } from '../../types';

/** An entry whose analysis (or final save) did not complete. */
export const isFailedEntry = (entry: JournalEntry): boolean => entry.processingStatus === 'failed';

/**
 * An entry with a real analysis result. Insights, mood stats and the core profile
 * use only these: not entries still processing, failed, or unreadable.
 */
export const isAnalyzedEntry = (entry: JournalEntry): boolean =>
    !entry.isProcessing && !isFailedEntry(entry) && !entry.unreadable;

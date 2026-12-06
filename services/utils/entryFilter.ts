import type { JournalEntry } from '../../types';

/**
 * Journal filter criteria. Kept as plain data so the visible list can always be
 * computed from the live entries (see applyFilters) instead of stored as a copy.
 */
export interface EntryFilter {
    /**
     * Text in the search box. Filters the list as the user types (keyword match on
     * title, transcript, summary and tags), except while an AI result is active.
     */
    query: string;
    mood: string | null;
    /** Exact tag, compared case-insensitively; null for all tags. */
    tag: string | null;
    /** Local 00:00:00.000 of the first day, as a timestamp (see startOfLocalDay). */
    dateStart: number | null;
    /** Local 23:59:59.999 of the last day, as a timestamp (see endOfLocalDay); inclusive. */
    dateEnd: number | null;
    /** Ids returned by the AI "Search Deeper" run; null when no AI search is active. */
    aiMatchedIds: string[] | null;
}

export const EMPTY_ENTRY_FILTER: EntryFilter = {
    query: '',
    mood: null,
    tag: null,
    dateStart: null,
    dateEnd: null,
    aiMatchedIds: null,
};

/** Parse "YYYY-MM-DD" (a date input value) into local year, month index and day; null if invalid. */
const parseLocalDate = (value: string): [number, number, number] | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return m ? [Number(m[1]), Number(m[2]) - 1, Number(m[3])] : null;
};

/** Local 00:00:00.000 of a "YYYY-MM-DD" day, as a timestamp; null if the value is not a date. */
export const startOfLocalDay = (value: string): number | null => {
    const p = parseLocalDate(value);
    return p ? new Date(p[0], p[1], p[2], 0, 0, 0, 0).getTime() : null;
};

/** Local 23:59:59.999 of a "YYYY-MM-DD" day, as a timestamp; null if the value is not a date. */
export const endOfLocalDay = (value: string): number | null => {
    const p = parseLocalDate(value);
    return p ? new Date(p[0], p[1], p[2], 23, 59, 59, 999).getTime() : null;
};

/** A timestamp as a local "YYYY-MM-DD" (the value a date input shows). */
export const formatLocalDate = (timestamp: number): string => {
    const d = new Date(timestamp);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Lowercase and strip diacritics, so "cafe" finds "Café". */
export const normalizeSearchText = (text: string): string =>
    text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

/** The words of a query (trimmed, normalized, split on whitespace); empty for a blank query. */
const queryWords = (query: string): string[] => {
    const normalized = normalizeSearchText(query.trim());
    return normalized ? normalized.split(/\s+/) : [];
};

/**
 * Normalized searchable text per entry, so typing does not renormalize every
 * transcript on each keystroke. Keyed by the entry object; the source fields are
 * stored with it so an entry edited in place is rebuilt rather than served stale.
 */
const haystackCache = new WeakMap<
    JournalEntry,
    { title: string; transcription: string; summary: string; tags: string[]; text: string }
>();

const haystackOf = (entry: JournalEntry): string => {
    const title = entry.title || '';
    const transcription = entry.transcription || '';
    const summary = entry.summary || '';
    const tags = entry.tags || [];
    const cached = haystackCache.get(entry);
    if (
        cached &&
        cached.title === title &&
        cached.transcription === transcription &&
        cached.summary === summary &&
        cached.tags === tags
    ) {
        return cached.text;
    }
    const text = normalizeSearchText([title, transcription, summary, ...tags].join('\n'));
    haystackCache.set(entry, { title, transcription, summary, tags, text });
    return text;
};

/** True when the filter narrows the list. */
export const isFilterActive = (filter: EntryFilter): boolean =>
    !!(
        filter.query.trim() ||
        filter.mood ||
        filter.tag ||
        filter.dateStart ||
        filter.dateEnd ||
        filter.aiMatchedIds
    );

/**
 * Pure: returns the entries that match the filter, in their original order.
 * While an AI result is active it decides the matches and the typed query is not
 * applied as well (AI matches need not contain the literal words).
 */
export const applyFilters = (entries: JournalEntry[], filter: EntryFilter): JournalEntry[] => {
    let filtered = [...entries];

    if (filter.aiMatchedIds) {
        const ids = new Set(filter.aiMatchedIds);
        filtered = filtered.filter((e) => ids.has(e.id));
    } else {
        const words = queryWords(filter.query);
        if (words.length > 0) {
            filtered = filtered.filter((e) => {
                const text = haystackOf(e);
                return words.every((w) => text.includes(w));
            });
        }
    }

    if (filter.mood) {
        filtered = filtered.filter((e) => e.mood === filter.mood);
    }

    if (filter.tag) {
        const tag = filter.tag.trim().toLowerCase();
        filtered = filtered.filter((e) =>
            (e.tags || []).some((t) => t.trim().toLowerCase() === tag)
        );
    }

    // dateStart is local 00:00 of the first day and dateEnd local 23:59:59.999 of the last,
    // so both ends are inclusive and a day is never 24 hours off across a clock change.
    if (filter.dateStart) {
        filtered = filtered.filter((e) => e.createdAt >= filter.dateStart!);
    }
    if (filter.dateEnd) {
        filtered = filtered.filter((e) => e.createdAt <= filter.dateEnd!);
    }

    return filtered;
};

import { describe, it, expect } from 'vitest';
import {
    applyFilters,
    isFilterActive,
    startOfLocalDay,
    endOfLocalDay,
    formatLocalDate,
    EMPTY_ENTRY_FILTER,
    type EntryFilter,
} from '../../services/utils/entryFilter';
import type { JournalEntry } from '../../types';

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-03-10T00:00:00Z').getTime();

const make = (id: string, mood: string, createdAt: number): JournalEntry => ({
    id,
    createdAt,
    transcription: `text ${id}`,
    title: `Title ${id}`,
    mood,
    tags: [],
    insights: [],
    isProcessing: false,
});

const entries = [
    make('a', 'Happy', T0),
    make('b', 'Sad', T0 + DAY),
    make('c', 'Happy', T0 + 2 * DAY),
    make('d', 'Calm', T0 + 3 * DAY),
];

const f = (over: Partial<EntryFilter>): EntryFilter => ({ ...EMPTY_ENTRY_FILTER, ...over });
const ids = (list: JournalEntry[]) => list.map((e) => e.id);

describe('applyFilters', () => {
    it('returns every entry (a copy) for an empty filter', () => {
        const result = applyFilters(entries, EMPTY_ENTRY_FILTER);
        expect(ids(result)).toEqual(['a', 'b', 'c', 'd']);
        expect(result).not.toBe(entries);
    });

    it('filters by mood', () => {
        expect(ids(applyFilters(entries, f({ mood: 'Happy' })))).toEqual(['a', 'c']);
        expect(applyFilters(entries, f({ mood: 'Angry' }))).toEqual([]);
    });

    it('filters by date start', () => {
        expect(ids(applyFilters(entries, f({ dateStart: T0 + 2 * DAY })))).toEqual(['c', 'd']);
    });

    it('filters by date range', () => {
        const result = applyFilters(entries, f({ dateStart: T0 + DAY, dateEnd: T0 + 2 * DAY }));
        expect(ids(result)).toEqual(['b', 'c']);
    });

    describe('local dates', () => {
        // Built with the local Date constructor, so they hold in any timezone
        const local = (day: number, h: number, min: number) =>
            new Date(2026, 2, day, h, min).getTime();
        const days = [
            make('before', 'Happy', local(9, 23, 55)),
            make('early', 'Happy', local(10, 0, 5)),
            make('evening', 'Happy', local(11, 21, 0)),
            make('next', 'Happy', local(12, 0, 30)),
        ];

        it('includes an entry at 21:00 on the end date and excludes 00:30 the next day', () => {
            const result = applyFilters(days, f({ dateEnd: endOfLocalDay('2026-03-11') }));
            expect(ids(result)).toEqual(['before', 'early', 'evening']);
        });

        it('includes an entry at 00:05 on the start date and excludes the day before', () => {
            const result = applyFilters(days, f({ dateStart: startOfLocalDay('2026-03-10') }));
            expect(ids(result)).toEqual(['early', 'evening', 'next']);
        });

        it('a single day as start and end keeps only that day', () => {
            const result = applyFilters(
                days,
                f({
                    dateStart: startOfLocalDay('2026-03-11'),
                    dateEnd: endOfLocalDay('2026-03-11'),
                })
            );
            expect(ids(result)).toEqual(['evening']);
        });

        it('start and end helpers give local midnight and the last millisecond', () => {
            const start = new Date(startOfLocalDay('2026-03-11')!);
            const end = new Date(endOfLocalDay('2026-03-11')!);
            expect([start.getFullYear(), start.getMonth(), start.getDate()]).toEqual([2026, 2, 11]);
            expect([start.getHours(), start.getMinutes(), start.getMilliseconds()]).toEqual([
                0, 0, 0,
            ]);
            expect([end.getDate(), end.getHours(), end.getMinutes(), end.getSeconds()]).toEqual([
                11, 23, 59, 59,
            ]);
            expect(end.getMilliseconds()).toBe(999);
            expect(startOfLocalDay('')).toBeNull();
            expect(endOfLocalDay('nope')).toBeNull();
        });

        it('formatLocalDate shows the local day, matching what was chosen', () => {
            expect(formatLocalDate(startOfLocalDay('2026-03-11')!)).toBe('2026-03-11');
            expect(formatLocalDate(endOfLocalDay('2026-03-11')!)).toBe('2026-03-11');
            expect(formatLocalDate(new Date(2026, 0, 2, 12).getTime())).toBe('2026-01-02');
        });
    });

    it('filters by AI matched ids', () => {
        expect(ids(applyFilters(entries, f({ aiMatchedIds: ['d', 'b', 'zzz'] })))).toEqual([
            'b',
            'd',
        ]);
        expect(applyFilters(entries, f({ aiMatchedIds: [] }))).toEqual([]);
    });

    it('combines AI ids with mood and dates', () => {
        const result = applyFilters(
            entries,
            f({ aiMatchedIds: ['a', 'b', 'c'], mood: 'Happy', dateStart: T0 + DAY })
        );
        expect(ids(result)).toEqual(['c']);
    });

    describe('keyword query', () => {
        const kw = [
            { ...make('t', 'Happy', T0), title: 'Garden Party', transcription: 'we ate cake' },
            { ...make('x', 'Sad', T0 + DAY), transcription: 'The Garden was quiet. Sunset.' },
            { ...make('g', 'Calm', T0 + 2 * DAY), tags: ['Family', 'Cafe'], summary: 'a trip' },
            { ...make('s', 'Happy', T0 + 3 * DAY), summary: 'Picnic by the lake' },
            { ...make('h', 'Happy', T0 + 4 * DAY), transcription: 'she said <b>word</b> twice' },
            { ...make('d', 'Happy', T0 + 5 * DAY), transcription: 'Un café con crème' },
        ];

        it('matches the title, transcript, tags and summary', () => {
            expect(ids(applyFilters(kw, f({ query: 'party' })))).toEqual(['t']);
            expect(ids(applyFilters(kw, f({ query: 'quiet' })))).toEqual(['x']);
            expect(ids(applyFilters(kw, f({ query: 'family' })))).toEqual(['g']);
            expect(ids(applyFilters(kw, f({ query: 'picnic' })))).toEqual(['s']);
        });

        it('ignores case and surrounding spaces', () => {
            expect(ids(applyFilters(kw, f({ query: '  GARDEN ' })))).toEqual(['t', 'x']);
        });

        it('requires every word, in any field', () => {
            // "garden" is in t's title and x's transcript; "cake" only in t's transcript
            expect(ids(applyFilters(kw, f({ query: 'garden cake' })))).toEqual(['t']);
            // words spread over title and transcript of one entry
            expect(ids(applyFilters(kw, f({ query: 'party   cake' })))).toEqual(['t']);
            // words spread over tags and summary
            expect(ids(applyFilters(kw, f({ query: 'family trip' })))).toEqual(['g']);
            expect(applyFilters(kw, f({ query: 'garden lake' }))).toEqual([]);
        });

        it('ignores diacritics in both directions', () => {
            expect(ids(applyFilters(kw, f({ query: 'cafe creme' })))).toEqual(['d']);
            expect(ids(applyFilters(kw, f({ query: 'café' })))).toEqual(['g', 'd']);
        });

        it('finds a word inside literal HTML in old entries without changing them', () => {
            expect(ids(applyFilters(kw, f({ query: 'word' })))).toEqual(['h']);
            expect(kw[4].transcription).toBe('she said <b>word</b> twice');
        });

        it('treats an empty or blank query as no filter', () => {
            expect(applyFilters(kw, f({ query: '' }))).toHaveLength(kw.length);
            expect(applyFilters(kw, f({ query: '   ' }))).toHaveLength(kw.length);
        });

        it('sees an entry edited in place', () => {
            const e = { ...make('m', 'Happy', T0), transcription: 'alpha' };
            expect(applyFilters([e], f({ query: 'alpha' }))).toHaveLength(1);
            e.transcription = 'beta';
            expect(applyFilters([e], f({ query: 'alpha' }))).toHaveLength(0);
            expect(applyFilters([e], f({ query: 'beta' }))).toHaveLength(1);
        });

        it('combines with mood, tag and dates', () => {
            expect(ids(applyFilters(kw, f({ query: 'garden', mood: 'Sad' })))).toEqual(['x']);
            expect(ids(applyFilters(kw, f({ query: 'garden', dateStart: T0 + DAY })))).toEqual([
                'x',
            ]);
            expect(applyFilters(kw, f({ query: 'garden', tag: 'family' }))).toEqual([]);
            expect(ids(applyFilters(kw, f({ query: 'trip', tag: 'FAMILY' })))).toEqual(['g']);
        });

        it('lets AI ids take precedence over the query', () => {
            // "b" has no "zebra" anywhere, but the AI chose it, so it stays
            const result = applyFilters(entries, f({ query: 'zebra', aiMatchedIds: ['b'] }));
            expect(ids(result)).toEqual(['b']);
        });
    });

    describe('tag filter', () => {
        const tagged = [
            { ...make('a', 'Happy', T0), tags: ['Family', 'Beach'] },
            { ...make('b', 'Sad', T0 + DAY), tags: ['work'] },
            { ...make('c', 'Happy', T0 + 2 * DAY), tags: ['family'] },
            { ...make('d', 'Calm', T0 + 3 * DAY), tags: ['family tree'] },
        ];

        it('matches the whole tag, case-insensitively', () => {
            expect(ids(applyFilters(tagged, f({ tag: 'FAMILY' })))).toEqual(['a', 'c']);
            expect(ids(applyFilters(tagged, f({ tag: 'family tree' })))).toEqual(['d']);
            expect(applyFilters(tagged, f({ tag: 'fam' }))).toEqual([]);
        });

        it('combines with mood and dates', () => {
            expect(ids(applyFilters(tagged, f({ tag: 'family', mood: 'Happy' })))).toEqual([
                'a',
                'c',
            ]);
            expect(ids(applyFilters(tagged, f({ tag: 'family', dateStart: T0 + DAY })))).toEqual([
                'c',
            ]);
        });

        it('also narrows an AI result', () => {
            const result = applyFilters(tagged, f({ tag: 'family', aiMatchedIds: ['a', 'b'] }));
            expect(ids(result)).toEqual(['a']);
        });
    });

    it('does not change the input', () => {
        const copy = [...entries];
        applyFilters(entries, f({ mood: 'Happy' }));
        expect(entries).toEqual(copy);
    });
});

describe('isFilterActive', () => {
    it('is false for the empty filter and for a blank query', () => {
        expect(isFilterActive(EMPTY_ENTRY_FILTER)).toBe(false);
        expect(isFilterActive(f({ query: '   ' }))).toBe(false);
    });

    it('is true for a query, a tag, mood, dates or AI ids (even an empty AI result)', () => {
        expect(isFilterActive(f({ query: ' hello ' }))).toBe(true);
        expect(isFilterActive(f({ tag: 'family' }))).toBe(true);
        expect(isFilterActive(f({ mood: 'Sad' }))).toBe(true);
        expect(isFilterActive(f({ dateStart: T0 }))).toBe(true);
        expect(isFilterActive(f({ dateEnd: T0 }))).toBe(true);
        expect(isFilterActive(f({ aiMatchedIds: [] }))).toBe(true);
    });
});

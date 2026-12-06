import React, { useState, useMemo } from 'react';
import { JournalEntry } from '../types';
import { Search, Sparkles, Calendar, X, Loader2 } from 'lucide-react';
import { semanticSearch } from '../services/geminiService';
import { getUsageLimitMessage } from '../services/usageLimitMessage';
import {
    EMPTY_ENTRY_FILTER,
    endOfLocalDay,
    formatLocalDate,
    startOfLocalDay,
    type EntryFilter,
} from '../services/utils/entryFilter';

const MOOD_PILL_COUNT = 6;

interface FilterBarProps {
    entries: JournalEntry[];
    filter: EntryFilter;
    onFilterChange: (filter: EntryFilter) => void;
}

const FilterBar: React.FC<FilterBarProps> = ({ entries, filter: localFilter, onFilterChange }) => {
    const [isSearchingAI, setIsSearchingAI] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const aiMatchedIds = localFilter.aiMatchedIds;

    // Moods by use, most used first (ties alphabetical). The top ones get a pill, the rest a dropdown.
    const { moodPills, moreMoods } = useMemo(() => {
        const counts = new Map<string, number>();
        entries.forEach((e) => {
            if (e.mood && e.mood !== 'Locked') {
                counts.set(e.mood, (counts.get(e.mood) || 0) + 1);
            }
        });
        const sorted = Array.from(counts, ([mood, count]) => ({ mood, count }));
        sorted.sort((a, b) => b.count - a.count || a.mood.localeCompare(b.mood));
        return {
            moodPills: sorted.slice(0, MOOD_PILL_COUNT).map((m) => m.mood),
            moreMoods: sorted.slice(MOOD_PILL_COUNT),
        };
    }, [entries]);
    const selectedMoreMood = moreMoods.some((m) => m.mood === localFilter.mood)
        ? localFilter.mood
        : null;

    // Tags in the current entries, most used first, case-insensitive (value is the lowercase key)
    const tagOptions = useMemo(() => {
        const counts = new Map<string, { label: string; count: number }>();
        entries.forEach((e) => {
            const seen = new Set<string>();
            (e.tags || []).forEach((t) => {
                const label = t.trim();
                const key = label.toLowerCase();
                if (!key || seen.has(key)) return; // count an entry once per tag
                seen.add(key);
                const found = counts.get(key);
                if (found) found.count++;
                else counts.set(key, { label, count: 1 });
            });
        });
        const options = Array.from(counts, ([value, v]) => ({ value, ...v }));
        options.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
        // Keep a selected tag visible even if no entry has it any more
        const current = localFilter.tag?.trim().toLowerCase();
        if (current && !counts.has(current)) {
            options.push({ value: current, label: localFilter.tag!.trim(), count: 0 });
        }
        return options;
    }, [entries, localFilter.tag]);

    const handleLocalFilterChange = (updates: Partial<EntryFilter>) => {
        // Editing the query, or changing mood, tag or dates, clears the AI result and goes
        // back to instant keyword filtering.
        const clearsAI =
            'query' in updates ||
            'mood' in updates ||
            'tag' in updates ||
            'dateStart' in updates ||
            'dateEnd' in updates;
        if (clearsAI) setSearchError(null);
        onFilterChange({ ...localFilter, ...updates, ...(clearsAI ? { aiMatchedIds: null } : {}) });
    };

    const handleSemanticSearch = async () => {
        if (!localFilter.query.trim() || isSearchingAI) return;

        setIsSearchingAI(true);
        setSearchError(null);
        try {
            const entrySummaries = entries.map((e) => ({
                id: e.id,
                title: e.title,
                summary: e.summary || '',
                mood: e.mood,
            }));
            const matchedIds = await semanticSearch(localFilter.query, entrySummaries);
            onFilterChange({ ...localFilter, aiMatchedIds: matchedIds });
        } catch (error) {
            // The query is not logged. The keyword filter keeps working.
            console.error('Semantic search failed:', error instanceof Error ? error.message : '');
            setSearchError(
                getUsageLimitMessage(error) ??
                    "Couldn't search by meaning just now. Matching words still works."
            );
        } finally {
            setIsSearchingAI(false);
        }
    };

    const clearFilters = () => {
        setSearchError(null);
        onFilterChange(EMPTY_ENTRY_FILTER);
    };

    const hasActiveFilters =
        localFilter.query ||
        localFilter.mood ||
        localFilter.tag ||
        localFilter.dateStart ||
        localFilter.dateEnd ||
        aiMatchedIds;

    return (
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl border border-paper-200 p-4 mb-6 shadow-sm animate-in fade-in slide-in-from-top-2">
            {/* Mood Pills */}
            <div className="flex flex-wrap gap-2 mb-4">
                <button
                    onClick={() => handleLocalFilterChange({ mood: null })}
                    className={`px-3 py-1.5 text-xs font-bold rounded-full transition-all ${
                        !localFilter.mood
                            ? 'bg-brand-600 text-white shadow-md'
                            : 'bg-paper-100 text-brand-600 hover:bg-paper-200'
                    }`}
                >
                    All
                </button>
                {moodPills.map((mood) => (
                    <button
                        key={mood}
                        onClick={() =>
                            handleLocalFilterChange({
                                mood: localFilter.mood === mood ? null : mood,
                            })
                        }
                        className={`px-3 py-1.5 text-xs font-bold rounded-full transition-all ${
                            localFilter.mood === mood
                                ? 'bg-brand-600 text-white shadow-md'
                                : 'bg-paper-100 text-brand-600 hover:bg-paper-200'
                        }`}
                    >
                        {mood}
                    </button>
                ))}
                {moreMoods.length > 0 && (
                    <select
                        value={selectedMoreMood ?? ''}
                        onChange={(e) => handleLocalFilterChange({ mood: e.target.value || null })}
                        aria-label="Filter by another mood"
                        title="More moods"
                        className={`max-w-[9rem] px-3 py-1.5 text-xs font-bold rounded-full border-0 focus:outline-none focus:ring-2 focus:ring-brand-200 transition-all ${
                            selectedMoreMood
                                ? 'bg-brand-600 text-white shadow-md'
                                : 'bg-paper-100 text-brand-600 hover:bg-paper-200'
                        }`}
                    >
                        <option value="">More moods</option>
                        {moreMoods.map((m) => (
                            <option key={m.mood} value={m.mood}>
                                {m.mood} ({m.count})
                            </option>
                        ))}
                    </select>
                )}
                {tagOptions.length > 0 && (
                    <select
                        value={localFilter.tag?.trim().toLowerCase() ?? ''}
                        onChange={(e) => handleLocalFilterChange({ tag: e.target.value || null })}
                        aria-label="Filter by tag"
                        title="Filter by tag"
                        className={`ml-auto max-w-[9rem] px-3 py-1.5 text-xs font-bold rounded-full border-0 focus:outline-none focus:ring-2 focus:ring-brand-200 transition-all ${
                            localFilter.tag
                                ? 'bg-brand-600 text-white shadow-md'
                                : 'bg-paper-100 text-brand-600 hover:bg-paper-200'
                        }`}
                    >
                        <option value="">All tags</option>
                        {tagOptions.map((t) => (
                            <option key={t.value} value={t.value}>
                                {t.label} ({t.count})
                            </option>
                        ))}
                    </select>
                )}
            </div>

            {/* Search Row */}
            <div className="flex gap-2 items-center">
                {/* Search Input */}
                <div className="flex-1 relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-brand-300" />
                    <input
                        type="text"
                        value={localFilter.query}
                        onChange={(e) => handleLocalFilterChange({ query: e.target.value })}
                        placeholder="Search your memories..."
                        className="w-full pl-10 pr-4 py-2.5 bg-paper-50 border border-paper-200 rounded-xl text-sm text-brand-800 placeholder:text-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-200 focus:border-brand-300 transition-all"
                    />
                </div>

                {/* Date Picker (simplified) */}
                <div className="flex items-center gap-1 bg-paper-50 border border-paper-200 rounded-xl px-2">
                    <Calendar className="w-4 h-4 text-brand-300" />
                    <input
                        type="date"
                        value={localFilter.dateStart ? formatLocalDate(localFilter.dateStart) : ''}
                        onChange={(e) =>
                            handleLocalFilterChange({ dateStart: startOfLocalDay(e.target.value) })
                        }
                        className="py-2 px-1 text-xs bg-transparent text-brand-600 focus:outline-none w-[100px]"
                        title="Start date"
                    />
                    <span className="text-brand-300 text-xs">–</span>
                    <input
                        type="date"
                        value={localFilter.dateEnd ? formatLocalDate(localFilter.dateEnd) : ''}
                        onChange={(e) =>
                            handleLocalFilterChange({ dateEnd: endOfLocalDay(e.target.value) })
                        }
                        className="py-2 px-1 text-xs bg-transparent text-brand-600 focus:outline-none w-[100px]"
                        title="End date"
                    />
                </div>

                {/* Search Deeper Button */}
                <button
                    onClick={handleSemanticSearch}
                    disabled={!localFilter.query.trim() || isSearchingAI}
                    className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm transition-all ${
                        localFilter.query.trim() && !isSearchingAI
                            ? 'bg-linear-to-r from-brand-600 to-brand-700 text-white shadow-md hover:shadow-lg hover:scale-[1.02] active:scale-[0.98]'
                            : 'bg-paper-100 text-brand-600 cursor-not-allowed'
                    }`}
                    title="Search with AI for deeper meaning"
                >
                    {isSearchingAI ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                        <Sparkles className="w-4 h-4" />
                    )}
                    <span className="hidden sm:inline">Search Deeper</span>
                </button>

                {/* Clear Button */}
                {hasActiveFilters && (
                    <button
                        aria-label="Clear all filters"
                        onClick={clearFilters}
                        className="p-2.5 text-brand-600 hover:text-brand-800 hover:bg-paper-100 rounded-xl transition-colors"
                        title="Clear all filters"
                    >
                        <X className="w-4 h-4" />
                    </button>
                )}
            </div>

            {searchError && (
                <p role="alert" className="mt-2 text-xs text-red-600">
                    {searchError}
                </p>
            )}

            {/* Typing already filters; the button adds a search by meaning */}
            {!aiMatchedIds && localFilter.query.trim() && (
                <p className="mt-2 text-xs text-brand-600">
                    Matching words in your entries. Search Deeper also finds related memories by
                    meaning.
                </p>
            )}

            {/* AI Search Active Indicator */}
            {aiMatchedIds && (
                <div className="mt-3 flex items-center gap-2 text-xs text-brand-600">
                    <Sparkles className="w-3 h-3 text-brand-400" />
                    <span>
                        Found <strong>{aiMatchedIds.length}</strong> memories matching "
                        {localFilter.query}" by meaning
                    </span>
                </div>
            )}
        </div>
    );
};

export default FilterBar;

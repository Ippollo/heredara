/**
 * PromptPicker - Choose a prompt for the recorder on the Record screen.
 *
 * A bottom sheet on a phone and a centred panel on desktop. At the top, the five
 * life pillars with their progress act as filters; below, a plain list of prompts.
 * "New prompts" asks the AI (see usePromptSet); opening the picker never does.
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BookOpenCheck, CheckCircle2, RefreshCw, X } from 'lucide-react';
import type { LifePillar, PillarStatus, Prompt } from '../types';
import { usePromptSet } from '../hooks/usePromptSet';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useSlowNotice } from '../hooks/useSlowNotice';
import {
    LEGACY_FILTER_ID,
    LEGACY_TRAINING_PROMPTS,
    MIN_ENTRIES_FOR_AI_PROMPTS,
} from '../services/promptCatalog';

/**
 * One chip in the filter row: the five pillars, plus the Legacy training category.
 * Another source of prompts adds its prompts to the list and one more filter here.
 */
export interface PromptFilter {
    id: string;
    label: string;
    /** Shown as a progress bar; pillars have one, other categories need not. */
    status?: PillarStatus;
    matches: (prompt: Prompt) => boolean;
}

export const pillarFilters = (pillars: LifePillar[]): PromptFilter[] =>
    pillars.map((pillar) => ({
        id: pillar.id,
        label: pillar.label,
        status: pillar.status,
        matches: (prompt) => prompt.pillarId === pillar.id,
    }));

export const legacyFilter: PromptFilter = {
    id: LEGACY_FILTER_ID,
    label: 'Legacy',
    matches: (prompt) => prompt.category === 'legacy',
};

const STATUS_TEXT: Record<PillarStatus, string> = {
    empty: 'Not started',
    partial: 'Some stories',
    strong: 'Well covered',
};

const STATUS_BAR: Record<PillarStatus, string> = {
    empty: 'w-0',
    partial: 'w-1/2 bg-brand-300',
    strong: 'w-full bg-brand-500',
};

const getCategoryColor = (category: string) => {
    switch (category) {
        case 'intention':
            return 'bg-rose-100 text-rose-800 border-rose-200';
        case 'challenge':
            return 'bg-orange-100 text-orange-800 border-orange-200';
        case 'reflection':
            return 'bg-slate-100 text-slate-700 border-slate-200';
        case 'gratitude':
            return 'bg-emerald-100 text-emerald-800 border-emerald-200';
        case 'insight':
            return 'bg-teal-100 text-teal-800 border-teal-200';
        case 'legacy':
            return 'bg-amber-100 text-amber-800 border-amber-200';
        case 'biography':
            return 'bg-brand-100 text-brand-700 border-brand-200';
        default:
            return 'bg-stone-50 text-stone-500 border-stone-200';
    }
};

interface PromptPickerProps {
    /** The prompt already in the recorder, marked in the list. */
    selectedPromptId?: string | null;
    /** Called with the chosen prompt; the parent closes the picker. */
    onPick: (prompt: Prompt) => void;
    onClose: () => void;
}

const PromptPicker: React.FC<PromptPickerProps> = ({ selectedPromptId, onPick, onClose }) => {
    const {
        prompts: pillarPrompts,
        pillars,
        isLoading,
        refresh,
        refreshStatus,
        refreshError,
        canRefresh,
        entriesNeeded,
    } = usePromptSet();
    const [activeFilterId, setActiveFilterId] = useState<string | null>(null);
    const titleId = useId();
    const panelRef = useRef<HTMLDivElement>(null);

    // Legacy training prompts show only under their own chip, not in the full list.
    const allPrompts = useMemo(
        () => [...pillarPrompts, ...LEGACY_TRAINING_PROMPTS],
        [pillarPrompts]
    );
    const filters = useMemo(() => [...pillarFilters(pillars), legacyFilter], [pillars]);
    const activeFilter = filters.find((f) => f.id === activeFilterId) ?? null;
    const visiblePrompts = activeFilter ? allPrompts.filter(activeFilter.matches) : pillarPrompts;
    const isRefreshing = refreshStatus === 'refreshing';
    const isSlow = useSlowNotice(isRefreshing);

    // Escape closes; Tab stays inside the sheet; focus goes back to the opener on close.
    useFocusTrap(panelRef, { onEscape: onClose });

    // The page behind stops scrolling while the sheet is open. The sheet itself takes
    // focus (declared after the trap, so the trap has already noted the opener).
    useEffect(() => {
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        panelRef.current?.focus();
        return () => {
            document.body.style.overflow = previousOverflow;
        };
    }, []);

    const statusMessage = isRefreshing
        ? isSlow
            ? 'Still working. This one is taking a while.'
            : 'Finding new prompts for you…'
        : refreshStatus === 'failed'
          ? (refreshError ?? "Couldn't load new prompts. These are the ones you had.")
          : !canRefresh
            ? `New AI prompts unlock after ${MIN_ENTRIES_FOR_AI_PROMPTS} entries: ${entriesNeeded} more to go.`
            : null;

    return (
        <div className="fixed inset-0 z-80 flex items-end md:items-center justify-center md:p-6">
            <div
                className="absolute inset-0 bg-brand-900/40 backdrop-blur-sm animate-in fade-in duration-200"
                onClick={onClose}
                data-testid="prompt-picker-backdrop"
                aria-hidden="true"
            />

            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                className="relative w-full md:max-w-xl max-h-[85dvh] md:max-h-[80vh] flex flex-col bg-white rounded-t-3xl md:rounded-3xl shadow-2xl border border-brand-100 outline-none pb-[env(safe-area-inset-bottom)] animate-in fade-in slide-in-from-bottom-8 duration-300"
            >
                {/* Grab handle (phone) */}
                <div className="md:hidden flex justify-center pt-3" aria-hidden="true">
                    <span className="w-10 h-1.5 rounded-full bg-brand-100" />
                </div>

                {/* Header */}
                <div className="shrink-0 flex items-start justify-between gap-3 px-5 md:px-6 pt-3 md:pt-6">
                    <div className="min-w-0">
                        <h2
                            id={titleId}
                            className="font-serif text-2xl font-bold text-brand-900 leading-tight"
                        >
                            Prompts
                        </h2>
                        <p className="text-xs font-bold uppercase tracking-widest text-brand-600 mt-1">
                            Pick one to answer
                        </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                        <button
                            type="button"
                            onClick={refresh}
                            disabled={!canRefresh || isRefreshing}
                            className="min-h-11 px-3 rounded-xl flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-brand-600 hover:bg-brand-50 transition-colors disabled:text-brand-300 disabled:hover:bg-transparent disabled:cursor-not-allowed"
                        >
                            <RefreshCw
                                className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`}
                                aria-hidden="true"
                            />
                            New prompts
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close prompts"
                            className="w-11 h-11 rounded-xl flex items-center justify-center text-brand-400 hover:text-brand-700 hover:bg-brand-50 transition-colors"
                        >
                            <X className="w-5 h-5" aria-hidden="true" />
                        </button>
                    </div>
                </div>

                <p
                    role="status"
                    className={`shrink-0 px-5 md:px-6 text-sm leading-snug ${
                        refreshStatus === 'failed' ? 'text-amber-700' : 'text-brand-600'
                    } ${statusMessage ? 'mt-2' : 'sr-only'}`}
                >
                    {statusMessage}
                </p>

                {/* Life pillars: progress, and a filter for the list */}
                <div
                    role="group"
                    aria-label="Prompt categories"
                    className="shrink-0 flex gap-2 overflow-x-auto scrollbar-hide px-5 md:px-6 py-4"
                >
                    {filters.map((filter) => {
                        const isActive = filter.id === activeFilterId;
                        return (
                            <button
                                key={filter.id}
                                type="button"
                                aria-pressed={isActive}
                                onClick={() => setActiveFilterId(isActive ? null : filter.id)}
                                className={`flex-[1_0_auto] min-h-11 px-3 py-2 rounded-xl border-2 flex flex-col items-center justify-center gap-1.5 transition-colors ${
                                    isActive
                                        ? 'bg-brand-50 border-brand-500 text-brand-900'
                                        : 'bg-white border-brand-100 text-brand-600 hover:border-brand-300'
                                }`}
                            >
                                <span className="text-xs font-bold whitespace-nowrap">
                                    {filter.label}
                                </span>
                                {filter.status && (
                                    <>
                                        <span
                                            className="w-full h-1 rounded-full bg-brand-100 overflow-hidden"
                                            aria-hidden="true"
                                        >
                                            <span
                                                className={`block h-full rounded-full ${STATUS_BAR[filter.status]}`}
                                            />
                                        </span>
                                        <span className="sr-only">
                                            , {STATUS_TEXT[filter.status]}
                                        </span>
                                    </>
                                )}
                            </button>
                        );
                    })}
                </div>

                {/* Prompt list: scrolls inside the sheet */}
                <div
                    className={`flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 md:px-6 pb-6 transition-opacity ${
                        isRefreshing ? 'opacity-60' : ''
                    }`}
                    aria-busy={isLoading || isRefreshing}
                >
                    {isLoading ? (
                        <p className="py-8 text-center text-sm text-brand-600">Loading prompts…</p>
                    ) : visiblePrompts.length === 0 ? (
                        <p className="py-8 text-center text-sm text-brand-600">
                            No prompts for {activeFilter?.label ?? 'this'} right now.
                            {canRefresh ? ' Try New prompts for more.' : ''}
                        </p>
                    ) : (
                        <ul className="space-y-3" aria-label="Prompts">
                            {visiblePrompts.map((prompt, index) => {
                                const isSelected =
                                    !!selectedPromptId && prompt.id === selectedPromptId;
                                return (
                                    <li key={`${prompt.id}-${index}`}>
                                        <button
                                            type="button"
                                            onClick={() => onPick(prompt)}
                                            aria-current={isSelected ? 'true' : undefined}
                                            className={`w-full min-h-11 text-left p-4 rounded-xl border-2 transition-colors relative shadow-sm ${
                                                isSelected
                                                    ? 'bg-brand-50 border-brand-500'
                                                    : prompt.gapIdentified
                                                      ? 'bg-white border-brand-200 hover:border-brand-400'
                                                      : 'bg-white border-brand-100 hover:border-brand-300 hover:bg-brand-50/50'
                                            }`}
                                        >
                                            {prompt.gapIdentified && (
                                                <span className="flex items-center gap-2 mb-2">
                                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 uppercase tracking-wide border border-slate-200">
                                                        <BookOpenCheck
                                                            className="w-3 h-3 mr-1"
                                                            aria-hidden="true"
                                                        />
                                                        {prompt.gapIdentified}
                                                    </span>
                                                </span>
                                            )}

                                            <span
                                                className={`block font-serif text-base leading-relaxed pr-6 ${
                                                    isSelected
                                                        ? 'text-brand-900 font-medium'
                                                        : 'text-brand-700'
                                                }`}
                                            >
                                                &ldquo;{prompt.text.replace(/\*+/g, '')}&rdquo;
                                            </span>

                                            {!prompt.gapIdentified && (
                                                <span
                                                    className={`mt-2 inline-block text-[10px] px-2 py-0.5 rounded border font-bold uppercase tracking-wider ${getCategoryColor(
                                                        prompt.category
                                                    )}`}
                                                >
                                                    {prompt.category}
                                                </span>
                                            )}

                                            {isSelected && (
                                                <span className="absolute top-3 right-3 text-brand-500">
                                                    <CheckCircle2
                                                        className="w-4 h-4"
                                                        aria-hidden="true"
                                                    />
                                                    <span className="sr-only">In the recorder</span>
                                                </span>
                                            )}
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </div>
            </div>
        </div>
    );
};

export default PromptPicker;

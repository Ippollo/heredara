/**
 * usePromptSet - The prompts and life pillars the prompt picker shows.
 *
 * Opening uses what is already known, in this order: the AI response cached in
 * JournalContext (biographerCache), else the saved core profile (one Firestore read),
 * else the built-in prompts. The AI is only asked from `refresh()`, which needs at
 * least MIN_ENTRIES_FOR_AI_PROMPTS analysed entries. A failed refresh keeps the list.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useJournal } from '../contexts/JournalContext';
import { getCoreProfile } from '../services/dbService';
import { isAnalyzedEntry } from '../services/utils';
import { getUsageLimitMessage } from '../services/usageLimitMessage';
import {
    MIN_ENTRIES_FOR_AI_PROMPTS,
    STATIC_PROMPT_SET,
    fromBiographerResponse,
    fromCoreProfile,
    type PromptSet,
} from '../services/promptCatalog';

export type PromptRefreshStatus = 'idle' | 'refreshing' | 'failed';

export function usePromptSet() {
    const { entries, biographerCache, setBiographerCache } = useJournal();
    const cachedSet = useMemo(() => fromBiographerResponse(biographerCache), [biographerCache]);

    const [promptSet, setPromptSet] = useState<PromptSet>(cachedSet ?? STATIC_PROMPT_SET);
    // True while the saved profile is read (only when nothing is cached).
    const [isLoading, setIsLoading] = useState(!cachedSet);
    const [refreshStatus, setRefreshStatus] = useState<PromptRefreshStatus>('idle');
    // The usage-limit message, when that is why the last refresh failed.
    const [refreshError, setRefreshError] = useState<string | null>(null);

    const mountedRef = useRef(true);
    const refreshingRef = useRef(false);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    // 1. A cached AI response wins, also when it arrives later.
    useEffect(() => {
        if (cachedSet) {
            setPromptSet(cachedSet);
            setIsLoading(false);
        }
    }, [cachedSet]);

    // 2. Nothing cached: read the saved core profile once; fall back to the built-in set.
    const hadCacheOnOpen = useRef(!!cachedSet);
    useEffect(() => {
        if (hadCacheOnOpen.current) return;
        let cancelled = false;
        getCoreProfile()
            .then((profile) => {
                if (cancelled) return;
                // A refresh that finished first is newer than the profile.
                setPromptSet((current) =>
                    current.source === 'ai'
                        ? current
                        : (fromCoreProfile(profile) ?? STATIC_PROMPT_SET)
                );
            })
            .catch((err) => console.warn('Could not read the saved prompts', err))
            .finally(() => {
                if (!cancelled) setIsLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const analyzedEntries = useMemo(() => entries.filter(isAnalyzedEntry), [entries]);
    const entriesNeeded = Math.max(0, MIN_ENTRIES_FOR_AI_PROMPTS - analyzedEntries.length);
    const canRefresh = entriesNeeded === 0;

    // 3. The only place the AI is asked for prompts.
    const refresh = useCallback(async () => {
        if (!canRefresh || refreshingRef.current) return;
        refreshingRef.current = true;
        setRefreshStatus('refreshing');
        setRefreshError(null);
        try {
            const { getBiographerAnalysis } = await import('../services/geminiService');
            const response = await getBiographerAnalysis(analyzedEntries);
            const next = fromBiographerResponse(response);
            if (!next) throw new Error('No new prompts came back');
            // Shared with the Record screen's daily question and kept for a day.
            setBiographerCache(response);
            if (mountedRef.current) {
                setPromptSet(next);
                setRefreshStatus('idle');
            }
        } catch (err) {
            console.warn('Could not refresh prompts', err);
            if (mountedRef.current) {
                setRefreshError(getUsageLimitMessage(err));
                setRefreshStatus('failed');
            }
        } finally {
            refreshingRef.current = false;
        }
    }, [canRefresh, analyzedEntries, setBiographerCache]);

    return {
        prompts: promptSet.prompts,
        pillars: promptSet.pillars,
        source: promptSet.source,
        isLoading,
        refresh,
        refreshStatus,
        refreshError,
        canRefresh,
        entriesNeeded,
    };
}

import { useState, useCallback } from 'react';

interface CacheEntry<T> {
    data: T;
    timestamp: number;
}

/**
 * A hook for managing time-based cached data in localStorage.
 * Data expires after the specified TTL (Time-To-Live) in minutes.
 *
 * This hook is designed for caching derived AI content (prompts, scenarios, themes)
 * and should NEVER be used for JournalEntry objects or other entry content.
 *
 * @param key - Unique localStorage key for this cache
 * @param ttlMinutes - Time-to-live in minutes (default: 1440 = 24 hours)
 */
export function useTimeBasedCache<T>(key: string, ttlMinutes: number = 1440) {
    const [data, setData] = useState<T | null>(() => {
        try {
            const stored = localStorage.getItem(key);
            if (!stored) return null;

            const entry: CacheEntry<T> = JSON.parse(stored);
            const now = Date.now();
            const expiresAt = entry.timestamp + ttlMinutes * 60 * 1000;

            if (now > expiresAt) {
                // Cache expired, clear it
                localStorage.removeItem(key);
                return null;
            }

            return entry.data;
        } catch {
            // Invalid cache entry
            localStorage.removeItem(key);
            return null;
        }
    });

    const setCache = useCallback(
        (newData: T) => {
            setData(newData);
            const entry: CacheEntry<T> = {
                data: newData,
                timestamp: Date.now(),
            };
            try {
                localStorage.setItem(key, JSON.stringify(entry));
            } catch (e) {
                console.warn('Failed to save cache to localStorage:', e);
            }
        },
        [key]
    );

    const clearCache = useCallback(() => {
        setData(null);
        localStorage.removeItem(key);
    }, [key]);

    return [data, setCache, clearCache] as const;
}

/**
 * Global Image Cache Hook
 *
 * Provides a singleton cache for image object URLs to prevent:
 * 1. Flickering from re-creating URLs on re-renders
 * 2. Memory leaks from not revoking URLs
 *
 * The cache automatically forgets oldest entries when hitting the size limit. Forgotten URLs
 * are not revoked, because views may still be showing them.
 */

// The `_thumb` types are Gallery thumbnails, cached apart from the full-size images.
type ImageType = 'snapshot' | 'art' | 'snapshot_thumb' | 'art_thumb';

interface CacheEntry {
    url: string;
    timestamp: number;
    sessionId: string; // Track which session created this entry
}

// Unique session ID - changes on each page refresh/HMR reload
// This allows detecting and evicting stale blob URLs from previous sessions
const SESSION_ID = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

// Singleton cache - persists across component instances
const cache = new Map<string, CacheEntry>();
const MAX_CACHE_SIZE = 50; // Limit to prevent memory bloat

/**
 * Generate a unique cache key for an entry's image
 */
const getCacheKey = (entryId: string, type: ImageType): string => {
    return `${entryId}_${type}`;
};

/**
 * Evict oldest entries if cache exceeds max size
 */
const evictIfNeeded = (): void => {
    if (cache.size <= MAX_CACHE_SIZE) return;

    // Sort entries by timestamp (oldest first)
    const entries = Array.from(cache.entries()).sort((a, b) => a[1].timestamp - b[1].timestamp);

    // Remove oldest entries until we're under the limit
    const toRemove = cache.size - MAX_CACHE_SIZE;
    for (let i = 0; i < toRemove; i++) {
        // Forget the key but do NOT revoke: Gallery tiles and entry cards still hold this URL
        // and would show a broken image. The blob is the same one the entry already holds in
        // memory, so the URL adds no meaningful memory; it is released on removal, sign-out
        // or page unload.
        cache.delete(entries[i][0]);
    }
};

/**
 * Get a cached URL for an image, or create one from a blob
 */
export const getCachedImageUrl = (entryId: string, type: ImageType, blob?: Blob): string | null => {
    const key = getCacheKey(entryId, type);

    // Return cached URL if exists AND is from current session
    const cached = cache.get(key);
    if (cached) {
        // CRITICAL: Check if this entry is from the current session
        // Blob URLs from previous sessions are invalid after page refresh/HMR
        if (cached.sessionId !== SESSION_ID) {
            // Stale entry - remove it (don't revoke, already invalid)
            cache.delete(key);
        } else {
            // Valid entry - update timestamp and return
            cached.timestamp = Date.now();
            return cached.url;
        }
    }

    // Create new URL if blob provided
    if (blob) {
        evictIfNeeded();
        const url = URL.createObjectURL(blob);
        cache.set(key, { url, timestamp: Date.now(), sessionId: SESSION_ID });
        return url;
    }

    return null;
};

/**
 * Manually update cache with a new blob (for when image changes)
 */
export const updateCachedImage = (entryId: string, type: ImageType, blob: Blob): string => {
    const key = getCacheKey(entryId, type);

    // Revoke old URL if exists and from current session
    const oldEntry = cache.get(key);
    if (oldEntry && oldEntry.sessionId === SESSION_ID) {
        URL.revokeObjectURL(oldEntry.url);
    }

    evictIfNeeded();
    const url = URL.createObjectURL(blob);
    cache.set(key, { url, timestamp: Date.now(), sessionId: SESSION_ID });
    return url;
};

/**
 * Remove an image from the cache (when deleted)
 */
export const removeCachedImage = (entryId: string, type: ImageType): void => {
    const key = getCacheKey(entryId, type);
    const entry = cache.get(key);
    if (entry) {
        URL.revokeObjectURL(entry.url);
        cache.delete(key);
    }
};

/**
 * Clear all cached images for an entry (when entry deleted)
 */
export const clearEntryCacheImages = (entryId: string): void => {
    removeCachedImage(entryId, 'snapshot');
    removeCachedImage(entryId, 'art');
    removeCachedImage(entryId, 'snapshot_thumb');
    removeCachedImage(entryId, 'art_thumb');
};

/**
 * Clear the entire cache (e.g., on logout)
 */
export const clearAllCachedImages = (): void => {
    cache.forEach((entry) => URL.revokeObjectURL(entry.url));
    cache.clear();
};

/**
 * Get current cache size (for debugging)
 */
export const getCacheSize = (): number => cache.size;

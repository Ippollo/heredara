/**
 * usePinnedInsights - Hook for managing pinned mentor insights
 *
 * Pins live in Firestore (users/{uid}/pinnedInsights) so they follow the user across
 * devices. Pins an older version kept in localStorage are uploaded once, then the
 * local copy is removed. If Firestore can't be reached, the local copy is kept and
 * used, so no pin is lost.
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { auth } from '../services/firebaseConfig';
import {
    loadPinnedInsights,
    savePinnedInsight,
    deletePinnedInsight,
    type PinnedInsight,
} from '../services/pinnedInsightsService';

const STORAGE_KEY_PREFIX = 'mentorPinnedInsights';

// Helper to get user-specific storage key
const getStorageKey = (uid: string | undefined) => (uid ? `${STORAGE_KEY_PREFIX}_${uid}` : null);

const readLocal = (uid: string | undefined): PinnedInsight[] => {
    try {
        const key = getStorageKey(uid);
        if (!key) return [];
        const stored = localStorage.getItem(key);
        const parsed: unknown = stored ? JSON.parse(stored) : [];
        return Array.isArray(parsed)
            ? parsed.filter((p) => p && typeof p.id === 'string' && typeof p.text === 'string')
            : [];
    } catch {
        return [];
    }
};

const writeLocal = (uid: string | undefined, insights: PinnedInsight[]) => {
    try {
        const key = getStorageKey(uid);
        if (key) localStorage.setItem(key, JSON.stringify(insights));
    } catch {
        // Storage unavailable: nothing more to do.
    }
};

const removeLocal = (uid: string | undefined) => {
    try {
        const key = getStorageKey(uid);
        if (key) localStorage.removeItem(key);
    } catch {
        // Ignore.
    }
};

const idsOf = (insights: PinnedInsight[]) =>
    new Set(insights.map((i) => i.messageId).filter((id): id is string => !!id));

export function usePinnedInsights() {
    const [pinnedIds, setPinnedIds] = useState<Set<string>>(new Set());
    const [showToast, setShowToast] = useState(false);
    // The current pins, and whether Firestore is the place they are stored.
    const pinsRef = useRef<PinnedInsight[]>([]);
    const remoteOkRef = useRef(false);

    // Load from Firestore, migrating a local copy once. Falls back to the local copy.
    useEffect(() => {
        const uid = auth.currentUser?.uid;
        if (!uid) return;
        let cancelled = false;
        const apply = (pins: PinnedInsight[], remoteOk: boolean) => {
            if (cancelled) return;
            pinsRef.current = pins;
            remoteOkRef.current = remoteOk;
            setPinnedIds(idsOf(pins));
        };
        (async () => {
            const local = readLocal(uid);
            try {
                const remote = await loadPinnedInsights(uid);
                if (remote.length > 0 || local.length === 0) {
                    apply(remote, true);
                    return;
                }
                // Firestore has none and this device has some: upload once.
                await Promise.all(local.map((pin) => savePinnedInsight(uid, pin)));
                removeLocal(uid);
                apply(local, true);
            } catch {
                apply(local, false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    /** Stores a change: in Firestore, or on this device if Firestore fails. */
    const persist = useCallback(
        async (uid: string, next: PinnedInsight[], write: () => Promise<void>): Promise<void> => {
            if (remoteOkRef.current) {
                try {
                    await write();
                    return;
                } catch {
                    remoteOkRef.current = false;
                }
            }
            writeLocal(uid, next);
        },
        []
    );

    /**
     * Pin or unpin an insight
     */
    const togglePin = useCallback(
        (messageId: string, text: string) => {
            const uid = auth.currentUser?.uid;
            if (!uid) return;

            // Unpin if already pinned
            if (pinnedIds.has(messageId)) {
                const removed = pinsRef.current.filter(
                    (i) => i.messageId === messageId || i.text === text
                );
                const next = pinsRef.current.filter((i) => !removed.includes(i));
                pinsRef.current = next;
                void persist(uid, next, async () => {
                    await Promise.all(removed.map((i) => deletePinnedInsight(uid, i.id)));
                });

                setPinnedIds((prev) => {
                    const set = new Set(prev);
                    set.delete(messageId);
                    return set;
                });
                return;
            }

            // Pin new insight
            const pin: PinnedInsight = {
                id: `pin-${Date.now()}`,
                text,
                pinnedAt: Date.now(),
                messageId,
            };
            const next = [...pinsRef.current, pin];
            pinsRef.current = next;
            void persist(uid, next, () => savePinnedInsight(uid, pin));

            setPinnedIds((prev) => new Set([...prev, messageId]));

            // Show toast
            setShowToast(true);
            setTimeout(() => setShowToast(false), 2500);
        },
        [pinnedIds, persist]
    );

    /**
     * Check if a message is pinned
     */
    const isPinned = useCallback(
        (messageId: string) => {
            return pinnedIds.has(messageId);
        },
        [pinnedIds]
    );

    return {
        pinnedIds,
        showToast,
        togglePin,
        isPinned,
        pinnedCount: pinnedIds.size,
    };
}

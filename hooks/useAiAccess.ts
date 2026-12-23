/**
 * useAiAccess - Whether the signed-in user is on the AI allowlist (invite-only alpha).
 *
 * Asks the `getAiAccess` action once per signed-in user (cached at module level and
 * shared by every caller; a "no" is asked again after a minute, so access that is turned on
 * later shows on the next screen without a reload). While loading, or if the call fails, `allowed` and `enforced`
 * are null: the UI must not show a waitlist notice then. The server enforces regardless.
 */

import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import type { AiAccess } from '../services/geminiService';

export interface AiAccessState {
    allowed: boolean | null;
    enforced: boolean | null;
    loading: boolean;
}

const cache = new Map<string, Promise<AiAccess>>();

/** How long a "not allowed" answer is kept. */
export const NOT_ALLOWED_TTL_MS = 60_000;
const askAgainAt = new Map<string, number>();

/** Forgets cached results (tests, and sign-out). */
export function clearAiAccessCache(): void {
    cache.clear();
    askAgainAt.clear();
}

function fetchAccess(uid: string): Promise<AiAccess> {
    if (Date.now() >= (askAgainAt.get(uid) ?? Infinity)) {
        cache.delete(uid);
        askAgainAt.delete(uid);
    }
    let pending = cache.get(uid);
    if (!pending) {
        pending = import('../services/geminiService')
            .then((m) => m.getAiAccess())
            .then((access) => {
                if (access.allowed === false) {
                    askAgainAt.set(uid, Date.now() + NOT_ALLOWED_TTL_MS);
                }
                return access;
            });
        cache.set(uid, pending);
        // A failure is not cached, so a later mount can try again.
        pending.catch(() => {
            if (cache.get(uid) === pending) cache.delete(uid);
        });
    }
    return pending;
}

const UNKNOWN: AiAccessState = { allowed: null, enforced: null, loading: false };

export function useAiAccess(): AiAccessState {
    const { user } = useAuth();
    const uid = user?.uid ?? null;
    const [result, setResult] = useState<{ uid: string; value: AiAccess | null } | null>(null);

    useEffect(() => {
        if (!uid) return;
        let cancelled = false;
        fetchAccess(uid)
            .then((value) => {
                if (!cancelled) setResult({ uid, value });
            })
            .catch((err) => {
                console.warn('Could not load AI access', err);
                if (!cancelled) setResult({ uid, value: null });
            });
        return () => {
            cancelled = true;
        };
    }, [uid]);

    if (!uid) return UNKNOWN;
    if (!result || result.uid !== uid) return { allowed: null, enforced: null, loading: true };
    if (!result.value) return UNKNOWN;
    return { allowed: result.value.allowed, enforced: result.value.enforced, loading: false };
}

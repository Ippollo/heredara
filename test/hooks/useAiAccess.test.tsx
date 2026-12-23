import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ getAiAccess: vi.fn(), uid: 'u1' as string | null }));
vi.mock('../../services/geminiService', () => ({ getAiAccess: mocks.getAiAccess }));
vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({ user: mocks.uid ? { uid: mocks.uid } : null }),
}));

import { useAiAccess, clearAiAccessCache, NOT_ALLOWED_TTL_MS } from '../../hooks/useAiAccess';

describe('useAiAccess', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        clearAiAccessCache();
        mocks.uid = 'u1';
    });

    it('is loading, then returns the server answer', async () => {
        mocks.getAiAccess.mockResolvedValue({ allowed: false, enforced: true });
        const { result } = renderHook(() => useAiAccess());
        expect(result.current).toEqual({ allowed: null, enforced: null, loading: true });
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current).toEqual({ allowed: false, enforced: true, loading: false });
    });

    it('asks once per user, however many components use it', async () => {
        mocks.getAiAccess.mockResolvedValue({ allowed: true, enforced: true });
        const a = renderHook(() => useAiAccess());
        const b = renderHook(() => useAiAccess());
        await waitFor(() => expect(a.result.current.allowed).toBe(true));
        await waitFor(() => expect(b.result.current.allowed).toBe(true));
        expect(mocks.getAiAccess).toHaveBeenCalledTimes(1);
    });

    it('asks again for a "no" after a minute, not before', async () => {
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
        mocks.getAiAccess
            .mockResolvedValueOnce({ allowed: false, enforced: true })
            .mockResolvedValueOnce({ allowed: true, enforced: true });
        const a = renderHook(() => useAiAccess());
        await waitFor(() => expect(a.result.current.allowed).toBe(false));
        const b = renderHook(() => useAiAccess());
        await waitFor(() => expect(b.result.current.allowed).toBe(false));
        expect(mocks.getAiAccess).toHaveBeenCalledTimes(1);

        now.mockReturnValue(1_000_000 + NOT_ALLOWED_TTL_MS);
        const c = renderHook(() => useAiAccess());
        await waitFor(() => expect(c.result.current.allowed).toBe(true));
        expect(mocks.getAiAccess).toHaveBeenCalledTimes(2);
        now.mockRestore();
    });

    it('leaves allowed unknown when the call fails', async () => {
        mocks.getAiAccess.mockRejectedValue(new Error('offline'));
        const { result } = renderHook(() => useAiAccess());
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current).toEqual({ allowed: null, enforced: null, loading: false });
    });

    it('does not call when signed out', () => {
        mocks.uid = null;
        const { result } = renderHook(() => useAiAccess());
        expect(result.current.loading).toBe(false);
        expect(mocks.getAiAccess).not.toHaveBeenCalled();
    });

    it('refetches when the user changes', async () => {
        mocks.getAiAccess
            .mockResolvedValueOnce({ allowed: true, enforced: true })
            .mockResolvedValueOnce({ allowed: false, enforced: true });
        const { result, rerender } = renderHook(() => useAiAccess());
        await waitFor(() => expect(result.current.allowed).toBe(true));
        mocks.uid = 'u2';
        rerender();
        expect(result.current.loading).toBe(true);
        await waitFor(() => expect(result.current.allowed).toBe(false));
        expect(mocks.getAiAccess).toHaveBeenCalledTimes(2);
    });
});

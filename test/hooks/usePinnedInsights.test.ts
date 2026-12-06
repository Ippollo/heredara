/**
 * Tests for usePinnedInsights hook
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { usePinnedInsights } from '../../hooks/usePinnedInsights';

vi.mock('../../services/firebaseConfig', () => ({
    auth: {
        currentUser: { uid: 'test-user-id' },
    },
}));

const svc = vi.hoisted(() => ({
    loadPinnedInsights: vi.fn(),
    savePinnedInsight: vi.fn(),
    deletePinnedInsight: vi.fn(),
}));
vi.mock('../../services/pinnedInsightsService', () => svc);

const LOCAL_KEY = 'mentorPinnedInsights_test-user-id';
let store: Record<string, string>;

describe('usePinnedInsights', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        store = {};
        (localStorage.getItem as any).mockImplementation((k: string) => store[k] ?? null);
        (localStorage.setItem as any).mockImplementation((k: string, v: string) => {
            store[k] = v;
        });
        (localStorage.removeItem as any).mockImplementation((k: string) => {
            delete store[k];
        });
        svc.loadPinnedInsights.mockResolvedValue([]);
        svc.savePinnedInsight.mockResolvedValue(undefined);
        svc.deletePinnedInsight.mockResolvedValue(undefined);
    });

    it('should initialize with empty pinned set', async () => {
        const { result } = renderHook(() => usePinnedInsights());
        await waitFor(() => expect(svc.loadPinnedInsights).toHaveBeenCalledWith('test-user-id'));

        expect(result.current.pinnedIds.size).toBe(0);
        expect(result.current.pinnedCount).toBe(0);
        expect(result.current.showToast).toBe(false);
    });

    it('loads pins from Firestore', async () => {
        svc.loadPinnedInsights.mockResolvedValue([
            { id: 'pin-1', text: 'Remote wisdom', pinnedAt: 1, messageId: 'm1' },
        ]);
        const { result } = renderHook(() => usePinnedInsights());

        await waitFor(() => expect(result.current.isPinned('m1')).toBe(true));
        expect(result.current.pinnedCount).toBe(1);
    });

    it('should pin a message and write it to Firestore, not localStorage', async () => {
        const { result } = renderHook(() => usePinnedInsights());
        await waitFor(() => expect(svc.loadPinnedInsights).toHaveBeenCalled());
        await act(async () => {});

        act(() => {
            result.current.togglePin('msg-1', 'Test insight text');
        });

        expect(result.current.pinnedIds.has('msg-1')).toBe(true);
        expect(result.current.pinnedCount).toBe(1);
        expect(result.current.showToast).toBe(true);
        expect(svc.savePinnedInsight).toHaveBeenCalledWith(
            'test-user-id',
            expect.objectContaining({ text: 'Test insight text', messageId: 'msg-1' })
        );
        expect(store[LOCAL_KEY]).toBeUndefined();
    });

    it('should unpin a message and delete it from Firestore', async () => {
        const { result } = renderHook(() => usePinnedInsights());
        await act(async () => {});

        act(() => {
            result.current.togglePin('msg-1', 'Test insight text');
        });
        expect(result.current.pinnedCount).toBe(1);

        act(() => {
            result.current.togglePin('msg-1', 'Test insight text');
        });

        expect(result.current.pinnedIds.has('msg-1')).toBe(false);
        expect(result.current.pinnedCount).toBe(0);
        expect(svc.deletePinnedInsight).toHaveBeenCalledTimes(1);
    });

    it('uploads local pins once when Firestore has none, then removes the local copy', async () => {
        const local = [{ id: 'pin-old', text: 'Old pin', pinnedAt: 5, messageId: 'm9' }];
        store[LOCAL_KEY] = JSON.stringify(local);
        const { result } = renderHook(() => usePinnedInsights());

        await waitFor(() => expect(result.current.isPinned('m9')).toBe(true));
        expect(svc.savePinnedInsight).toHaveBeenCalledTimes(1);
        expect(svc.savePinnedInsight).toHaveBeenCalledWith('test-user-id', local[0]);
        expect(store[LOCAL_KEY]).toBeUndefined();
    });

    it('does not migrate when Firestore already has pins', async () => {
        store[LOCAL_KEY] = JSON.stringify([{ id: 'pin-old', text: 'Old', pinnedAt: 5 }]);
        svc.loadPinnedInsights.mockResolvedValue([
            { id: 'pin-1', text: 'Remote', pinnedAt: 1, messageId: 'm1' },
        ]);
        const { result } = renderHook(() => usePinnedInsights());

        await waitFor(() => expect(result.current.isPinned('m1')).toBe(true));
        expect(svc.savePinnedInsight).not.toHaveBeenCalled();
        expect(store[LOCAL_KEY]).toBeDefined();
    });

    it('keeps local pins when Firestore cannot be read, and saves new pins locally', async () => {
        store[LOCAL_KEY] = JSON.stringify([
            { id: 'pin-old', text: 'Old pin', pinnedAt: 5, messageId: 'm9' },
        ]);
        svc.loadPinnedInsights.mockRejectedValue(new Error('offline'));
        const { result } = renderHook(() => usePinnedInsights());

        await waitFor(() => expect(result.current.isPinned('m9')).toBe(true));
        expect(store[LOCAL_KEY]).toBeDefined();

        act(() => {
            result.current.togglePin('m10', 'New pin');
        });
        await waitFor(() => expect(JSON.parse(store[LOCAL_KEY])).toHaveLength(2));
        expect(svc.savePinnedInsight).not.toHaveBeenCalled();
    });

    it('keeps local pins when the upload fails during migration', async () => {
        store[LOCAL_KEY] = JSON.stringify([
            { id: 'pin-old', text: 'Old pin', pinnedAt: 5, messageId: 'm9' },
        ]);
        svc.savePinnedInsight.mockRejectedValue(new Error('denied'));
        const { result } = renderHook(() => usePinnedInsights());

        await waitFor(() => expect(result.current.isPinned('m9')).toBe(true));
        expect(store[LOCAL_KEY]).toBeDefined();
    });

    it('should hide toast after timeout', async () => {
        const { result } = renderHook(() => usePinnedInsights());
        await act(async () => {});
        vi.useFakeTimers();

        act(() => {
            result.current.togglePin('msg-1', 'Test insight text');
        });
        expect(result.current.showToast).toBe(true);

        act(() => {
            vi.advanceTimersByTime(3000);
        });

        expect(result.current.showToast).toBe(false);
        vi.useRealTimers();
    });
});

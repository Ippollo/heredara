import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { SLOW_NOTICE_DELAY_MS, useSlowNotice } from '../../hooks/useSlowNotice';

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('useSlowNotice', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    const renderNotice = (active: boolean, delayMs?: number) => {
        const seen: boolean[] = [];
        const view = renderHook(
            (props: { active: boolean }) => {
                const slow = useSlowNotice(props.active, delayMs);
                seen.push(slow);
                return slow;
            },
            { initialProps: { active } }
        );
        return { ...view, seen };
    };

    it('turns true only after the delay', () => {
        const { result } = renderNotice(true);
        expect(result.current).toBe(false);
        advance(SLOW_NOTICE_DELAY_MS - 1);
        expect(result.current).toBe(false);
        advance(1);
        expect(result.current).toBe(true);
    });

    it('never turns true while inactive', () => {
        const { result } = renderNotice(false);
        advance(SLOW_NOTICE_DELAY_MS * 2);
        expect(result.current).toBe(false);
    });

    it('takes a custom delay', () => {
        const { result } = renderNotice(true, 500);
        advance(500);
        expect(result.current).toBe(true);
    });

    it('is false as soon as the wait ends, and the next wait starts from zero', () => {
        const { result, rerender, seen } = renderNotice(true);
        advance(SLOW_NOTICE_DELAY_MS);

        seen.length = 0;
        rerender({ active: false });
        expect(seen).not.toContain(true);

        seen.length = 0;
        rerender({ active: true });
        expect(seen).not.toContain(true);
        advance(SLOW_NOTICE_DELAY_MS - 1);
        expect(result.current).toBe(false);
        advance(1);
        expect(result.current).toBe(true);
    });

    it('does not add up time from an earlier, shorter wait', () => {
        const { result, rerender } = renderNotice(true);
        advance(SLOW_NOTICE_DELAY_MS - 1);
        rerender({ active: false });
        rerender({ active: true });
        advance(1);
        expect(result.current).toBe(false);
    });

    it('clears its timer on unmount', () => {
        const { unmount } = renderNotice(true);
        expect(vi.getTimerCount()).toBe(1);
        unmount();
        expect(vi.getTimerCount()).toBe(0);
    });
});

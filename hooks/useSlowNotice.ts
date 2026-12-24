/**
 * useSlowNotice - True once a wait has gone on long enough to say it is still going.
 *
 * AI calls can run for minutes (AI_CALL_TIMEOUT_MS), and dots or a spinner alone
 * start to look broken.
 */

import { useEffect, useState } from 'react';

export const SLOW_NOTICE_DELAY_MS = 30_000;

export function useSlowNotice(active: boolean, delayMs = SLOW_NOTICE_DELAY_MS): boolean {
    const [elapsed, setElapsed] = useState(false);

    useEffect(() => {
        if (!active) return;
        const timer = setTimeout(() => setElapsed(true), delayMs);
        return () => {
            clearTimeout(timer);
            setElapsed(false);
        };
    }, [active, delayMs]);

    // `active &&` hides it in the same render the wait ends, before the cleanup has run.
    return active && elapsed;
}

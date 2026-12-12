/**
 * AiWaitlistBanner - A calm notice on Home for people on the AI waitlist (invite-only alpha).
 *
 * Shown only when the server said `allowed === false`; while loading, on error, or
 * for allowed users nothing shows. Dismissing hides it for the rest of the browser session.
 */

import React, { useState } from 'react';
import { Info, X } from 'lucide-react';
import { useAiAccess } from '../hooks/useAiAccess';

export const WAITLIST_DISMISSED_KEY = 'heredara.aiWaitlistBannerDismissed';

const wasDismissed = () => {
    try {
        return sessionStorage.getItem(WAITLIST_DISMISSED_KEY) === '1';
    } catch {
        return false;
    }
};

const AiWaitlistBanner: React.FC = () => {
    const { allowed } = useAiAccess();
    const [dismissed, setDismissed] = useState(wasDismissed);

    if (allowed !== false || dismissed) return null;

    const dismiss = () => {
        try {
            sessionStorage.setItem(WAITLIST_DISMISSED_KEY, '1');
        } catch {
            // Dismissed for this view only.
        }
        setDismissed(true);
    };

    return (
        <div
            role="status"
            className="shrink-0 flex items-start gap-3 p-4 bg-brand-50 border border-brand-100 rounded-2xl text-sm text-brand-900"
        >
            <Info className="w-5 h-5 shrink-0 mt-0.5 text-brand-600" aria-hidden="true" />
            <p className="flex-1">
                You&rsquo;re on the waitlist for AI features. You can record and keep entries now;
                transcription, insights and the Mentor will turn on when you&rsquo;re invited.
            </p>
            <button
                type="button"
                onClick={dismiss}
                aria-label="Dismiss"
                className="shrink-0 min-h-11 min-w-11 -m-2 flex items-center justify-center rounded-xl text-brand-600 hover:text-brand-800"
            >
                <X className="w-4 h-4" aria-hidden="true" />
            </button>
        </div>
    );
};

export default AiWaitlistBanner;

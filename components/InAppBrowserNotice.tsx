import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { IN_APP_BROWSER_MESSAGE } from '../services/utils/googleSignInHelp';

/**
 * Shown in place of "Continue with Google" inside other apps' browsers (LinkedIn, Facebook
 * and similar). Sign-in can strand people there on a Firebase error page we don't control.
 */
export const InAppBrowserNotice: React.FC = () => {
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
    const link = window.location.href;

    const copyLink = async () => {
        try {
            await navigator.clipboard.writeText(link);
            setCopyState('copied');
        } catch {
            // Some in-app browsers have no clipboard access: show the link to copy by hand.
            setCopyState('failed');
        }
    };

    return (
        <div className="p-4 rounded-xl bg-white border border-brand-200 space-y-3 text-center">
            <p className="text-sm text-brand-800">{IN_APP_BROWSER_MESSAGE}</p>
            <button
                type="button"
                onClick={copyLink}
                className="w-full min-h-12 flex items-center justify-center gap-2 border border-brand-200 text-brand-900 py-3 px-4 rounded-xl hover:bg-brand-50 transition-all font-medium"
            >
                {copyState === 'copied' ? <Check size={18} /> : <Copy size={18} />}
                Copy link
            </button>
            <p role="status" className="text-xs text-brand-600 empty:hidden">
                {copyState === 'copied' && 'Link copied. Paste it into Safari or Chrome.'}
                {copyState === 'failed' && "Couldn't copy it. Press and hold the link below."}
            </p>
            {copyState === 'failed' && (
                <input
                    aria-label="Link to this page"
                    readOnly
                    value={link}
                    onFocus={(e) => e.target.select()}
                    className="w-full px-3 py-3 bg-brand-50 border border-brand-200 rounded-xl text-sm text-brand-900"
                />
            )}
        </div>
    );
};

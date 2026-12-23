/**
 * ConfirmEmailBanner - A calm notice on Home asking an email/password user to confirm
 * their address. It blocks nothing. Google accounts and confirmed addresses see nothing.
 *
 * The link opens in another tab, so the user is re-read when this one is looked at again.
 * Dismissing hides it for the rest of the browser session.
 */

import React, { useEffect, useState } from 'react';
import { Mail, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import { useAuth } from '../contexts/AuthContext';
import {
    reloadEmailVerified,
    resendVerificationEmail,
    wasVerificationSent,
} from '../services/authService';

/** Holds the uid that dismissed it, so another account in this tab still sees it. */
export const CONFIRM_EMAIL_DISMISSED_KEY = 'heredara.confirmEmailDismissed';

const wasDismissed = (uid: string) => {
    try {
        return sessionStorage.getItem(CONFIRM_EMAIL_DISMISSED_KEY) === uid;
    } catch {
        return false;
    }
};

const SEND_ERRORS: Record<string, string> = {
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': "Can't reach the server. Check your connection.",
};

const Notice: React.FC<{ user: User }> = ({ user }) => {
    const [verified, setVerified] = useState(user.emailVerified);
    const [dismissed, setDismissed] = useState(() => wasDismissed(user.uid));
    const [sentBefore, setSentBefore] = useState(false);
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
    const hidden = verified || dismissed;

    useEffect(() => {
        let active = true;
        wasVerificationSent(user.uid).then((sent) => {
            if (active && sent) setSentBefore(true);
        });
        return () => {
            active = false;
        };
    }, [user.uid]);

    useEffect(() => {
        if (hidden) return;
        let active = true;
        let checking = false;
        const check = async () => {
            if (checking || document.visibilityState === 'hidden') return;
            checking = true;
            try {
                const confirmed = await reloadEmailVerified();
                if (active && confirmed) setVerified(true);
            } catch {
                // Offline or similar: the notice stays and the next look tries again.
            } finally {
                checking = false;
            }
        };
        // Also now: it may have been confirmed while another screen was open.
        check();
        window.addEventListener('focus', check);
        document.addEventListener('visibilitychange', check);
        return () => {
            active = false;
            window.removeEventListener('focus', check);
            document.removeEventListener('visibilitychange', check);
        };
    }, [hidden]);

    if (hidden) return null;

    const resend = async () => {
        setSending(true);
        setResult(null);
        try {
            await resendVerificationEmail();
            setResult({ ok: true, text: 'Link sent. Check your inbox and spam folder.' });
        } catch (error) {
            const code = (error as { code?: string } | null)?.code ?? '';
            setResult({
                ok: false,
                text: SEND_ERRORS[code] ?? "Couldn't send the link. Please try again.",
            });
        } finally {
            setSending(false);
        }
    };

    const dismiss = () => {
        try {
            sessionStorage.setItem(CONFIRM_EMAIL_DISMISSED_KEY, user.uid);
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
            <Mail className="w-5 h-5 shrink-0 mt-0.5 text-brand-600" aria-hidden="true" />
            <div className="flex-1 min-w-0">
                <p className="break-words">
                    Confirm your email address ({user.email}) so invites and password resets can
                    reach you.
                    {sentBefore && !result && ' Check your inbox for the link.'}
                </p>
                {result && (
                    <p className={`mt-1 font-medium ${result.ok ? '' : 'text-red-600'}`}>
                        {result.text}
                    </p>
                )}
                <button
                    type="button"
                    onClick={resend}
                    disabled={sending}
                    className="min-h-11 -mb-2 font-bold text-brand-600 underline underline-offset-4 decoration-brand-200 hover:text-brand-800 disabled:opacity-60"
                >
                    {sentBefore || result?.ok ? 'Resend link' : 'Send link'}
                </button>
            </div>
            <button
                type="button"
                onClick={dismiss}
                aria-label="Dismiss email notice"
                className="shrink-0 min-h-11 min-w-11 -m-2 flex items-center justify-center rounded-xl text-brand-600 hover:text-brand-800"
            >
                <X className="w-4 h-4" aria-hidden="true" />
            </button>
        </div>
    );
};

const ConfirmEmailBanner: React.FC = () => {
    const { user } = useAuth();
    if (!user?.providerData?.some((p) => p.providerId === 'password')) return null;
    // Keyed by uid so a different account starts fresh.
    return <Notice key={user.uid} user={user} />;
};

export default ConfirmEmailBanner;

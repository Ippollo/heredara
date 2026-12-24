import React, { useRef, useState } from 'react';
import {
    signUpWithEmail,
    signInWithEmail,
    signInWithGoogle,
    sendPasswordReset,
} from '../services/authService';
import { useFocusTrap } from '../hooks/useFocusTrap';
import {
    googleSignInErrorMessage,
    isInAppBrowser,
    IN_APP_BROWSER_MESSAGE,
} from '../services/utils/googleSignInHelp';
import { X, Mail, Lock, AlertCircle } from 'lucide-react';

interface AuthModalProps {
    isOpen: boolean;
    onClose: () => void;
    initialMode?: 'signin' | 'signup';
    hideCloseButton?: boolean;
    /** A short message shown above the form (e.g. after the account was deleted). */
    notice?: string;
}

export const AuthModal: React.FC<AuthModalProps> = ({
    isOpen,
    onClose,
    initialMode = 'signin',
    hideCloseButton = false,
    notice,
}) => {
    const [mode, setMode] = useState<'signin' | 'signup'>(initialMode);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [view, setView] = useState<'auth' | 'reset'>('auth');
    const [resetSent, setResetSent] = useState(false);

    // Escape closes it, except when there is no close button (the sign-in gate).
    const dialogRef = useRef<HTMLDivElement>(null);
    useFocusTrap(dialogRef, {
        active: isOpen,
        onEscape: hideCloseButton ? undefined : onClose,
    });

    if (!isOpen) return null;

    // The error box says the same thing after a failed attempt, so only one of them shows.
    const showInAppNote = isInAppBrowser() && error !== IN_APP_BROWSER_MESSAGE;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setIsSubmitting(true);

        try {
            if (mode === 'signup') {
                await signUpWithEmail(email, password);
            } else {
                await signInWithEmail(email, password);
            }
            onClose();
        } catch (err: any) {
            const errorMessages: Record<string, string> = {
                'auth/email-already-in-use': 'Account already exists. Please log in.',
                'auth/wrong-password': 'Incorrect password.',
                'auth/user-not-found': 'Account not found.',
                'auth/weak-password': 'Password should be at least 6 characters.',
                'auth/invalid-credential': 'Incorrect email or password.',
                'auth/invalid-login-credentials': 'Incorrect email or password.',
                'auth/too-many-requests': 'Too many attempts. Try again later.',
                'auth/network-request-failed': "Can't reach the server. Check your connection.",
            };
            setError(errorMessages[err.code] ?? 'Authentication failed.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleReset = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setResetSent(false);
        setIsSubmitting(true);
        try {
            await sendPasswordReset(email);
            setResetSent(true);
        } catch (err: any) {
            if (err?.code === 'auth/user-not-found') {
                // Same neutral message as success: don't reveal whether an account exists.
                setResetSent(true);
            } else {
                const resetErrors: Record<string, string> = {
                    'auth/invalid-email': 'Enter a valid email address.',
                    'auth/too-many-requests': 'Too many attempts. Try again later.',
                    'auth/network-request-failed': "Can't reach the server. Check your connection.",
                };
                setError(
                    resetErrors[err?.code] ?? "Couldn't send the reset link. Please try again."
                );
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const openReset = () => {
        setError(null);
        setResetSent(false);
        setView('reset');
    };

    const backToSignIn = () => {
        setError(null);
        setResetSent(false);
        setView('auth');
    };

    const handleGoogleSignIn = async () => {
        setError(null);
        setIsSubmitting(true);
        try {
            await signInWithGoogle();
            onClose();
        } catch (err) {
            setError(googleSignInErrorMessage(err));
        } finally {
            setIsSubmitting(false);
        }
    };

    // Guest account linking UI removed - guest accounts are no longer supported

    return (
        <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-dialog-title"
            tabIndex={-1}
            className="fixed inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200 outline-none"
            style={{ zIndex: 9999 }}
        >
            <div className="bg-brand-50 rounded-2xl w-full max-w-md max-h-full overflow-y-auto shadow-2xl scale-100 animate-in zoom-in-95 duration-200 border border-brand-200">
                {/* Header */}
                <div className="bg-brand-900 text-brand-50 p-6 relative overflow-hidden">
                    {!hideCloseButton && (
                        <button
                            aria-label="Close"
                            onClick={onClose}
                            className="absolute right-4 top-4 w-12 h-12 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors z-20"
                            title="Close"
                        >
                            <X size={24} />
                        </button>
                    )}
                    <div className="relative z-10">
                        <h2 id="auth-dialog-title" className="text-2xl font-serif font-medium mb-1">
                            {view === 'reset'
                                ? 'Reset Password'
                                : mode === 'signin'
                                  ? 'Welcome to Heredara'
                                  : 'Create Account'}
                        </h2>
                        <p className="text-brand-200 text-sm">
                            {view === 'reset'
                                ? "We'll email you a link to choose a new password."
                                : mode === 'signin'
                                  ? 'Sign in to access your journal.'
                                  : 'Join Heredara to preserve your legacy.'}
                        </p>
                        {view === 'auth' && mode === 'signup' && (
                            <p className="text-brand-50 text-sm font-medium mt-2">
                                Start recording today. AI features turn on when you&rsquo;re
                                invited.
                            </p>
                        )}
                    </div>
                    {/* Decorative Circle */}
                    <div className="absolute -bottom-12 -right-12 w-32 h-32 bg-white/5 rounded-full blur-2xl"></div>
                </div>

                <div className="p-6 space-y-6">
                    {notice && (
                        <p
                            role="status"
                            className="p-3 rounded-xl bg-white border border-brand-200 text-sm font-medium text-brand-800"
                        >
                            {notice}
                        </p>
                    )}

                    {view === 'reset' ? (
                        <>
                            <form onSubmit={handleReset} className="space-y-4">
                                {error && (
                                    <div
                                        role="alert"
                                        className="p-3 bg-red-50 text-red-600 rounded-lg text-sm flex items-center gap-2"
                                    >
                                        <AlertCircle size={16} className="shrink-0" />
                                        {error}
                                    </div>
                                )}
                                {resetSent && (
                                    <p
                                        role="status"
                                        className="p-3 rounded-xl bg-white border border-brand-200 text-sm font-medium text-brand-800"
                                    >
                                        If an account exists for that email, we've sent a link to
                                        reset your password. Check your inbox.
                                    </p>
                                )}
                                <div className="space-y-1">
                                    <label
                                        htmlFor="reset-email"
                                        className="text-xs font-semibold text-brand-600 uppercase tracking-wider ml-1"
                                    >
                                        Email Address
                                    </label>
                                    <div className="relative">
                                        <Mail
                                            className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-400"
                                            size={18}
                                        />
                                        <input
                                            id="reset-email"
                                            type="email"
                                            required
                                            value={email}
                                            onChange={(e) => setEmail(e.target.value)}
                                            className="w-full pl-10 pr-4 py-3 bg-white border border-brand-200 rounded-xl focus:ring-2 focus:ring-brand-900 focus:outline-none transition-all"
                                            placeholder="your.name@example.com"
                                        />
                                    </div>
                                </div>
                                <button
                                    type="submit"
                                    disabled={isSubmitting}
                                    className={`w-full py-3.5 rounded-xl font-medium text-brand-50 shadow-lg shadow-brand-900/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2 ${
                                        isSubmitting
                                            ? 'bg-brand-900/70 cursor-not-allowed'
                                            : 'bg-brand-900 hover:bg-brand-800'
                                    }`}
                                >
                                    {isSubmitting ? (
                                        <span className="animate-pulse">Sending...</span>
                                    ) : (
                                        'Send reset link'
                                    )}
                                </button>
                            </form>
                            <div className="text-center">
                                <button
                                    type="button"
                                    onClick={backToSignIn}
                                    className="text-sm text-brand-900 hover:underline font-medium"
                                >
                                    Back to sign in
                                </button>
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="space-y-2">
                                {/* Google Button */}
                                <button
                                    onClick={handleGoogleSignIn}
                                    disabled={isSubmitting}
                                    className="w-full flex items-center justify-center gap-3 bg-white border border-brand-200 text-brand-900 py-3 px-4 rounded-xl hover:bg-brand-50 transition-all font-medium shadow-sm"
                                >
                                    <svg className="w-5 h-5" viewBox="0 0 24 24">
                                        <path
                                            fill="currentColor"
                                            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                                        />
                                        <path
                                            fill="currentColor"
                                            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                                        />
                                        <path
                                            fill="currentColor"
                                            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                                        />
                                        <path
                                            fill="currentColor"
                                            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                                        />
                                    </svg>
                                    {isSubmitting ? 'Connecting...' : 'Continue with Google'}
                                </button>
                                {showInAppNote && (
                                    <p className="text-xs text-center text-brand-600">
                                        {IN_APP_BROWSER_MESSAGE}
                                    </p>
                                )}
                            </div>

                            <div className="relative flex items-center justify-center">
                                <div className="absolute inset-0 flex items-center">
                                    <div className="w-full border-t border-brand-200"></div>
                                </div>
                                <span className="relative z-10 bg-brand-50 px-4 text-xs font-medium text-brand-600 uppercase tracking-wider">
                                    Or continue with email
                                </span>
                            </div>

                            <form onSubmit={handleSubmit} className="space-y-4">
                                {error && (
                                    <div
                                        role="alert"
                                        className="p-3 bg-red-50 text-red-600 rounded-lg text-sm flex items-center gap-2"
                                    >
                                        <AlertCircle size={16} className="shrink-0" />
                                        {error}
                                    </div>
                                )}

                                <div className="space-y-1">
                                    <label className="text-xs font-semibold text-brand-600 uppercase tracking-wider ml-1">
                                        Email Address
                                    </label>
                                    <div className="relative">
                                        <Mail
                                            className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-400"
                                            size={18}
                                        />
                                        <input
                                            type="email"
                                            required
                                            value={email}
                                            onChange={(e) => setEmail(e.target.value)}
                                            className="w-full pl-10 pr-4 py-3 bg-white border border-brand-200 rounded-xl focus:ring-2 focus:ring-brand-900 focus:outline-none transition-all"
                                            placeholder="your.name@example.com"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-xs font-semibold text-brand-600 uppercase tracking-wider ml-1">
                                        Password
                                    </label>
                                    <div className="relative">
                                        <Lock
                                            className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-400"
                                            size={18}
                                        />
                                        <input
                                            type="password"
                                            required
                                            minLength={6}
                                            value={password}
                                            onChange={(e) => setPassword(e.target.value)}
                                            className="w-full pl-10 pr-4 py-3 bg-white border border-brand-200 rounded-xl focus:ring-2 focus:ring-brand-900 focus:outline-none transition-all"
                                            placeholder="••••••••"
                                        />
                                    </div>
                                </div>

                                {mode === 'signin' && (
                                    <div className="text-right -mt-2">
                                        <button
                                            type="button"
                                            onClick={openReset}
                                            className="text-sm text-brand-900 hover:underline font-medium"
                                        >
                                            Forgot password?
                                        </button>
                                    </div>
                                )}

                                <button
                                    type="submit"
                                    disabled={isSubmitting}
                                    className={`w-full py-3.5 rounded-xl font-medium text-brand-50 shadow-lg shadow-brand-900/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2 ${
                                        isSubmitting
                                            ? 'bg-brand-900/70 cursor-not-allowed'
                                            : 'bg-brand-900 hover:bg-brand-800'
                                    }`}
                                >
                                    {isSubmitting ? (
                                        <span className="animate-pulse">Processing...</span>
                                    ) : mode === 'signup' ? (
                                        'Create Account'
                                    ) : (
                                        'Sign In'
                                    )}
                                </button>
                            </form>

                            <div className="text-center">
                                <button
                                    type="button"
                                    onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}
                                    className="text-sm text-brand-900 hover:underline font-medium"
                                >
                                    {mode === 'signin'
                                        ? "Don't have an account? Sign up"
                                        : 'Already have an account? Sign in'}
                                </button>
                            </div>

                            <p className="text-center text-xs text-gray-500">
                                By continuing, you agree to the{' '}
                                <a
                                    href="/terms.html"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="underline hover:text-brand-900"
                                >
                                    Terms of Service
                                </a>{' '}
                                and{' '}
                                <a
                                    href="/privacy.html"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="underline hover:text-brand-900"
                                >
                                    Privacy Policy
                                </a>
                                .
                            </p>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

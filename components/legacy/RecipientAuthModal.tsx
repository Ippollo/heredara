/**
 * RecipientAuthModal - Authentication modal for Legacy Portal recipients
 *
 * Styled to match the Legacy Portal light theme aesthetic.
 * After successful auth, calls onAuthSuccess to link the account.
 */

import React, { useState } from 'react';
import { signUpWithEmail, signInWithEmail, signInWithGoogle } from '../../services/authService';
import {
    googleSignInErrorMessage,
    isInAppBrowser,
    IN_APP_BROWSER_MESSAGE,
} from '../../services/utils/googleSignInHelp';
import { Mail, Lock, AlertCircle, Loader2 } from 'lucide-react';

interface RecipientAuthModalProps {
    authorName: string;
    onAuthSuccess: (uid: string) => void;
}

export const RecipientAuthModal: React.FC<RecipientAuthModalProps> = ({
    authorName,
    onAuthSuccess,
}) => {
    const [mode, setMode] = useState<'signin' | 'signup'>('signup');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setIsSubmitting(true);

        try {
            let user;
            if (mode === 'signup') {
                user = await signUpWithEmail(email, password);
            } else {
                user = await signInWithEmail(email, password);
            }
            onAuthSuccess(user.uid);
        } catch (err: any) {
            const errorMessages: Record<string, string> = {
                'auth/email-already-in-use': 'Account already exists. Please sign in.',
                'auth/wrong-password': 'Incorrect password.',
                'auth/user-not-found': 'Account not found.',
                'auth/weak-password': 'Password should be at least 6 characters.',
                'auth/invalid-credential': 'Invalid email or password.',
            };
            setError(errorMessages[err.code] ?? 'Authentication failed.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleGoogleSignIn = async () => {
        setError(null);
        setIsSubmitting(true);
        try {
            const user = await signInWithGoogle();
            onAuthSuccess(user.uid);
        } catch (err) {
            setError(googleSignInErrorMessage(err));
        } finally {
            setIsSubmitting(false);
        }
    };

    // The error box says the same thing after a failed attempt, so only one of them shows.
    const showInAppNote = isInAppBrowser() && error !== IN_APP_BROWSER_MESSAGE;

    return (
        <div className="w-full max-w-md mx-auto">
            <div className="bg-white rounded-2xl shadow-sm border border-brand-100 overflow-hidden">
                {/* Header */}
                <div className="p-6 border-b border-brand-100 text-center">
                    <h2 className="text-xl font-serif font-bold text-brand-900 mb-2">
                        Create Your Account
                    </h2>
                    <p className="text-brand-600 text-sm">
                        Sign in to continue viewing {authorName}'s legacy
                    </p>
                </div>

                <div className="p-6 space-y-5">
                    <div className="space-y-2">
                        {/* Google Button */}
                        <button
                            onClick={handleGoogleSignIn}
                            disabled={isSubmitting}
                            className="w-full flex items-center justify-center gap-3 bg-white text-brand-900 py-3 px-4 rounded-xl hover:bg-brand-50 transition-all font-medium shadow-sm border border-brand-200 disabled:opacity-50"
                        >
                            <svg className="w-5 h-5" viewBox="0 0 24 24">
                                <path
                                    fill="#4285F4"
                                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                                />
                                <path
                                    fill="#34A853"
                                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                                />
                                <path
                                    fill="#FBBC05"
                                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                                />
                                <path
                                    fill="#EA4335"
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
                        <span className="relative z-10 bg-white px-4 text-xs font-medium text-brand-600 uppercase tracking-wider">
                            Or use email
                        </span>
                    </div>

                    <form onSubmit={handleSubmit} className="space-y-4">
                        {error && (
                            <div className="p-3 bg-red-50 text-red-600 rounded-lg text-sm flex items-center gap-2 border border-red-200">
                                <AlertCircle size={16} className="shrink-0" />
                                {error}
                            </div>
                        )}

                        <div className="space-y-1">
                            <label className="text-xs font-semibold text-brand-600 uppercase tracking-wider ml-1">
                                Email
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
                                    className="w-full pl-10 pr-4 py-3 bg-brand-50 border border-brand-200 rounded-xl text-brand-900 placeholder-brand-600 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none transition-all"
                                    placeholder="your@email.com"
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
                                    className="w-full pl-10 pr-4 py-3 bg-brand-50 border border-brand-200 rounded-xl text-brand-900 placeholder-brand-600 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none transition-all"
                                    placeholder="••••••••"
                                />
                            </div>
                        </div>

                        <button
                            type="submit"
                            disabled={isSubmitting}
                            className="w-full py-3 bg-brand-600 text-white rounded-xl font-bold hover:bg-brand-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                        >
                            {isSubmitting ? (
                                <>
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                    Processing...
                                </>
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
                            className="text-sm text-brand-600 hover:text-brand-700 font-medium"
                        >
                            {mode === 'signin'
                                ? "Don't have an account? Sign up"
                                : 'Already have an account? Sign in'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default RecipientAuthModal;

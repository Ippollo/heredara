/**
 * LegacyPortal - Public recipient view for accessing a user's legacy
 *
 * This component is accessed via /legacy/[accessKey] and provides:
 * - Key entry screen for initial authentication
 * - Account creation/login for persistent access
 * - The user's dedication message and optional voice note
 * - Read-only journal entries
 * - Digital Clone conversation interface
 */

import React, { useState, useEffect, lazy, Suspense } from 'react';
import {
    BookOpen,
    MessageCircle,
    Infinity as InfinityIcon,
    Loader2,
    KeyRound,
    AlertCircle,
    LogOut,
} from 'lucide-react';
import {
    verifyLegacyAccess,
    fetchLegacyEntries,
    linkLegacyAccount,
    checkLegacyAccess,
    linkedAccountHeaders,
} from '../../services/legacyService';
import { useAuth } from '../../contexts/AuthContext';
import { logoutUser } from '../../services/authService';
import { loadView } from '../../services/loadView';
import { RecipientAuthModal } from './RecipientAuthModal';

// Lazy load the CloneChatView
const CloneChatView = lazy(() => loadView(() => import('./CloneChatView')));
const LegacyJournalView = lazy(() => loadView(() => import('./LegacyJournalView')));

interface LegacyPortalProps {
    accessKey: string;
}

interface LegacyEntry {
    id: string;
    title: string;
    summary?: string;
    transcription: string;
    mood: string;
    tags: string[];
    createdAt: number;
    insights: any[];
}

type PortalStage =
    | 'checking'
    | 'key-entry'
    | 'auth-required'
    | 'loading'
    | 'welcome'
    | 'journal'
    | 'clone'
    | 'error';

const LegacyPortal: React.FC<LegacyPortalProps> = ({ accessKey }) => {
    const { user, loading: authLoading } = useAuth();

    // Stage management
    const [stage, setStage] = useState<PortalStage>('checking');
    const [error, setError] = useState<string | null>(null);

    // Key entry
    const [legacyKeyInput, setLegacyKeyInput] = useState('');
    const [isVerifying, setIsVerifying] = useState(false);

    // Verified session data
    const [verifiedLegacyKey, setVerifiedLegacyKey] = useState<string | null>(null);
    const [, setOwnerUid] = useState<string | null>(null);
    const [authorName, setAuthorName] = useState('');
    const [recipientName, setRecipientName] = useState('');
    const [dedicationMessage, setDedicationMessage] = useState('');
    const [entries, setEntries] = useState<LegacyEntry[]>([]);

    // The chat needs a key or a signed-in user; without either, go back to key entry.
    const needsKeyEntry = stage === 'clone' && !verifiedLegacyKey && !user;
    useEffect(() => {
        if (needsKeyEntry) setStage('key-entry');
    }, [needsKeyEntry]);

    /**
     * Check if user already has linked access on mount
     */
    useEffect(() => {
        // Set when the user changes (e.g. signs out) so a stale in-flight check
        // can't put the previous user's portal back on screen.
        let cancelled = false;

        const checkExistingAccess = async () => {
            // Wait for auth to finish loading
            if (authLoading) return;

            // If user is logged in, check for existing access link
            if (user) {
                try {
                    const accessCheck = await checkLegacyAccess(accessKey, user.uid);
                    if (cancelled) return;

                    if (accessCheck.hasAccess) {
                        // User already has access - load data directly
                        setAuthorName(accessCheck.authorName || '');
                        setRecipientName(accessCheck.recipientName || '');
                        setDedicationMessage(accessCheck.dedicationMessage || '');
                        setOwnerUid(accessCheck.ownerUid || null);

                        // We need a legacy key to fetch entries - get it from the verify flow
                        // For linked users, we trust the backend and skip key entry
                        setStage('loading');

                        // Fetch entries using the owner UID (backend will validate access)
                        const entriesData = await fetchLegacyEntriesForLinkedUser(
                            accessKey,
                            user.uid
                        );
                        if (cancelled) return;
                        setEntries(entriesData);

                        setStage('welcome');
                        return;
                    }
                } catch (err) {
                    console.warn('[Legacy Portal] Access check failed:', err);
                }
            }

            if (cancelled) return;
            // No existing access - show key entry
            setStage('key-entry');
        };

        checkExistingAccess();
        return () => {
            cancelled = true;
        };
    }, [accessKey, user, authLoading]);

    /**
     * Sign out of the portal: end the Firebase session, then drop everything this
     * session loaded (entries, verified key, recipient details) and go back to the
     * key prompt. Clone chat state lives in CloneChatView and goes when it unmounts.
     */
    const [isSigningOut, setIsSigningOut] = useState(false);
    const handleSignOut = async () => {
        setIsSigningOut(true);
        try {
            await logoutUser();
        } catch (err) {
            console.error('[Legacy Portal] Sign-out failed:', err);
            setIsSigningOut(false);
            return;
        }
        setVerifiedLegacyKey(null);
        setLegacyKeyInput('');
        setOwnerUid(null);
        setAuthorName('');
        setRecipientName('');
        setDedicationMessage('');
        setEntries([]);
        setError(null);
        setStage('key-entry');
        setIsSigningOut(false);
    };

    const signOutButton = user ? (
        <button
            onClick={handleSignOut}
            disabled={isSigningOut}
            className="absolute top-4 right-4 z-20 flex items-center gap-2 px-4 py-2 text-sm font-medium text-brand-600 bg-white/80 border border-brand-200 rounded-xl hover:bg-white hover:text-brand-800 transition-colors disabled:opacity-50"
            aria-label="Sign out"
        >
            {isSigningOut ? (
                <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
                <LogOut className="w-4 h-4" />
            )}
            Sign out
        </button>
    ) : null;

    /**
     * Fetch entries for a linked user (the server verifies the ID token sent by
     * linkedAccountHeaders and takes the uid from it)
     */
    async function fetchLegacyEntriesForLinkedUser(
        accessKey: string,
        uid: string
    ): Promise<LegacyEntry[]> {
        const response = await fetch('/api/legacy', {
            method: 'POST',
            headers: await linkedAccountHeaders(),
            body: JSON.stringify({
                action: 'entriesForLinkedUser',
                accessKey,
                uid,
            }),
        });

        const data = await response.json();
        if (!data.success) {
            throw new Error(data.error || 'Failed to fetch entries');
        }
        return data.data.entries;
    }

    /**
     * Handle legacy key verification
     */
    const handleVerifyKey = async () => {
        if (!legacyKeyInput.trim()) return;

        setIsVerifying(true);
        setError(null);

        try {
            const result = await verifyLegacyAccess(accessKey, legacyKeyInput.trim());

            // Store verified session data
            setVerifiedLegacyKey(legacyKeyInput.trim());
            setAuthorName(result.authorName);
            setRecipientName(result.recipientName);
            setDedicationMessage(result.dedicationMessage);

            // If user is already logged in, link account and proceed
            if (user) {
                await linkLegacyAccount(accessKey, legacyKeyInput.trim(), user.uid);

                // Fetch entries
                setStage('loading');
                const entriesData = await fetchLegacyEntries(accessKey, legacyKeyInput.trim());
                setEntries(entriesData);
                setStage('welcome');
            } else {
                // Need to authenticate first
                setStage('auth-required');
            }
        } catch (err: any) {
            console.error('[Legacy Portal] Verification failed:', err);
            setError(err.message || 'Invalid key. Please check and try again.');
        } finally {
            setIsVerifying(false);
        }
    };

    /**
     * Handle successful authentication from RecipientAuthModal
     */
    const handleAuthSuccess = async (uid: string) => {
        if (!verifiedLegacyKey) {
            setError('Session expired. Please re-enter your legacy key.');
            setStage('key-entry');
            return;
        }

        setStage('loading');

        try {
            // Link the account
            await linkLegacyAccount(accessKey, verifiedLegacyKey, uid);

            // Fetch entries
            const entriesData = await fetchLegacyEntries(accessKey, verifiedLegacyKey);
            setEntries(entriesData);

            setStage('welcome');
        } catch (err: any) {
            console.error('[Legacy Portal] Account linking failed:', err);
            setError(err.message || 'Failed to link account.');
            setStage('error');
        }
    };

    // Checking screen (initial state while we verify auth status)
    if (stage === 'checking' || authLoading) {
        return (
            <div className="min-h-screen bg-brand-50 flex flex-col items-center justify-center">
                <Loader2 className="w-12 h-12 text-brand-500 animate-spin mb-4" />
                <p className="text-brand-600">Checking access...</p>
            </div>
        );
    }

    // Auth Required screen (after key verification, before account creation)
    if (stage === 'auth-required') {
        return (
            <div className="min-h-screen bg-brand-50 flex flex-col relative">
                {/* Subtle background texture */}
                <div
                    className="absolute inset-0 opacity-[0.03] pointer-events-none"
                    style={{
                        backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E")`,
                    }}
                />

                <div className="flex-1 flex flex-col items-center justify-center p-8 relative z-10">
                    {/* Logo */}
                    <div className="mb-8">
                        <div className="p-4 bg-brand-600 rounded-2xl shadow-lg">
                            <InfinityIcon className="w-12 h-12 text-white" />
                        </div>
                    </div>

                    <h1 className="text-2xl md:text-3xl font-serif font-bold text-center mb-2 text-brand-900">
                        Key Verified ✓
                    </h1>
                    <p className="text-brand-600 text-sm mb-8 text-center max-w-md">
                        Create an account to access {authorName}'s legacy anytime, without
                        re-entering the key.
                    </p>

                    <RecipientAuthModal authorName={authorName} onAuthSuccess={handleAuthSuccess} />
                </div>
            </div>
        );
    }

    // Key Entry Screen
    if (stage === 'key-entry') {
        return (
            <div className="min-h-screen bg-brand-50 flex flex-col relative">
                {/* Signed in but not linked to this portal: allow switching accounts */}
                {signOutButton}
                {/* Subtle background texture */}
                <div
                    className="absolute inset-0 opacity-[0.03] pointer-events-none"
                    style={{
                        backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E")`,
                    }}
                />

                <div className="flex-1 flex flex-col items-center justify-center p-8 relative z-10">
                    {/* Logo */}
                    <div className="mb-8">
                        <div className="p-4 bg-brand-600 rounded-2xl shadow-lg">
                            <InfinityIcon className="w-12 h-12 text-white" />
                        </div>
                    </div>

                    {/* Title */}
                    <h1 className="text-3xl md:text-4xl font-serif font-bold text-center mb-2 text-brand-900">
                        Legacy Portal
                    </h1>
                    <p className="text-brand-600 text-sm mb-8">Enter your Legacy Key to continue</p>

                    {/* Key Entry Form */}
                    <div className="w-full max-w-md">
                        <div className="bg-white rounded-2xl p-8 shadow-sm border border-brand-100">
                            <div className="flex items-center gap-3 mb-6">
                                <div className="p-3 bg-brand-100 rounded-xl">
                                    <KeyRound className="w-6 h-6 text-brand-600" />
                                </div>
                                <div>
                                    <p className="font-bold text-brand-900">I Have a Legacy Key</p>
                                    <p className="text-xs text-brand-600">
                                        Enter the key from your document
                                    </p>
                                </div>
                            </div>

                            <input
                                type="text"
                                value={legacyKeyInput}
                                onChange={(e) => setLegacyKeyInput(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && handleVerifyKey()}
                                placeholder="Enter your Legacy Key"
                                className="w-full px-4 py-3 bg-brand-50 border border-brand-200 rounded-xl text-brand-900 placeholder-brand-600 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200 transition-colors font-mono text-center tracking-wide"
                                disabled={isVerifying}
                            />

                            {error && (
                                <div className="flex items-center gap-2 mt-4 text-red-600 text-sm">
                                    <AlertCircle className="w-4 h-4" />
                                    <span>{error}</span>
                                </div>
                            )}

                            <button
                                onClick={() => handleVerifyKey()}
                                disabled={!legacyKeyInput.trim() || isVerifying}
                                className="w-full mt-6 py-3 bg-brand-600 text-white rounded-xl font-bold hover:bg-brand-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                            >
                                {isVerifying ? (
                                    <>
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                        Verifying...
                                    </>
                                ) : (
                                    'Access Portal'
                                )}
                            </button>
                        </div>

                        <p className="text-center text-brand-600 text-xs mt-6">
                            Your Legacy Key was provided in a secure document from your loved one.
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    // Loading Screen
    if (stage === 'loading') {
        return (
            <div className="min-h-screen bg-brand-50 flex flex-col items-center justify-center">
                <Loader2 className="w-12 h-12 text-brand-500 animate-spin mb-4" />
                <p className="text-brand-600">Loading memories...</p>
            </div>
        );
    }

    // Error Screen
    if (stage === 'error') {
        return (
            <div className="min-h-screen bg-brand-50 flex flex-col items-center justify-center p-8">
                <AlertCircle className="w-16 h-16 text-red-500 mb-4" />
                <h2 className="text-2xl font-bold mb-2 text-brand-900">Unable to Access Portal</h2>
                <p className="text-brand-600 text-center max-w-md mb-6">{error}</p>
                <button
                    onClick={() => setStage('key-entry')}
                    className="px-6 py-3 bg-brand-600 text-white rounded-xl font-bold hover:bg-brand-700 transition-colors"
                >
                    Try Again
                </button>
            </div>
        );
    }

    // Clone Chat View
    if (stage === 'clone') {
        // A returning, signed-in recipient has no key in memory: an empty key makes
        // the chat request authenticate with their ID token and portal link instead.
        const keyForChat = verifiedLegacyKey || '';
        if (!keyForChat && !user) {
            // Should not happen; the effect above moves back to key entry
            return null;
        }

        return (
            <Suspense
                fallback={
                    <div className="min-h-screen bg-brand-50 flex items-center justify-center">
                        <Loader2 className="w-8 h-8 text-brand-500 animate-spin" />
                    </div>
                }
            >
                <CloneChatView
                    accessKey={accessKey}
                    legacyKey={keyForChat}
                    authorName={authorName}
                    recipientName={recipientName}
                    onBack={() => setStage('welcome')}
                />
            </Suspense>
        );
    }

    // Journal View
    if (stage === 'journal') {
        return (
            <Suspense
                fallback={
                    <div className="min-h-screen bg-brand-50 flex items-center justify-center">
                        <Loader2 className="w-8 h-8 text-brand-500 animate-spin" />
                    </div>
                }
            >
                <LegacyJournalView
                    entries={entries}
                    authorName={authorName}
                    accessKey={accessKey}
                    uid={user?.uid || ''}
                    onBack={() => setStage('welcome')}
                />
            </Suspense>
        );
    }

    // Welcome Screen (default for "welcome" stage)
    return (
        <div className="min-h-screen bg-brand-50 flex flex-col relative">
            {signOutButton}
            {/* Subtle background texture */}
            <div
                className="absolute inset-0 opacity-[0.03] pointer-events-none"
                style={{
                    backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E")`,
                }}
            />

            <div className="flex-1 flex flex-col items-center justify-center p-8 relative z-10">
                {/* Logo */}
                <div className="mb-8">
                    <div className="p-4 bg-brand-600 rounded-2xl shadow-lg">
                        <InfinityIcon className="w-12 h-12 text-white" />
                    </div>
                </div>

                {/* Title */}
                <h1 className="text-4xl md:text-5xl font-serif font-bold text-center mb-4 max-w-2xl leading-tight text-brand-900">
                    A Message for <span className="text-brand-600">{recipientName || 'You'}</span>
                </h1>
                <p className="text-brand-600 text-lg mb-12">From {authorName}</p>

                {/* Dedication */}
                <div className="max-w-xl text-center mb-12">
                    <div className="p-8 bg-white rounded-2xl shadow-sm border border-brand-100">
                        <p className="text-xl font-serif italic text-brand-800 leading-relaxed">
                            "{dedicationMessage || 'I wanted to leave these thoughts for you.'}"
                        </p>
                    </div>
                </div>

                {/* Navigation Options */}
                <div className="flex flex-col md:flex-row gap-4 w-full max-w-lg">
                    <button
                        onClick={() => setStage('journal')}
                        className="flex-1 flex items-center justify-center gap-3 px-8 py-4 bg-white text-brand-900 rounded-xl font-bold hover:scale-105 transition-transform shadow-md border border-brand-200"
                    >
                        <BookOpen className="w-5 h-5" />
                        Read Journal
                    </button>
                    <button
                        onClick={() => setStage('clone')}
                        className="flex-1 flex items-center justify-center gap-3 px-8 py-4 bg-brand-600 text-white rounded-xl font-bold hover:scale-105 transition-transform shadow-lg"
                    >
                        <MessageCircle className="w-5 h-5" />
                        Talk to {authorName?.split(' ')[0] || 'Them'}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default LegacyPortal;

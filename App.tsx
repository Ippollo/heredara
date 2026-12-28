import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import { Loader2 } from 'lucide-react';
import LockScreen from './components/LockScreen';
import { AuthModal } from './components/AuthModal';
import { AppLayout } from './components/AppLayout';
import { AppRoutes } from './components/AppRoutes';
import { toViewState, viewFromPath, type ViewState } from './components/viewState';

import { useSecurity } from './hooks/useSecurity';
import { useIdleLock } from './hooks/useIdleLock';
import { useRecordingLeaveGuard } from './hooks/useRecordingLeaveGuard';
import { useRecordingRecovery } from './hooks/useRecordingRecovery';
import { RecordingLeaveDialog, RecoveredRecordingDialog } from './components/RecordingDialogs';
import { isActivityInProgress } from './services/activityTracker';
import { loadView } from './services/loadView';
import { logoutUser } from './services/authService';
import { withFirstName } from './services/utils/authorName';
import {
    hasAccountDeletedNotice,
    clearAccountDeletedNotice,
} from './services/accountDeletedNotice';
import { useAuth } from './contexts/AuthContext';
import { useTheme } from './contexts/ThemeContext';
import { useJournal } from './contexts/JournalContext';

// Lazy load modals and special routes
const SettingsModal = lazy(() => loadView(() => import('./components/SettingsModal')));
const LegacyPortal = lazy(() => loadView(() => import('./components/legacy/LegacyPortal')));
const OnboardingTour = lazy(() =>
    loadView(() => import('./components/OnboardingTour')).then((module) => ({
        default: module.OnboardingTour,
    }))
);

function App() {
    // View State
    // The view comes from the URL, so a refresh keeps your place.
    const [view, setView] = useState<ViewState>(() => viewFromPath(window.location.pathname));
    // Entry the Journal opens expanded and scrolled into view (a new entry, or a
    // memory opened from the Record screen).
    const [autoExpandId, setAutoExpandId] = useState<string | null>(null);

    // Legacy Portal State (for recipient access)
    const getPortalAccessKey = (): string | null => {
        const match = window.location.pathname.match(/^\/legacy\/([a-zA-Z0-9-]+)$/);
        return match ? match[1] : null;
    };
    const portalAccessKey = getPortalAccessKey();

    // Modal State
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
    const [authModalMode, setAuthModalMode] = useState<'signin' | 'signup'>('signin');

    // Core Contexts
    const { user } = useAuth();
    const { setUserId: setThemeUserId } = useTheme();
    const {
        loadEntries,
        processNewEntry,
        clearEntries,
        voiceSettings,
        updateVoiceSettings,
        clearUserSettings,
        showOnboarding,
        completeOnboarding,
        reloadCoreProfile,
        isProcessing,
        processingEntry,
    } = useJournal();

    const {
        isLocked,
        isAppLoaded,
        hasPasscode,
        handleUnlock,
        lockApp,
        resetSecurity,
        updatePasscodeConfig,
        resetPasscodeAfterReauth,
    } = useSecurity(user);

    // Auto-lock after idle time, but never during a recording, a save, or while an
    // entry is being processed.
    const isBusy = useCallback(
        () => isProcessing || !!processingEntry || isActivityInProgress(),
        [isProcessing, processingEntry]
    );
    useIdleLock({ enabled: hasPasscode && !isLocked && !!user, isBusy, onLock: lockApp });

    // Navigation while recording asks first; unfinished recordings are offered back.
    const { guardedSetView, requestLeave, interceptHistoryNavigation, leaveDialog } =
        useRecordingLeaveGuard<ViewState>(view, setView);
    const recovery = useRecordingRecovery(user?.uid, (blob, duration, promptText) =>
        handleRecordingComplete(blob, duration, promptText)
    );

    // Set just before the reload that follows deleting the account; shown once.
    const [accountDeleted] = useState(hasAccountDeletedNotice);
    useEffect(() => {
        if (accountDeleted) clearAccountDeletedNotice();
    }, [accountDeleted]);

    // Sync theme context with current user
    useEffect(() => {
        setThemeUserId(user?.uid || null);
    }, [user, setThemeUserId]);

    // Load entries when unlocked
    useEffect(() => {
        if (!isLocked && isAppLoaded) {
            loadEntries();
        }
    }, [isLocked, isAppLoaded, loadEntries]);

    // Back Button Handling & Route Sync
    useEffect(() => {
        const handlePopState = (event: PopStateEvent) => {
            // Unknown or removed views (an old /biographer entry) land on Record.
            const target = toViewState(event.state?.view);
            if (interceptHistoryNavigation(target)) return;
            setView(target);
        };
        window.addEventListener('popstate', handlePopState);
        return () => window.removeEventListener('popstate', handlePopState);
    }, [interceptHistoryNavigation]);

    // The expand request only applies to the Journal view that was just opened.
    useEffect(() => {
        if (view !== 'journal') setAutoExpandId(null);
    }, [view, autoExpandId]);

    // Update History on View Change
    const isFirstSync = useRef(true);
    useEffect(() => {
        if (portalAccessKey) return;
        if (window.history.state?.view === view) return;
        const url = `/${view === 'home' ? '' : view}`;
        if (isFirstSync.current) {
            // The page just loaded: tag its own entry (and tidy an unknown path). The
            // query and hash stay, so ?signup=1 survives until the sign-in gate reads it.
            const { search, hash } = window.location;
            window.history.replaceState({ view }, '', `${url}${search}${hash}`);
        } else {
            window.history.pushState({ view }, '', url);
        }
    }, [view, portalAccessKey]);

    useEffect(() => {
        isFirstSync.current = false;
    }, []);

    // ?signup=1 opens Create Account at the sign-in gate. Once signed in it is removed,
    // so signing out later opens sign-in. Declared after the history sync above.
    useEffect(() => {
        if (!user || portalAccessKey) return;
        const url = new URL(window.location.href);
        if (!url.searchParams.has('signup')) return;
        url.searchParams.delete('signup');
        window.history.replaceState(
            window.history.state,
            '',
            `${url.pathname}${url.search}${url.hash}`
        );
    }, [user, portalAccessKey]);

    // Re-read the stored core profile when navigating to insights
    useEffect(() => {
        if (view === 'insights') reloadCoreProfile();
    }, [view, reloadCoreProfile]);

    const clearUserData = () => {
        clearUserSettings();
        clearEntries();
        resetSecurity();
        setView('home');
        setIsSettingsOpen(false);
    };

    const handleSignOut = async () => {
        await logoutUser();
        clearUserData();
    };

    // The Journal, with this entry expanded and scrolled into view.
    const showEntryInJournal = (entryId: string) => {
        setView('journal');
        setAutoExpandId(entryId);
    };

    // The memory card on Record; asks first if a recording would end.
    const handleOpenEntry = (entryId: string) => {
        requestLeave(() => showEntryInJournal(entryId));
    };

    // A new entry opens in the Journal as soon as it has an id (processing card first).
    const handleRecordingComplete = async (
        audioBlob: Blob,
        duration: number,
        promptText?: string
    ) => {
        setView('journal');
        await processNewEntry(audioBlob, duration, promptText, showEntryInJournal);
    };

    const handleTextComplete = async (text: string, promptText?: string) => {
        setView('journal');
        const words = text.trim().split(/\s+/).length;
        const duration = Math.ceil(words / 3);
        await processNewEntry(text, duration, promptText, showEntryInJournal);
    };

    const ViewFallback = () => (
        <div className="w-full h-full flex flex-col items-center justify-center text-brand-600 animate-in fade-in duration-300">
            <Loader2 className="w-8 h-8 animate-spin mb-4" />
            <p className="text-sm font-bold tracking-wide uppercase">Loading...</p>
        </div>
    );

    if (!isAppLoaded) return null;

    // LEGACY PORTAL ROUTE: Render portal for recipients (bypasses auth)
    if (portalAccessKey) {
        return (
            <Suspense fallback={<ViewFallback />}>
                <LegacyPortal accessKey={portalAccessKey} />
            </Suspense>
        );
    }

    // AUTH GATE: Require login before accessing the app
    if (!user) {
        const wantsSignup = new URLSearchParams(window.location.search).get('signup') === '1';
        return (
            <div className="flex h-screen items-center justify-center bg-brand-50/30">
                <AuthModal
                    isOpen={true}
                    onClose={() => {}}
                    initialMode={wantsSignup ? 'signup' : 'signin'}
                    hideCloseButton={true}
                    notice={accountDeleted ? 'Your account was deleted.' : undefined}
                />
            </div>
        );
    }

    return (
        <>
            {isLocked && (
                <LockScreen
                    onUnlock={handleUnlock}
                    onSignOut={handleSignOut}
                    onResetPasscode={resetPasscodeAfterReauth}
                />
            )}

            {/* While locked, nothing behind the lock screen can be focused or clicked. */}
            <div className="contents" inert={isLocked} aria-hidden={isLocked || undefined}>
                <AppLayout
                    view={view}
                    setView={guardedSetView}
                    onOpenSettings={() => requestLeave(() => setIsSettingsOpen(true))}
                    onLock={lockApp}
                    hasSecurity={hasPasscode}
                >
                    <AppRoutes
                        view={view}
                        setView={guardedSetView}
                        autoExpandId={autoExpandId}
                        onOpenEntry={handleOpenEntry}
                        onRecordingComplete={handleRecordingComplete}
                        onTextComplete={handleTextComplete}
                    />
                </AppLayout>

                {/* Global Modals */}
                <Suspense fallback={null}>
                    {isSettingsOpen && (
                        <SettingsModal
                            onClose={() => setIsSettingsOpen(false)}
                            hasPasscode={hasPasscode}
                            onUpdatePasscode={updatePasscodeConfig}
                            onOpenAuth={() => {
                                setAuthModalMode('signin');
                                setIsAuthModalOpen(true);
                            }}
                            onClearUserData={clearUserData}
                        />
                    )}

                    {showOnboarding && (
                        <OnboardingTour
                            onComplete={async (result) => {
                                await updateVoiceSettings(
                                    result.userName
                                        ? withFirstName(voiceSettings, result.userName)
                                        : { ...voiceSettings }
                                );
                                await completeOnboarding();

                                if (result.firstRecording) {
                                    await processNewEntry(
                                        result.firstRecording.blob,
                                        result.firstRecording.duration,
                                        undefined,
                                        showEntryInJournal
                                    );
                                }
                            }}
                        />
                    )}
                </Suspense>

                {isAuthModalOpen && (
                    <AuthModal
                        isOpen={isAuthModalOpen}
                        onClose={() => setIsAuthModalOpen(false)}
                        initialMode={authModalMode}
                    />
                )}

                {leaveDialog && (
                    <RecordingLeaveDialog
                        canSave={leaveDialog.canSave}
                        onStopAndSave={leaveDialog.stopAndSave}
                        onDiscard={leaveDialog.discard}
                        onKeepRecording={leaveDialog.keepRecording}
                    />
                )}

                {recovery.session && !leaveDialog && (
                    <RecoveredRecordingDialog
                        durationMs={recovery.session.durationMs}
                        startedAt={recovery.session.startedAt}
                        promptText={recovery.session.promptText}
                        busy={recovery.busy}
                        onSave={recovery.save}
                        onDiscard={recovery.discard}
                    />
                )}
            </div>
        </>
    );
}

export default App;

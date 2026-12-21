import React, { useLayoutEffect, useRef, useState } from 'react';
import {
    X,
    Info,
    Settings,
    ShieldCheck,
    User as UserIcon,
    Palette,
    Infinity as InfinityIcon,
} from 'lucide-react';
import { saveUserProfile } from '../services/dbService';
import { useAuth } from '../contexts/AuthContext';
import { logoutUser } from '../services/authService';
import { AccountTab, PrivacyDataTab, AboutTab, AppearanceTab, LegacyTab } from './settings';

import { useJournal } from '../contexts/JournalContext';
import { useConfirm } from './ConfirmDialog';
import { useBackToClose } from '../hooks/useBackToClose';
import { useFocusTrap } from '../hooks/useFocusTrap';

interface SettingsModalProps {
    onClose: () => void;
    hasPasscode: boolean;
    /** Set or change (a PIN) or remove (null) the passcode; throws with a user-facing message. */
    onUpdatePasscode: (newCode: string | null, currentCode?: string) => Promise<void>;
    onOpenAuth: () => void;
    onClearUserData?: () => void;
}

const SettingsModal: React.FC<SettingsModalProps> = ({
    onClose,
    hasPasscode,
    onUpdatePasscode,
    onOpenAuth,
    onClearUserData,
}) => {
    const {
        entries,
        voiceSettings,
        updateVoiceSettings: onUpdateVoiceSettings,
        setShowOnboarding,
    } = useJournal();
    const { user } = useAuth();
    const [activeTab, setActiveTab] = useState<
        'account' | 'appearance' | 'privacy' | 'legacy' | 'about'
    >('account');
    const [isDeletingAccount, setIsDeletingAccount] = useState(false);

    // Each tab opens at its top: the content body is shared, so without this a new tab
    // kept the previous tab's scroll position (e.g. Legacy opened at its bottom).
    const bodyRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (bodyRef.current) bodyRef.current.scrollTop = 0;
    }, [activeTab]);
    const { confirm, confirmDialog } = useConfirm();

    // Settings stays open while the account is being deleted, so its outcome is shown.
    const handleClose = () => {
        if (isDeletingAccount) return;
        onClose();
    };
    // Back closes Settings (not while the account is being deleted).
    useBackToClose(true, handleClose);
    // Escape closes it (handleClose ignores it while the account is being deleted).
    const dialogRef = useRef<HTMLDivElement>(null);
    useFocusTrap(dialogRef, { onEscape: handleClose });

    const handleResetOnboarding = async () => {
        if (!user) return;
        const ok = await confirm({
            title: 'Restart the onboarding tour?',
            confirmLabel: 'Restart',
            cancelLabel: 'Cancel',
        });
        if (!ok) return;
        localStorage.removeItem(`vocal_journal_onboarding_completed_${user.uid}`);
        await saveUserProfile({ onboardingCompleted: false });
        setShowOnboarding(true);
        onClose();
    };

    const handleSignOut = async () => {
        await logoutUser();
        onClearUserData?.();
    };

    // `short` is the label on phones, where all five tabs share one row.
    const tabs = [
        {
            id: 'account',
            label: 'Account',
            short: 'Account',
            icon: UserIcon,
            desc: 'Profile & Voice',
        },
        {
            id: 'appearance',
            label: 'Appearance',
            short: 'Theme',
            icon: Palette,
            desc: 'Theme & Colors',
        },
        {
            id: 'privacy',
            label: 'Privacy & Data',
            short: 'Privacy',
            icon: ShieldCheck,
            desc: 'App Lock & Delete',
        },
        {
            id: 'legacy',
            label: 'Legacy',
            short: 'Legacy',
            icon: InfinityIcon,
            desc: 'Recipients & Portal',
        },
        { id: 'about', label: 'About', short: 'About', icon: Info, desc: 'App Info' },
    ] as const;

    const getTabDescription = (tab: string): string => {
        switch (tab) {
            case 'account':
                return 'Manage your profile, your writing voice, and signing out.';
            case 'appearance':
                return 'Customize your visual experience.';
            case 'privacy':
                return 'Lock the app with a passcode, or delete your account.';
            case 'legacy':
                return 'Choose who receives your journal, and set up their portal.';
            case 'about':
                return 'About this application.';
            default:
                return '';
        }
    };

    return (
        <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-dialog-title"
            tabIndex={-1}
            className="fixed inset-0 z-70 flex items-center justify-center bg-brand-900/60 backdrop-blur-md p-0 md:p-4 animate-in fade-in duration-300 outline-none"
            onClick={(e) => {
                if (e.target === e.currentTarget) {
                    handleClose();
                }
            }}
        >
            {/* Phones: a full-screen sheet (h-dvh follows Safari's address bar), so the
                content gets the whole screen. From md up: the 85vh dialog. */}
            <div className="settings-modal-container bg-white md:rounded-2xl shadow-2xl w-full max-w-5xl h-dvh md:h-[85vh] flex md:flex-row flex-col overflow-hidden md:border border-brand-200">
                {/* Left Sidebar */}
                <aside className="settings-sidebar w-full md:w-64 bg-brand-900 text-brand-100 shrink-0 flex md:flex-col flex-row md:border-r border-brand-800">
                    <div className="p-6 hidden md:block border-b border-brand-800/50">
                        <h2
                            id="settings-dialog-title"
                            className="text-xl font-serif font-bold text-white tracking-tight flex items-center gap-2"
                        >
                            <Settings className="w-5 h-5 text-brand-400" aria-hidden="true" />
                            Settings
                        </h2>
                    </div>

                    <nav className="settings-sidebar-nav flex-1 md:flex-initial flex md:flex-col flex-row overflow-x-auto md:overflow-y-auto scrollbar-hide p-1.5 md:p-3 gap-1">
                        {tabs.map((tab) => {
                            const Icon = tab.icon;
                            const isActive = activeTab === tab.id;
                            return (
                                <button
                                    key={tab.id}
                                    aria-current={isActive ? 'true' : undefined}
                                    onClick={() => !isDeletingAccount && setActiveTab(tab.id)}
                                    disabled={isDeletingAccount && !isActive}
                                    aria-label={tab.label}
                                    className={`
                    settings-tab flex flex-col md:flex-row items-center gap-0.5 md:gap-3 flex-1 md:flex-none min-w-0 px-1 py-1.5 md:px-4 md:py-3 rounded-xl transition-all duration-200 whitespace-nowrap text-center md:text-left group
                    ${
                        isActive
                            ? 'bg-brand-800 text-white shadow-md ring-1 ring-white/10'
                            : 'text-brand-300 hover:bg-brand-800/50 hover:text-white'
                    }
                  `}
                                >
                                    <div
                                        className={`p-1 md:p-1.5 rounded-lg ${
                                            isActive
                                                ? 'bg-brand-700 text-brand-200'
                                                : 'bg-brand-900/50 group-hover:bg-brand-700/50'
                                        }`}
                                    >
                                        <Icon className={`w-5 h-5`} />
                                    </div>
                                    <div className="flex flex-col items-center md:items-start min-w-0">
                                        <span
                                            aria-hidden="true"
                                            className="md:hidden font-bold text-[11px] leading-none"
                                        >
                                            {tab.short}
                                        </span>
                                        <span className="hidden md:inline font-bold text-sm leading-none">
                                            {tab.label}
                                        </span>
                                        <span
                                            className={`hidden md:inline text-[10px] mt-1 ${
                                                isActive
                                                    ? 'text-brand-300'
                                                    : 'text-brand-300 group-hover:text-brand-200'
                                            }`}
                                        >
                                            {tab.desc}
                                        </span>
                                    </div>
                                </button>
                            );
                        })}
                    </nav>
                </aside>

                {/* Main Content Area */}
                {/* min-h-0: on phones the dialog stacks as a column, and without it this panel
                    grows to its content's height, so the body below never scrolls. */}
                <main className="flex-1 bg-surface flex flex-col relative min-w-0 min-h-0">
                    {/* Content Header */}
                    {/* Phones: one compact line (title and close); the description shows from md up. */}
                    <div className="px-4 py-2 md:p-8 border-b border-surface-muted/20 flex justify-between items-center bg-surface/80 backdrop-blur-sm sticky top-0 z-20">
                        <div>
                            <h3 className="text-lg md:text-2xl font-serif font-bold text-surface-text">
                                {tabs.find((t) => t.id === activeTab)?.label}
                            </h3>
                            <p className="hidden md:block text-sm text-surface-muted mt-1">
                                {getTabDescription(activeTab)}
                            </p>
                        </div>
                        <button
                            aria-label="Close settings"
                            onClick={handleClose}
                            disabled={isDeletingAccount}
                            className="p-2 text-surface-muted hover:text-surface-text hover:bg-surface-muted/10 rounded-full transition-colors"
                            title="Close Settings"
                        >
                            <X className="w-6 h-6" />
                        </button>
                    </div>

                    {/* Scrollable Content Body */}
                    <div
                        ref={bodyRef}
                        data-testid="settings-body"
                        className="flex-1 overflow-y-auto p-4 md:p-8 custom-scrollbar"
                    >
                        <div className="max-w-3xl mx-auto md:mx-0 space-y-8 pb-12">
                            {activeTab === 'account' && (
                                <AccountTab
                                    user={user}
                                    entries={entries}
                                    voiceSettings={voiceSettings}
                                    onUpdateVoiceSettings={onUpdateVoiceSettings}
                                    onOpenAuth={onOpenAuth}
                                    onSignOut={handleSignOut}
                                    onResetOnboarding={handleResetOnboarding}
                                />
                            )}

                            {activeTab === 'appearance' && <AppearanceTab />}

                            {activeTab === 'privacy' && (
                                <PrivacyDataTab
                                    hasPasscode={hasPasscode}
                                    onUpdatePasscode={onUpdatePasscode}
                                    uid={user?.uid}
                                    onDeletingChange={setIsDeletingAccount}
                                />
                            )}

                            {activeTab === 'legacy' && <LegacyTab />}

                            {activeTab === 'about' && <AboutTab />}
                        </div>
                    </div>
                </main>
            </div>
            {confirmDialog}
        </div>
    );
};

export default SettingsModal;

import React from 'react';
import { LogIn, LogOut, AlertTriangle } from 'lucide-react';
import { User } from 'firebase/auth';
import { JournalEntry, UserVoiceSettings } from '../../types';
import VoiceProfileSettings from '../VoiceProfileModal';
import AiUsageSection from './AiUsageSection';

interface AccountTabProps {
    user: User | null;
    entries: JournalEntry[];
    voiceSettings: UserVoiceSettings;
    onUpdateVoiceSettings: (settings: UserVoiceSettings) => void;
    onOpenAuth: () => void;
    onSignOut: () => void;
    onResetOnboarding: () => void;
}

const AccountTab: React.FC<AccountTabProps> = ({
    user,
    entries,
    voiceSettings,
    onUpdateVoiceSettings,
    onOpenAuth,
    onSignOut,
    onResetOnboarding,
}) => {
    return (
        <div className="space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-500">
            {/* Account Section */}
            <div className="bg-linear-to-br from-brand-50 to-white border border-brand-100 rounded-2xl p-6 shadow-sm">
                <div className="flex items-center gap-4 mb-4">
                    {/* min-w-0 + truncate: a long email shortens instead of squeezing the button. */}
                    <div className="flex-1 min-w-0">
                        <h4 className="font-bold text-lg text-brand-900">
                            {user ? 'Signed In' : 'Not Signed In'}
                        </h4>
                        <p
                            className="text-sm text-brand-600 truncate"
                            title={user?.email ?? undefined}
                        >
                            {user?.email || 'Not signed in'}
                        </p>
                    </div>
                    {user ? (
                        <button
                            onClick={onSignOut}
                            className="flex shrink-0 whitespace-nowrap items-center gap-2 px-4 py-2 bg-white border border-brand-200 text-brand-700 rounded-xl text-sm font-bold hover:bg-brand-50 transition-colors"
                        >
                            <LogOut className="w-4 h-4" /> Sign Out
                        </button>
                    ) : (
                        <button
                            onClick={onOpenAuth}
                            className="flex items-center gap-2 px-4 py-2 bg-brand-700 text-white rounded-xl text-sm font-bold hover:bg-brand-800 shadow-md transition-all active:scale-95"
                        >
                            <LogIn className="w-4 h-4" /> Sign In / Sign Up
                        </button>
                    )}
                </div>

                {/* Show warning when not signed in */}
                {!user && (
                    <div className="text-xs bg-amber-50 text-amber-800 p-3 rounded-lg border border-amber-100 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <p>
                            Sign in to access your profile settings and back up your memories across
                            devices.
                        </p>
                    </div>
                )}
            </div>

            {/* Only show profile settings when signed in */}
            {user && (
                <>
                    <div className="w-full h-px bg-brand-100"></div>

                    <VoiceProfileSettings
                        settings={voiceSettings}
                        onUpdateSettings={onUpdateVoiceSettings}
                        entries={entries}
                    />

                    <AiUsageSection />

                    <div className="bg-white border text-brand-900 border-gray-100 rounded-2xl p-6 shadow-sm overflow-hidden">
                        <h4 className="font-bold mb-2 text-lg">Onboarding Tour</h4>
                        <p className="text-sm text-gray-600 mb-6 leading-relaxed max-w-md">
                            Restart the introductory onboarding tour to configure your starting
                            preferences.
                        </p>
                        <button
                            onClick={onResetOnboarding}
                            className="py-3 px-6 bg-brand-50 border border-brand-200 text-brand-700 rounded-xl hover:bg-brand-100 font-bold transition-all shadow-sm flex items-center justify-center gap-2 w-full sm:w-auto"
                        >
                            Restart Onboarding Tour
                        </button>
                    </div>
                </>
            )}
        </div>
    );
};

export default AccountTab;

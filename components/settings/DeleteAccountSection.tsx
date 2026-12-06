import React, { useState } from 'react';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import {
    getReauthMethods,
    reauthenticateCurrentUser,
    type ReauthMethod,
} from '../../services/authService';
import { deleteAccount, finishAccountDeletion } from '../../services/accountService';

/** What the user types to confirm. */
export const DELETE_CONFIRMATION = 'DELETE';

interface DeleteAccountSectionProps {
    uid: string | undefined;
    /** True while a deletion runs, so the parent can keep Settings open. */
    onBusyChange?: (busy: boolean) => void;
}

/**
 * Settings, Data: delete the account and everything in it.
 *
 * The user reads what goes, types DELETE, then confirms it is them (password or
 * Google). The deletion runs right after that confirmation, because the server only
 * accepts a sign-in from the last few minutes. On success this device is cleared and
 * the app reloads to the signed-out screen; on failure the message is shown and
 * nothing here changes.
 */
const DeleteAccountSection: React.FC<DeleteAccountSectionProps> = ({ uid, onBusyChange }) => {
    const [open, setOpen] = useState(false);
    const [methods, setMethods] = useState<ReauthMethod[]>([]);
    const [confirmText, setConfirmText] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const confirmed = confirmText.trim() === DELETE_CONFIRMATION;

    const setBusyState = (value: boolean) => {
        setBusy(value);
        onBusyChange?.(value);
    };

    const openPanel = () => {
        setMethods(getReauthMethods());
        setConfirmText('');
        setPassword('');
        setError(null);
        setOpen(true);
    };

    const closePanel = () => {
        if (busy) return;
        setOpen(false);
        setConfirmText('');
        setPassword('');
        setError(null);
    };

    const run = async (method: ReauthMethod) => {
        if (busy || !confirmed || !uid) return;
        setError(null);
        setBusyState(true);
        try {
            await reauthenticateCurrentUser(method === 'password' ? password : undefined, method);
            await deleteAccount();
        } catch (e) {
            setError(
                e instanceof Error && e.message ? e.message : 'Your account could not be deleted.'
            );
            setPassword('');
            setBusyState(false);
            return;
        }
        // The account is gone on the server: clear this device and leave. This reloads
        // the page, so the busy state stays on until then.
        try {
            await finishAccountDeletion(uid);
        } catch {
            window.location.replace('/');
        }
    };

    return (
        <div className="bg-white border border-red-100 rounded-2xl p-6 shadow-sm overflow-hidden relative">
            <div className="absolute top-0 right-0 p-4 opacity-10 pointer-events-none">
                <AlertTriangle className="w-32 h-32 text-red-500" />
            </div>
            <div className="relative z-10 space-y-4">
                <h4 className="font-bold text-red-700 flex items-center gap-2 text-lg">
                    <AlertTriangle className="w-5 h-5" /> Delete Account
                </h4>
                <p className="text-sm text-gray-600 leading-relaxed max-w-md">
                    Permanently delete your account and everything in it. This cannot be undone.
                </p>

                {!open ? (
                    <button
                        type="button"
                        onClick={openPanel}
                        className="py-3 px-6 bg-red-50 border border-red-200 text-red-700 rounded-xl hover:bg-red-600 hover:text-white font-bold transition-all shadow-sm flex items-center justify-center gap-2 w-full sm:w-auto"
                    >
                        <Trash2 className="w-4 h-4" /> Delete Account
                    </button>
                ) : (
                    <div className="space-y-4 max-w-md">
                        <div className="text-sm text-gray-700 space-y-2">
                            <p className="font-semibold">This permanently deletes:</p>
                            <ul className="list-disc pl-5 space-y-1">
                                <li>all your journal entries and transcripts</li>
                                <li>your audio recordings and images</li>
                                <li>your profile, settings and insights</li>
                                <li>
                                    your Legacy recipients, who lose access to your portal
                                    immediately
                                </li>
                                <li>your account itself</li>
                            </ul>
                            <p className="font-semibold text-red-700">
                                This cannot be undone. Export anything you want to keep first.
                            </p>
                        </div>

                        <label className="block">
                            <span className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-2">
                                Type {DELETE_CONFIRMATION} to confirm
                            </span>
                            <input
                                type="text"
                                autoComplete="off"
                                value={confirmText}
                                onChange={(e) => setConfirmText(e.target.value)}
                                disabled={busy}
                                className="w-full p-3 border border-red-200 rounded-xl text-gray-900 focus:ring-2 focus:ring-red-500 outline-none"
                            />
                        </label>

                        <p className="text-sm text-gray-600">
                            Then confirm it is you. Your account is deleted straight after.
                        </p>

                        {methods.includes('password') && (
                            <form
                                className="space-y-3"
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    void run('password');
                                }}
                            >
                                <label className="block">
                                    <span className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-2">
                                        Account password
                                    </span>
                                    <input
                                        type="password"
                                        autoComplete="current-password"
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        disabled={busy}
                                        className="w-full p-3 border border-red-200 rounded-xl text-gray-900 focus:ring-2 focus:ring-red-500 outline-none"
                                    />
                                </label>
                                <button
                                    type="submit"
                                    disabled={busy || !confirmed || !password}
                                    className="w-full py-3 rounded-xl bg-red-600 text-white font-bold hover:bg-red-700 disabled:opacity-50 flex items-center justify-center gap-2"
                                >
                                    Delete my account
                                </button>
                            </form>
                        )}
                        {methods.includes('google') && (
                            <button
                                type="button"
                                onClick={() => void run('google')}
                                disabled={busy || !confirmed}
                                className="w-full py-3 rounded-xl border border-red-200 text-red-700 font-bold hover:bg-red-50 disabled:opacity-50"
                            >
                                Confirm with Google and delete
                            </button>
                        )}
                        {methods.length === 0 && (
                            <p className="text-sm text-gray-600">
                                This account cannot be confirmed here. Sign out and sign in again,
                                then delete the account.
                            </p>
                        )}

                        {busy && (
                            <p
                                className="text-sm font-medium text-gray-700 flex items-center gap-2"
                                role="status"
                            >
                                <Loader2 className="w-4 h-4 animate-spin" /> Deleting your account.
                                Keep this window open.
                            </p>
                        )}
                        <p className="min-h-5 text-sm font-medium text-red-600" role="alert">
                            {error}
                        </p>

                        <button
                            type="button"
                            onClick={closePanel}
                            disabled={busy}
                            className="w-full text-sm font-medium text-gray-500 hover:text-gray-700 disabled:opacity-50"
                        >
                            Cancel
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};

export default DeleteAccountSection;

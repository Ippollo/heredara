import React, { useState } from 'react';
import { Lock, Loader2 } from 'lucide-react';
import { isValidPin, PIN_LENGTH } from '../../services/appLock';
import { AUTO_LOCK_IDLE_MS } from '../../hooks/useIdleLock';
import DeleteAccountSection from './DeleteAccountSection';
import ExportJournalSection from './ExportJournalSection';

interface PrivacyDataTabProps {
    hasPasscode: boolean;
    /** Set or change (a PIN) or remove (null) the passcode; throws with a user-facing message. */
    onUpdatePasscode: (newCode: string | null, currentCode?: string) => Promise<void>;
    uid: string | undefined;
    /** True while the account is being deleted. */
    onDeletingChange?: (deleting: boolean) => void;
}

type Mode = 'idle' | 'set' | 'remove';

const PinInput: React.FC<{
    label: string;
    value: string;
    onChange: (value: string) => void;
    autoFocus?: boolean;
}> = ({ label, value, onChange, autoFocus }) => (
    <label className="block">
        <span className="block text-xs font-bold text-gray-600 uppercase tracking-widest mb-2">
            {label}
        </span>
        <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={PIN_LENGTH}
            className="w-full p-3 border border-gray-200 rounded-xl text-center tracking-[1em] font-bold text-2xl text-brand-900 focus:ring-2 focus:ring-brand-500 outline-none"
            value={value}
            onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
            placeholder="...."
            autoFocus={autoFocus}
        />
    </label>
);

const PrivacyDataTab: React.FC<PrivacyDataTabProps> = ({
    hasPasscode,
    onUpdatePasscode,
    uid,
    onDeletingChange,
}) => {
    const [mode, setMode] = useState<Mode>('idle');
    const [currentInput, setCurrentInput] = useState('');
    const [newInput, setNewInput] = useState('');
    const [confirmInput, setConfirmInput] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);

    const reset = (next: Mode = 'idle') => {
        setMode(next);
        setCurrentInput('');
        setNewInput('');
        setConfirmInput('');
        setError(null);
    };

    const save = async () => {
        if (hasPasscode && !isValidPin(currentInput)) {
            setError('Enter your current passcode.');
            return;
        }
        if (mode === 'set') {
            if (!isValidPin(newInput)) {
                setError(`The new passcode must be ${PIN_LENGTH} digits.`);
                return;
            }
            if (newInput !== confirmInput) {
                setError('The passcodes do not match.');
                return;
            }
        }
        setIsSaving(true);
        setError(null);
        try {
            await onUpdatePasscode(mode === 'set' ? newInput : null, currentInput || undefined);
            reset();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not save the passcode.');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
            <div
                className={`border rounded-2xl p-6 ${
                    hasPasscode ? 'bg-green-50 border-green-100' : 'bg-brand-50 border-brand-100'
                }`}
            >
                <div className="flex items-start gap-5">
                    <div
                        className={`p-4 rounded-full shadow-sm ${
                            hasPasscode ? 'bg-white text-green-600' : 'bg-white text-gray-400'
                        }`}
                    >
                        <Lock className="w-8 h-8" />
                    </div>
                    <div className="flex-1">
                        <h4
                            className={`font-bold text-xl mb-1 ${
                                hasPasscode ? 'text-green-900' : 'text-brand-900'
                            }`}
                        >
                            {hasPasscode ? 'App lock is on' : 'App lock is off'}
                        </h4>
                        <p
                            className={`text-sm leading-relaxed mb-2 ${
                                hasPasscode ? 'text-green-700' : 'text-brand-600'
                            }`}
                        >
                            {hasPasscode
                                ? `The app asks for your ${PIN_LENGTH}-digit passcode when it opens, and locks itself after ${AUTO_LOCK_IDLE_MS / 60000} minutes without use.`
                                : `Set a ${PIN_LENGTH}-digit passcode to lock the app on your devices.`}
                        </p>
                        <p className="text-xs leading-relaxed text-gray-500 mb-6">
                            Your entries are stored in your private cloud account, protected by
                            sign-in and access rules. The passcode only hides the app behind a lock
                            screen; it does not encrypt anything. If you forget it, choose "Forgot
                            passcode?" on the lock screen and confirm it is you by signing in again.
                        </p>

                        {mode !== 'idle' ? (
                            <div className="space-y-4 bg-white p-5 rounded-xl border border-gray-100 shadow-sm">
                                {hasPasscode && (
                                    <PinInput
                                        label="Current Passcode"
                                        value={currentInput}
                                        onChange={setCurrentInput}
                                        autoFocus
                                    />
                                )}
                                {mode === 'set' && (
                                    <>
                                        <PinInput
                                            label="New Passcode"
                                            value={newInput}
                                            onChange={setNewInput}
                                            autoFocus={!hasPasscode}
                                        />
                                        <PinInput
                                            label="Confirm New Passcode"
                                            value={confirmInput}
                                            onChange={setConfirmInput}
                                        />
                                    </>
                                )}
                                {error && (
                                    <p
                                        className="text-xs text-red-700 font-bold bg-red-50 p-2 rounded"
                                        role="alert"
                                    >
                                        {error}
                                    </p>
                                )}
                                <div className="flex gap-3 pt-2">
                                    <button
                                        type="button"
                                        onClick={() => reset()}
                                        disabled={isSaving}
                                        className="flex-1 py-3 text-sm font-bold text-gray-500 hover:bg-gray-100 rounded-lg transition-colors"
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        onClick={save}
                                        disabled={isSaving}
                                        className={`flex-1 py-3 text-sm font-bold text-white rounded-lg shadow-md transition-all active:scale-95 flex items-center justify-center gap-2 disabled:opacity-70 ${
                                            mode === 'remove'
                                                ? 'bg-red-600 hover:bg-red-700'
                                                : 'bg-brand-600 hover:bg-brand-700'
                                        }`}
                                    >
                                        {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                                        {mode === 'remove' ? 'Remove Passcode' : 'Save Passcode'}
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="flex flex-wrap gap-3">
                                <button
                                    type="button"
                                    onClick={() => reset('set')}
                                    className="px-6 py-3 bg-brand-600 text-white rounded-xl font-bold text-sm hover:bg-brand-700 shadow-md hover:shadow-lg transition-all active:scale-95"
                                >
                                    {hasPasscode ? 'Change Passcode' : 'Set Passcode'}
                                </button>
                                {hasPasscode && (
                                    <button
                                        type="button"
                                        onClick={() => reset('remove')}
                                        className="px-6 py-3 bg-white border border-red-200 text-red-600 rounded-xl font-bold text-sm hover:bg-red-50 hover:border-red-300 shadow-sm transition-all"
                                    >
                                        Remove Passcode
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
            {/* Data actions follow the app lock: export, then deleting the account last. */}
            <ExportJournalSection />
            <DeleteAccountSection uid={uid} onBusyChange={onDeletingChange} />
        </div>
    );
};

export default PrivacyDataTab;

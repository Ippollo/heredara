import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Lock, Delete, LogOut, Loader2 } from 'lucide-react';
import { HeredaraLogo } from './HeredaraLogo';
import { PIN_LENGTH } from '../services/appLock';
import {
    getReauthMethods,
    reauthenticateCurrentUser,
    type ReauthMethod,
} from '../services/authService';

interface LockScreenProps {
    /** Resolves true if the PIN is correct (the parent then hides this screen). */
    onUnlock: (code: string) => Promise<boolean>;
    onSignOut: () => void;
    /**
     * Forgotten passcode: removes the lock after the person has re-authenticated.
     * Rejects with a user-facing Error (and the app stays locked) if it fails.
     * Without it the "Forgot passcode?" link is not shown.
     */
    onResetPasscode?: () => Promise<void>;
}

const LockScreen: React.FC<LockScreenProps> = ({ onUnlock, onSignOut, onResetPasscode }) => {
    const [input, setInput] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [isChecking, setIsChecking] = useState(false);
    const busyRef = useRef(false);
    // Mirrors `input` so key handlers see the latest digits between renders.
    const inputRef = useRef('');

    const [resetOpen, setResetOpen] = useState(false);
    const [methods, setMethods] = useState<ReauthMethod[]>([]);
    const [password, setPassword] = useState('');
    const [resetError, setResetError] = useState<string | null>(null);
    const [resetBusy, setResetBusy] = useState(false);
    const forgotRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const passwordRef = useRef<HTMLInputElement>(null);

    const submit = useCallback(
        async (code: string) => {
            busyRef.current = true;
            setIsChecking(true);
            let ok = false;
            try {
                ok = await onUnlock(code);
            } catch (e) {
                console.error('Unlock failed', e);
            }
            busyRef.current = false;
            setIsChecking(false);
            if (!ok) {
                inputRef.current = '';
                setInput('');
                setError('Incorrect passcode. Try again.');
            }
        },
        [onUnlock]
    );

    const setDigits = (value: string) => {
        inputRef.current = value;
        setInput(value);
    };

    const addDigit = useCallback(
        (digit: string) => {
            if (busyRef.current || inputRef.current.length >= PIN_LENGTH) return;
            setError(null);
            const next = inputRef.current + digit;
            setDigits(next);
            if (next.length === PIN_LENGTH) void submit(next);
        },
        [submit]
    );

    const backspace = useCallback(() => {
        if (busyRef.current) return;
        setDigits(inputRef.current.slice(0, -1));
    }, []);

    // Keyboard: digits (top row and numpad) and Backspace. The PIN submits by
    // itself at four digits, so there is no Enter action. Off while the reset
    // panel is open, so typing a password is not swallowed.
    useEffect(() => {
        if (resetOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (/^[0-9]$/.test(e.key)) {
                e.preventDefault();
                addDigit(e.key);
            } else if (e.key === 'Backspace') {
                e.preventDefault();
                backspace();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [addDigit, backspace, resetOpen]);

    const openReset = () => {
        setMethods(getReauthMethods());
        setPassword('');
        setResetError(null);
        setDigits('');
        setError(null);
        setResetOpen(true);
    };

    const closeReset = () => {
        if (resetBusy) return;
        setResetOpen(false);
        setPassword('');
        setResetError(null);
    };

    // Focus moves into the panel when it opens and back to the link when it closes.
    const firstRun = useRef(true);
    useEffect(() => {
        if (firstRun.current) {
            firstRun.current = false;
            return;
        }
        if (resetOpen) {
            (passwordRef.current ?? panelRef.current?.querySelector('button'))?.focus();
        } else {
            forgotRef.current?.focus();
        }
    }, [resetOpen]);

    const runReset = async (method: ReauthMethod) => {
        if (resetBusy) return;
        setResetError(null);
        setResetBusy(true);
        try {
            await reauthenticateCurrentUser(method === 'password' ? password : undefined, method);
            await onResetPasscode?.();
            // The parent hides this screen once the lock is gone.
        } catch (e) {
            setResetError(
                e instanceof Error && e.message ? e.message : 'Could not reset the passcode.'
            );
        } finally {
            setResetBusy(false);
            setPassword('');
        }
    };

    const keyClass =
        'w-full aspect-square flex items-center justify-center text-2xl font-serif font-medium text-brand-800 bg-white rounded-full shadow-sm hover:bg-brand-50 active:bg-brand-100 transition-all active:scale-95 border border-brand-100 disabled:opacity-50';

    // Topmost layer (z-120): above dialogs (z-100) and status messages (z-110), so
    // nothing from the app shows while it is locked.
    return (
        <div
            className="fixed inset-0 z-120 bg-brand-50 overflow-y-auto animate-in fade-in duration-500"
            role="dialog"
            aria-modal="true"
            aria-label="App locked"
        >
            <div className="min-h-full flex flex-col items-center justify-center py-8">
                <div className="flex flex-col items-center space-y-8 w-full max-w-sm px-8">
                    <div className="flex flex-col items-center space-y-4">
                        <div className="p-4 bg-brand-600 rounded-2xl shadow-xl shadow-brand-200">
                            <HeredaraLogo className="w-8 h-8 text-white" />
                        </div>
                        <h1 className="font-serif text-2xl font-bold text-brand-900">
                            Welcome Back
                        </h1>
                        <p className="text-brand-600 text-sm font-medium uppercase tracking-widest flex items-center gap-2">
                            <Lock className="w-3 h-3" /> Enter your passcode
                        </p>
                    </div>

                    {resetOpen ? (
                        <div
                            ref={panelRef}
                            className="w-full bg-white p-5 rounded-2xl border border-brand-100 shadow-sm space-y-4"
                        >
                            <h2 className="font-serif text-lg font-bold text-brand-900">
                                Reset your passcode
                            </h2>
                            <p className="text-sm text-brand-600">
                                Confirm it is you by signing in again. The passcode is removed, and
                                you can set a new one in Settings, Privacy.
                            </p>
                            {methods.includes('password') && (
                                <form
                                    className="space-y-3"
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        void runReset('password');
                                    }}
                                >
                                    <label className="block">
                                        <span className="block text-xs font-bold text-brand-600 uppercase tracking-widest mb-2">
                                            Account password
                                        </span>
                                        <input
                                            ref={passwordRef}
                                            type="password"
                                            autoComplete="current-password"
                                            value={password}
                                            onChange={(e) => setPassword(e.target.value)}
                                            disabled={resetBusy}
                                            className="w-full p-3 border border-brand-200 rounded-xl text-brand-900 focus:ring-2 focus:ring-brand-500 outline-none"
                                        />
                                    </label>
                                    <button
                                        type="submit"
                                        disabled={resetBusy || !password}
                                        className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold hover:bg-brand-700 disabled:opacity-50 flex items-center justify-center gap-2"
                                    >
                                        {resetBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                                        Confirm and reset
                                    </button>
                                </form>
                            )}
                            {methods.includes('google') && (
                                <button
                                    type="button"
                                    onClick={() => void runReset('google')}
                                    disabled={resetBusy}
                                    className="w-full py-3 rounded-xl border border-brand-200 text-brand-800 font-semibold hover:bg-brand-50 disabled:opacity-50"
                                >
                                    Continue with Google
                                </button>
                            )}
                            {methods.length === 0 && (
                                <p className="text-sm text-brand-600">
                                    This account cannot be confirmed here. Sign out and sign in
                                    again, then reset the passcode.
                                </p>
                            )}
                            <p className="min-h-5 text-sm font-medium text-red-600" role="alert">
                                {resetError}
                            </p>
                            <button
                                type="button"
                                onClick={closeReset}
                                disabled={resetBusy}
                                className="w-full text-sm font-medium text-brand-600 hover:text-brand-700 disabled:opacity-50"
                            >
                                Cancel
                            </button>
                        </div>
                    ) : (
                        <>
                            {/* Dots Display */}
                            <div className="flex flex-col items-center my-8">
                                <div className="flex gap-4" aria-hidden="true">
                                    {Array.from({ length: PIN_LENGTH }, (_, idx) => (
                                        <div
                                            key={idx}
                                            className={`w-4 h-4 rounded-full border-2 transition-all duration-300 ${
                                                idx < input.length
                                                    ? 'bg-brand-600 border-brand-600 scale-110'
                                                    : error
                                                      ? 'border-red-400 bg-transparent'
                                                      : 'border-brand-200 bg-transparent'
                                            }`}
                                        />
                                    ))}
                                </div>
                                <span className="sr-only" role="status">
                                    {input.length} of {PIN_LENGTH} digits entered
                                </span>
                                <p
                                    className="h-5 mt-4 text-sm font-medium text-red-600"
                                    role="alert"
                                    aria-live="assertive"
                                >
                                    {error}
                                </p>
                            </div>

                            {/* Keypad */}
                            <div className="grid grid-cols-3 gap-6 w-full">
                                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((num) => (
                                    <button
                                        key={num}
                                        type="button"
                                        onClick={() => addDigit(num)}
                                        disabled={isChecking}
                                        className={keyClass}
                                    >
                                        {num}
                                    </button>
                                ))}
                                <div /> {/* Spacer */}
                                <button
                                    type="button"
                                    onClick={() => addDigit('0')}
                                    disabled={isChecking}
                                    className={keyClass}
                                >
                                    0
                                </button>
                                <button
                                    type="button"
                                    onClick={backspace}
                                    disabled={isChecking}
                                    aria-label="Delete last digit"
                                    className="w-full aspect-square flex items-center justify-center text-brand-600 hover:text-brand-800 active:text-brand-800 transition-colors"
                                >
                                    <Delete className="w-6 h-6" />
                                </button>
                            </div>
                        </>
                    )}

                    <div className="pt-6 flex flex-col items-center gap-3">
                        {onResetPasscode && !resetOpen && (
                            <button
                                ref={forgotRef}
                                type="button"
                                onClick={openReset}
                                className="text-sm font-medium text-brand-600 underline hover:text-brand-800"
                            >
                                Forgot passcode?
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={onSignOut}
                            className="flex items-center gap-2 text-sm font-medium text-brand-600 hover:text-brand-700"
                        >
                            <LogOut className="w-4 h-4" /> Sign out
                        </button>
                        <p className="text-xs text-brand-600 text-center">
                            The passcode locks the app on this device. It does not encrypt your
                            entries.
                        </p>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LockScreen;

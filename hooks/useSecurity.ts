import { useState, useEffect, useCallback } from 'react';
import { User } from 'firebase/auth';
import {
    checkPin,
    computeValidator,
    generateSalt,
    isValidPin,
    lockStorageKeys,
} from '../services/appLock';
import { getUserProfile, saveSecuritySettings } from '../services/dbService';

type LockConfig = { salt: string; validator: string } | null;

const readLocal = (uid: string): LockConfig => {
    const keys = lockStorageKeys(uid);
    const salt = localStorage.getItem(keys.salt);
    const validator = localStorage.getItem(keys.validator);
    return salt && validator ? { salt, validator } : null;
};

const writeLocal = (uid: string, config: LockConfig) => {
    const keys = lockStorageKeys(uid);
    if (config) {
        localStorage.setItem(keys.salt, config.salt);
        localStorage.setItem(keys.validator, config.validator);
    } else {
        localStorage.removeItem(keys.salt);
        localStorage.removeItem(keys.validator);
    }
};

/**
 * The app lock. A passcode (4-digit PIN) only hides the app behind the lock
 * screen; it does not encrypt anything. Its salt and validator live in
 * localStorage and in the user profile (`security`), so the lock follows the user
 * to a new device and comes back after signing out and in again.
 */
export function useSecurity(user: User | null) {
    const uid = user?.uid ?? null;
    const [lock, setLock] = useState<LockConfig>(null);
    const [isLocked, setIsLocked] = useState(false);
    // The uid whose lock state has been worked out. Until it matches the current
    // user, isAppLoaded is false, so the app is never shown unlocked for a user who
    // has a passcode.
    const [resolvedFor, setResolvedFor] = useState<string | null | undefined>(undefined);

    useEffect(() => {
        let cancelled = false;
        setLock(null);
        setIsLocked(false);

        if (!uid) {
            setResolvedFor(null);
            return;
        }

        const local = readLocal(uid);
        if (local) {
            setLock(local);
            setIsLocked(true);
            setResolvedFor(uid);
        }

        // The profile is the source of truth when it can be read: it carries the
        // lock to a new device, and a passcode changed or removed elsewhere.
        // getUserProfile returns null on failure; then the local copy stands.
        (async () => {
            const profile = await getUserProfile().catch((): null => null);
            if (cancelled) return;
            const security = profile?.security;
            if (security) {
                const cloud: LockConfig =
                    security.salt && security.validator
                        ? { salt: security.salt, validator: security.validator }
                        : null;
                writeLocal(uid, cloud);
                setLock(cloud);
                if (!cloud) setIsLocked(false);
                else if (!local) setIsLocked(true);
            }
            setResolvedFor(uid);
        })();

        return () => {
            cancelled = true;
        };
    }, [uid]);

    const handleUnlock = useCallback(
        async (code: string): Promise<boolean> => {
            if (!lock) return false;
            const ok = await checkPin(code, lock.salt, lock.validator);
            if (ok) setIsLocked(false);
            return ok;
        },
        [lock]
    );

    const lockApp = useCallback(() => {
        if (lock) setIsLocked(true);
    }, [lock]);

    /**
     * Clear in-memory lock state on sign-out. The stored salt and validator stay
     * (localStorage and profile), so signing back in shows the lock screen again.
     */
    const resetSecurity = () => {
        setLock(null);
        setIsLocked(false);
    };

    /**
     * Set, change (newCode) or remove (null) the passcode. When one is set,
     * currentCode must match it. Saves to the profile first and only then
     * applies the change here; throws an Error with a message for the user if
     * anything fails, in which case nothing changed on this device.
     */
    const updatePasscodeConfig = async (
        newCode: string | null,
        currentCode?: string
    ): Promise<void> => {
        if (!uid) throw new Error('You must be signed in.');
        if (lock && !(await checkPin(currentCode ?? '', lock.salt, lock.validator))) {
            throw new Error('The current passcode is incorrect.');
        }
        if (newCode !== null && !isValidPin(newCode)) {
            throw new Error('Passcode must be 4 digits.');
        }

        let next: LockConfig = null;
        if (newCode !== null) {
            const salt = generateSalt();
            next = { salt, validator: await computeValidator(newCode, salt) };
        }

        try {
            await saveSecuritySettings(next ?? { salt: '', validator: '' });
        } catch (e) {
            console.error('Saving the passcode failed', e);
            throw new Error(
                'Could not save the passcode to your account. Check your connection and try again.',
                { cause: e }
            );
        }

        writeLocal(uid, next);
        setLock(next);
        if (!next) setIsLocked(false);
    };

    /**
     * Forgotten passcode: removes the lock without the old code. Only call it
     * right after the person re-authenticated (reauthenticateCurrentUser), which
     * is what proves they own the account. Clears the profile copy first (throws
     * a user-facing Error and stays locked if that fails), then the local copy,
     * then unlocks.
     */
    const resetPasscodeAfterReauth = async (): Promise<void> => {
        if (!uid) throw new Error('You must be signed in.');
        try {
            await saveSecuritySettings({ salt: '', validator: '' });
        } catch (e) {
            console.error('Resetting the passcode failed', e);
            throw new Error(
                'Could not remove the passcode from your account. Check your connection and try again.',
                { cause: e }
            );
        }
        writeLocal(uid, null);
        setLock(null);
        setIsLocked(false);
    };

    return {
        isLocked,
        isAppLoaded: resolvedFor === uid,
        hasPasscode: !!lock,
        handleUnlock,
        lockApp,
        resetSecurity,
        updatePasscodeConfig,
        resetPasscodeAfterReauth,
    };
}

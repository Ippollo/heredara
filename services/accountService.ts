/**
 * accountService - Deleting the signed-in user's account.
 *
 * The server does the deleting (the `deleteAccount` callable in
 * functions/accountDeletion.ts: data, Legacy portal access, then the Auth user). This
 * module calls it, maps its errors to stable codes, and afterwards removes what this
 * device still holds for the account before returning to the signed-out screen.
 */
import { clearIndexedDbPersistence, terminate } from 'firebase/firestore';
import { auth, db, deleteAccountCallable } from './firebaseConfig';
import { deleteAllSessionsForUser, findRecoverableSessions } from './recordingSessionStore';
import { loadTextDraft } from './unsavedWork';
import { emitStatusNotice } from './statusNotice';
import { logWarning } from './loggingService';
import { setAccountDeletedNotice } from './accountDeletedNotice';

export type AccountDeletionErrorCode =
    | 'recent-login-required' // the sign-in is too old: confirm it is you again
    | 'protected' // the server refuses to delete this account
    | 'not-signed-in'
    | 'network'
    | 'failed';

const MESSAGES: Record<AccountDeletionErrorCode, string> = {
    'recent-login-required':
        'For your security, please confirm it is you again, then delete the account.',
    protected: 'This account is protected and cannot be deleted from the app.',
    'not-signed-in': 'You are not signed in. Sign in again and retry.',
    network: 'Could not reach the server. Check your connection and try again.',
    failed: 'Your account could not be deleted. Please try again.',
};

/** Thrown by deleteAccount. `code` is stable; `message` is for the user. */
export class AccountDeletionError extends Error {
    readonly code: AccountDeletionErrorCode;
    constructor(code: AccountDeletionErrorCode, message?: string) {
        super(message || MESSAGES[code]);
        this.name = 'AccountDeletionError';
        this.code = code;
    }
}

const mapError = (error: unknown): AccountDeletionError => {
    const e = error as { code?: string; message?: string } | null;
    // Callable errors arrive as `functions/<code>` with the server's message.
    switch (e?.code) {
        case 'functions/failed-precondition':
            return new AccountDeletionError('recent-login-required');
        case 'functions/permission-denied':
            return new AccountDeletionError('protected');
        case 'functions/unauthenticated':
            return new AccountDeletionError('not-signed-in');
        case 'functions/unavailable':
        case 'functions/deadline-exceeded':
            return new AccountDeletionError('network');
        case 'functions/internal':
            // The server's message says how far it got (see accountDeletion.ts).
            return new AccountDeletionError(
                'failed',
                e.message && e.message !== 'internal' ? e.message : undefined
            );
        default:
            return new AccountDeletionError('failed');
    }
};

/**
 * Deletes the signed-in account and all its data on the server. Call it right after
 * reauthenticateCurrentUser: the server requires a sign-in from the last few minutes
 * and answers `recent-login-required` otherwise. Throws AccountDeletionError.
 */
export const deleteAccount = async (): Promise<void> => {
    if (!auth.currentUser) throw new AccountDeletionError('not-signed-in');
    try {
        const result = await deleteAccountCallable();
        if (!result.data?.ok) throw new AccountDeletionError('failed');
    } catch (error) {
        if (error instanceof AccountDeletionError) throw error;
        const mapped = mapError(error);
        logWarning('Account deletion failed', { code: (error as { code?: string })?.code });
        throw mapped;
    }
};

// localStorage keys that are not per user but hold account content.
const SHARED_CONTENT_KEYS = ['heredara_biographer_cache_v1'];

// Per-user display preferences that hold no journal content. Sign-out keeps them, so
// signing back in doesn't reset the theme, image style or microphone or flash the onboarding tour.
const PREFERENCE_KEY_PREFIXES = [
    'heredara_theme_',
    'heredara_memoryscape_defaults_',
    'heredara_microphone_',
    'vocal_journal_onboarding_completed_',
];

// The old local journal database (before Firestore); removed if it is still there.
const OLD_LOCAL_DB = 'VocalJournalDB';

/**
 * Removes what this device holds for `uid`: every localStorage key that contains the
 * uid (settings, caches, passcode lock, pinned insights, theme, legacy config copy),
 * the shared content caches, and its unsaved recordings. Other accounts' keys on
 * this device are kept. Each step is best effort. Sign-out passes `keepRecordings` so an
 * unsaved recording survives (recovery offers it to this uid on the next sign-in), and
 * `keepPreferences` so display preferences (theme, image style, microphone, onboarding done) stay.
 */
export const clearLocalAccountData = async (
    uid: string,
    options: { keepRecordings?: boolean; keepPreferences?: boolean } = {}
): Promise<void> => {
    try {
        const keys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (!key || !(key.includes(uid) || SHARED_CONTENT_KEYS.includes(key))) continue;
            const isPreference = PREFERENCE_KEY_PREFIXES.some((p) => key === `${p}${uid}`);
            if (options.keepPreferences && isPreference) continue;
            keys.push(key);
        }
        keys.forEach((key) => localStorage.removeItem(key));
    } catch {
        // Storage unavailable: nothing to clear.
    }
    if (!options.keepRecordings) {
        try {
            await deleteAllSessionsForUser(uid);
        } catch {
            logWarning('Could not clear unsaved recordings after account deletion');
        }
    }
    try {
        indexedDB?.deleteDatabase(OLD_LOCAL_DB);
    } catch {
        // Not there or not allowed.
    }
};

/** Drops the Firestore offline cache. Another tab holding it open makes this fail. */
const dropFirestoreCache = async (): Promise<void> => {
    try {
        await terminate(db);
        await clearIndexedDbPersistence(db);
    } catch {
        // Another tab still has the cache open; it holds no access once signed out.
    }
};

const SIGN_OUT_NOTICE_MS = 3000;
const CACHE_CLEAR_TIMEOUT_MS = 3000;

/**
 * Before signing out: if this user has an unsent text draft or an unfinished recording
 * on this device, say what happens to it. The draft is removed after the notice; the
 * recording is kept. Waits briefly so the notice can be read. Never throws.
 */
export const announceSignOutEffects = async (uid: string): Promise<void> => {
    try {
        const hasDraft = loadTextDraft(uid).trim().length > 0;
        const hasRecording = (await findRecoverableSessions(uid)).length > 0;
        if (!hasDraft && !hasRecording) return;
        const parts: string[] = [];
        if (hasDraft) parts.push('Your unsent text draft will be removed from this device.');
        if (hasRecording) {
            parts.push('Your unfinished recording stays saved for when you sign back in.');
        }
        if (emitStatusNotice('idle', parts.join(' '))) {
            await new Promise((resolve) => setTimeout(resolve, SIGN_OUT_NOTICE_MS));
        }
    } catch {
        // No notice then; signing out goes on.
    }
};

/**
 * After signing out: remove this user's local copies (everything Delete Account removes
 * except unsaved recordings), drop the Firestore offline cache, and reload so the next
 * user starts clean. Never throws, so a failure here cannot undo the sign-out.
 */
export const clearDeviceAfterSignOut = async (
    uid: string,
    reload: () => void = () => window.location.replace('/')
): Promise<void> => {
    try {
        await clearLocalAccountData(uid, { keepRecordings: true, keepPreferences: true });
    } catch {
        logWarning('Could not clear local data after sign-out');
    }
    // Offline or blocked: do not hold the reload up for the cache.
    await Promise.race([
        dropFirestoreCache(),
        new Promise((resolve) => setTimeout(resolve, CACHE_CLEAR_TIMEOUT_MS)),
    ]);
    try {
        reload();
    } catch {
        // Nothing more to do.
    }
};

/**
 * After the server deleted the account: sign out, clear this device, drop the
 * Firestore offline cache, and reload to the signed-out screen, which shows a
 * short "Your account was deleted" notice.
 */
export const finishAccountDeletion = async (
    uid: string,
    reload: () => void = () => window.location.replace('/')
): Promise<void> => {
    try {
        await auth.signOut();
    } catch {
        // The Auth user is already gone; the local session is cleared on reload anyway.
    }
    await clearLocalAccountData(uid);
    await dropFirestoreCache();
    setAccountDeletedNotice();
    reload();
};

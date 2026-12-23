import {
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    signOut,
    sendPasswordResetEmail,
    sendEmailVerification,
    signInWithPopup,
    reauthenticateWithCredential,
    reauthenticateWithPopup,
    EmailAuthProvider,
    GoogleAuthProvider,
    User,
} from 'firebase/auth';
import { auth } from './firebaseConfig';
import { logWarning } from './loggingService';
import { announceSignOutEffects, clearDeviceAfterSignOut } from './accountService';

// --- Auth Providers ---
const googleProvider = new GoogleAuthProvider();

// --- Error Handling ---
const withErrorHandling = async <T>(operation: () => Promise<T>, context: string): Promise<T> => {
    try {
        return await operation();
    } catch (error) {
        console.error(`${context}:`, error);
        throw error;
    }
};

// --- Email verification ---
// Nothing waits on a confirmed address; it only lets invites and reset emails arrive.

// Per uid: whether a verification link was sent in this page session.
const verificationSends = new Map<string, Promise<boolean>>();

const sendVerification = (user: User): Promise<void> => {
    const send = (async () => {
        try {
            await sendEmailVerification(user);
        } catch (error) {
            // The code only: never the address.
            logWarning('Email verification send failed', {
                code: (error as { code?: string } | null)?.code,
            });
            throw error;
        }
    })();
    const earlier = verificationSends.get(user.uid) ?? Promise.resolve(false);
    verificationSends.set(
        user.uid,
        send.then(
            () => true,
            () => earlier
        )
    );
    return send;
};

/** True once a link has been sent to this user since the page loaded. */
export const wasVerificationSent = (uid: string): Promise<boolean> =>
    verificationSends.get(uid) ?? Promise.resolve(false);

/** Sends the signed-in user a new verification link. Rejects with Firebase's error. */
export const resendVerificationEmail = async (): Promise<void> => {
    const user = auth.currentUser;
    if (!user) throw new Error('Not signed in');
    await sendVerification(user);
};

/**
 * Re-reads the signed-in user (the link is opened elsewhere) and returns whether the
 * email is verified. Firebase updates the User object in place.
 */
export const reloadEmailVerified = async (): Promise<boolean> => {
    const user = auth.currentUser;
    if (!user) return false;
    await user.reload();
    return user.emailVerified;
};

// --- Auth Actions ---

export const signUpWithEmail = (email: string, pass: string): Promise<User> =>
    withErrorHandling(async () => {
        const { user } = await createUserWithEmailAndPassword(auth, email, pass);
        // Not awaited: a slow or failed email never delays or fails the sign-up.
        void sendVerification(user).catch(() => {});
        return user;
    }, 'Error signing up');

export const signInWithEmail = (email: string, pass: string): Promise<User> =>
    withErrorHandling(
        async () => (await signInWithEmailAndPassword(auth, email, pass)).user,
        'Error signing in'
    );

export const sendPasswordReset = (email: string): Promise<void> =>
    withErrorHandling(() => sendPasswordResetEmail(auth, email), 'Error sending password reset');

export const signInWithGoogle = (): Promise<User> =>
    withErrorHandling(
        async () => (await signInWithPopup(auth, googleProvider)).user,
        'Google sign in error'
    );

/**
 * Signs out, then removes this user's local copies from the device (text draft, Mentor
 * chat, caches, Firestore offline cache) and reloads. Unsaved recordings are kept. If the
 * user has a draft or recording, a short notice is shown first. Clearing never blocks or
 * undoes the sign-out; only signOut itself can throw.
 */
export const logoutUser = async (): Promise<void> => {
    const uid = auth.currentUser?.uid;
    if (uid) await announceSignOutEffects(uid);
    await withErrorHandling(() => signOut(auth), 'Logout error');
    if (uid) await clearDeviceAfterSignOut(uid);
};

// --- Re-authentication ---

export type ReauthMethod = 'password' | 'google';

export type ReauthErrorCode =
    | 'no-user' // nobody is signed in
    | 'no-method' // the account has no provider this app can re-authenticate with
    | 'password-required' // the password method was chosen without a password
    | 'wrong-password'
    | 'popup-closed' // the Google window was closed or cancelled
    | 'popup-blocked' // the browser blocked the Google window
    | 'too-many-requests'
    | 'network'
    | 'account-mismatch' // a different account was used than the one signed in
    | 'unknown';

const REAUTH_MESSAGES: Record<ReauthErrorCode, string> = {
    'no-user': 'You are not signed in. Sign in again and retry.',
    'no-method': 'This account cannot be confirmed here. Sign out and sign in again.',
    'password-required': 'Enter your account password.',
    'wrong-password': 'That password is not correct. Try again.',
    'popup-closed': 'The Google window was closed before you finished. Try again.',
    'popup-blocked':
        'Your browser blocked the Google window. Allow pop-ups for this site and retry.',
    'too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    network: 'Could not reach the sign-in service. Check your connection and try again.',
    'account-mismatch': 'That is not the account you are signed in with. Use the same account.',
    unknown: 'Could not confirm it is you. Try again.',
};

/** Thrown by reauthenticateCurrentUser. `code` is stable; `message` is for the user. */
export class ReauthError extends Error {
    readonly code: ReauthErrorCode;
    constructor(code: ReauthErrorCode) {
        super(REAUTH_MESSAGES[code]);
        this.name = 'ReauthError';
        this.code = code;
    }
}

const mapReauthError = (error: unknown): ReauthError => {
    if (error instanceof ReauthError) return error;
    const code = (error as { code?: string } | null)?.code ?? '';
    switch (code) {
        case 'auth/wrong-password':
        case 'auth/invalid-credential':
        case 'auth/invalid-login-credentials':
            return new ReauthError('wrong-password');
        case 'auth/popup-closed-by-user':
        case 'auth/cancelled-popup-request':
        case 'auth/user-cancelled':
            return new ReauthError('popup-closed');
        case 'auth/popup-blocked':
            return new ReauthError('popup-blocked');
        case 'auth/too-many-requests':
            return new ReauthError('too-many-requests');
        case 'auth/network-request-failed':
            return new ReauthError('network');
        case 'auth/user-mismatch':
            return new ReauthError('account-mismatch');
        default:
            return new ReauthError('unknown');
    }
};

/** The ways the signed-in user can prove who they are (password first). */
export const getReauthMethods = (): ReauthMethod[] => {
    const providers = auth.currentUser?.providerData ?? [];
    const methods: ReauthMethod[] = [];
    if (providers.some((p) => p.providerId === 'password')) methods.push('password');
    if (providers.some((p) => p.providerId === 'google.com')) methods.push('google');
    return methods;
};

/**
 * Proves the current user owns the session by re-authenticating them (not a fresh
 * sign-in, so the session can never switch to another account). Used before
 * sensitive actions such as resetting the app lock or deleting the account.
 *
 * Method: `method` if given; otherwise password when a password is passed, else
 * Google when the account has it. Callers with both providers should let the user
 * pick (see getReauthMethods) and pass `method`. Throws ReauthError, whose `code`
 * and user-facing `message` are listed above. Only the code is logged, never the
 * password or email.
 */
export const reauthenticateCurrentUser = async (
    password?: string,
    method?: ReauthMethod
): Promise<void> => {
    const user = auth.currentUser;
    if (!user) throw new ReauthError('no-user');

    const available = getReauthMethods();
    const chosen: ReauthMethod | undefined =
        method ?? (password ? 'password' : available.includes('google') ? 'google' : 'password');
    if (!available.includes(chosen)) throw new ReauthError('no-method');

    try {
        let result;
        if (chosen === 'password') {
            if (!password) throw new ReauthError('password-required');
            if (!user.email) throw new ReauthError('no-method');
            result = await reauthenticateWithCredential(
                user,
                EmailAuthProvider.credential(user.email, password)
            );
        } else {
            result = await reauthenticateWithPopup(user, googleProvider);
        }
        if (result.user.uid !== user.uid) throw new ReauthError('account-mismatch');
    } catch (error) {
        const mapped = mapReauthError(error);
        // Wrong passwords and closed windows are routine; only log the unexpected.
        if (mapped.code === 'unknown') {
            logWarning('Re-authentication failed', { code: (error as { code?: string })?.code });
        }
        throw mapped;
    }
};

// Anonymous account linking functions removed - guest accounts are no longer supported

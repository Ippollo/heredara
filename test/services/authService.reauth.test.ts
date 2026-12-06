import { describe, it, expect, vi, beforeEach } from 'vitest';

const reauthenticateWithCredential = vi.fn();
const reauthenticateWithPopup = vi.fn();
const credential = vi.fn((email: string, password: string) => ({ email, password }));

vi.mock('firebase/auth', () => ({
    createUserWithEmailAndPassword: vi.fn(),
    signInWithEmailAndPassword: vi.fn(),
    signInWithPopup: vi.fn(),
    signOut: vi.fn(),
    reauthenticateWithCredential: (...a: unknown[]) => reauthenticateWithCredential(...a),
    reauthenticateWithPopup: (...a: unknown[]) => reauthenticateWithPopup(...a),
    EmailAuthProvider: { credential: (e: string, p: string) => credential(e, p) },
    GoogleAuthProvider: vi.fn(function (this: any) {
        this.providerId = 'google.com';
    }),
}));

const mockAuth: { currentUser: any } = { currentUser: null };
vi.mock('../../services/firebaseConfig', () => ({
    get auth() {
        return mockAuth;
    },
}));

const logWarning = vi.fn();
vi.mock('../../services/loggingService', () => ({
    logWarning: (...a: unknown[]) => logWarning(...a),
}));

import {
    getReauthMethods,
    reauthenticateCurrentUser,
    ReauthError,
} from '../../services/authService';

const userWith = (...providers: string[]) => ({
    uid: 'u1',
    email: 'me@example.com',
    providerData: providers.map((providerId) => ({ providerId })),
});

const failWith = async (promise: Promise<unknown>) => {
    try {
        await promise;
    } catch (e) {
        return e as ReauthError;
    }
    throw new Error('expected rejection');
};

beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.currentUser = userWith('password');
    reauthenticateWithCredential.mockResolvedValue({ user: { uid: 'u1' } });
    reauthenticateWithPopup.mockResolvedValue({ user: { uid: 'u1' } });
});

describe('getReauthMethods', () => {
    it('lists the providers of the current user', () => {
        mockAuth.currentUser = userWith('google.com', 'password');
        expect(getReauthMethods()).toEqual(['password', 'google']);
        mockAuth.currentUser = userWith('google.com');
        expect(getReauthMethods()).toEqual(['google']);
        mockAuth.currentUser = null;
        expect(getReauthMethods()).toEqual([]);
    });
});

describe('reauthenticateCurrentUser: provider selection', () => {
    it('re-authenticates a password account with its credential', async () => {
        await reauthenticateCurrentUser('secret');
        expect(credential).toHaveBeenCalledWith('me@example.com', 'secret');
        expect(reauthenticateWithCredential).toHaveBeenCalledTimes(1);
        expect(reauthenticateWithPopup).not.toHaveBeenCalled();
    });

    it('uses the Google popup for a Google-only account', async () => {
        mockAuth.currentUser = userWith('google.com');
        await reauthenticateCurrentUser();
        expect(reauthenticateWithPopup).toHaveBeenCalledTimes(1);
        expect(reauthenticateWithCredential).not.toHaveBeenCalled();
    });

    it('lets the caller choose when the account has both', async () => {
        mockAuth.currentUser = userWith('password', 'google.com');
        await reauthenticateCurrentUser(undefined, 'google');
        expect(reauthenticateWithPopup).toHaveBeenCalledTimes(1);
        await reauthenticateCurrentUser('pw', 'password');
        expect(reauthenticateWithCredential).toHaveBeenCalledTimes(1);
    });

    it('rejects a method the account does not have', async () => {
        const err = await failWith(reauthenticateCurrentUser(undefined, 'google'));
        expect(err.code).toBe('no-method');
        expect(reauthenticateWithPopup).not.toHaveBeenCalled();
    });

    it('needs a password for the password method', async () => {
        const err = await failWith(reauthenticateCurrentUser());
        expect(err.code).toBe('password-required');
        expect(reauthenticateWithCredential).not.toHaveBeenCalled();
    });

    it('rejects when nobody is signed in', async () => {
        mockAuth.currentUser = null;
        expect((await failWith(reauthenticateCurrentUser('x'))).code).toBe('no-user');
    });
});

describe('reauthenticateCurrentUser: safety and errors', () => {
    it('rejects when the reauthenticated uid differs from the current one', async () => {
        reauthenticateWithCredential.mockResolvedValue({ user: { uid: 'someone-else' } });
        const err = await failWith(reauthenticateCurrentUser('pw'));
        expect(err).toBeInstanceOf(ReauthError);
        expect(err.code).toBe('account-mismatch');
    });

    it.each([
        ['auth/wrong-password', 'wrong-password'],
        ['auth/invalid-credential', 'wrong-password'],
        ['auth/popup-closed-by-user', 'popup-closed'],
        ['auth/cancelled-popup-request', 'popup-closed'],
        ['auth/popup-blocked', 'popup-blocked'],
        ['auth/too-many-requests', 'too-many-requests'],
        ['auth/network-request-failed', 'network'],
        ['auth/user-mismatch', 'account-mismatch'],
        ['auth/something-new', 'unknown'],
    ])('maps %s to %s', async (firebaseCode, code) => {
        reauthenticateWithCredential.mockRejectedValue({ code: firebaseCode });
        const err = await failWith(reauthenticateCurrentUser('pw'));
        expect(err.code).toBe(code);
        expect(err.message.length).toBeGreaterThan(0);
    });

    it('never logs the password or email', async () => {
        reauthenticateWithCredential.mockRejectedValue({
            code: 'auth/odd',
            message: 'me@example.com',
        });
        await failWith(reauthenticateCurrentUser('hunter2'));
        const logged = JSON.stringify(logWarning.mock.calls);
        expect(logged).not.toContain('hunter2');
        expect(logged).not.toContain('me@example.com');
    });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    signUpWithEmail,
    signInWithEmail,
    signInWithGoogle,
    logoutUser,
    sendPasswordReset,
    resendVerificationEmail,
    reloadEmailVerified,
    wasVerificationSent,
} from '../../services/authService';
import * as firebaseAuth from 'firebase/auth';
import * as firebaseConfig from '../../services/firebaseConfig';

// Mock Firebase Auth
vi.mock('firebase/auth', () => ({
    createUserWithEmailAndPassword: vi.fn(),
    signInWithEmailAndPassword: vi.fn(),
    signInWithPopup: vi.fn(),
    signOut: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    sendEmailVerification: vi.fn(),
    // Vitest 4: a constructor mock needs a function (not arrow) implementation
    GoogleAuthProvider: vi.fn(function (this: any) {
        this.providerId = 'google.com';
    }),
}));

const clearDeviceAfterSignOut = vi.fn();
const announceSignOutEffects = vi.fn();
vi.mock('../../services/accountService', () => ({
    clearDeviceAfterSignOut: (...a: unknown[]) => clearDeviceAfterSignOut(...a),
    announceSignOutEffects: (...a: unknown[]) => announceSignOutEffects(...a),
}));

const logWarning = vi.fn();
vi.mock('../../services/loggingService', () => ({
    logWarning: (...a: unknown[]) => logWarning(...a),
}));

// Mock Firebase config
vi.mock('../../services/firebaseConfig', () => ({
    auth: {
        currentUser: null,
    },
}));

describe('authService', () => {
    const mockUser = {
        uid: 'test-user-123',
        email: 'test@example.com',
        displayName: 'Test User',
    };

    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('signUpWithEmail', () => {
        it('successfully creates a new user with email and password', async () => {
            const mockCredential = { user: mockUser };
            vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue(
                mockCredential as any
            );

            const result = await signUpWithEmail('test@example.com', 'password123');

            expect(firebaseAuth.createUserWithEmailAndPassword).toHaveBeenCalledWith(
                expect.anything(),
                'test@example.com',
                'password123'
            );
            expect(result).toEqual(mockUser);
        });

        it('throws error when email is already in use', async () => {
            const authError = new Error('Firebase: Error (auth/email-already-in-use).');
            vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockRejectedValue(authError);

            await expect(signUpWithEmail('existing@example.com', 'password123')).rejects.toThrow();
            expect(firebaseAuth.createUserWithEmailAndPassword).toHaveBeenCalled();
        });

        it('throws error when password is too weak', async () => {
            const authError = new Error('Firebase: Error (auth/weak-password).');
            vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockRejectedValue(authError);

            await expect(signUpWithEmail('test@example.com', '123')).rejects.toThrow();
        });

        it('throws error when email is invalid', async () => {
            const authError = new Error('Firebase: Error (auth/invalid-email).');
            vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockRejectedValue(authError);

            await expect(signUpWithEmail('invalid-email', 'password123')).rejects.toThrow();
        });
    });

    describe('email verification', () => {
        const signUpAs = (uid: string) => {
            const user = { ...mockUser, uid };
            vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue({
                user,
            } as any);
            return user;
        };

        it('sends a link to a new email user', async () => {
            const user = signUpAs('v1');
            vi.mocked(firebaseAuth.sendEmailVerification).mockResolvedValue(undefined);

            await signUpWithEmail('test@example.com', 'password123');

            expect(firebaseAuth.sendEmailVerification).toHaveBeenCalledWith(user);
            expect(await wasVerificationSent('v1')).toBe(true);
        });

        it('resolves the sign-up without waiting for the send', async () => {
            const user = signUpAs('v2');
            vi.mocked(firebaseAuth.sendEmailVerification).mockReturnValue(new Promise(() => {}));

            await expect(signUpWithEmail('test@example.com', 'password123')).resolves.toEqual(user);
        });

        it('still signs up when sending fails, logging only the code', async () => {
            const user = signUpAs('v3');
            vi.mocked(firebaseAuth.sendEmailVerification).mockRejectedValue(
                Object.assign(new Error('test@example.com'), { code: 'auth/too-many-requests' })
            );

            await expect(signUpWithEmail('test@example.com', 'password123')).resolves.toEqual(user);

            expect(await wasVerificationSent('v3')).toBe(false);
            expect(logWarning).toHaveBeenCalledWith('Email verification send failed', {
                code: 'auth/too-many-requests',
            });
        });

        it('sends nothing for a Google sign-up', async () => {
            vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue({ user: mockUser } as any);
            await signInWithGoogle();
            expect(firebaseAuth.sendEmailVerification).not.toHaveBeenCalled();
        });

        it('resends to the signed-in user, and rejects with the Firebase error', async () => {
            const user = { uid: 'v4' };
            (firebaseConfig.auth as any).currentUser = user;
            const err = Object.assign(new Error('x'), { code: 'auth/network-request-failed' });
            vi.mocked(firebaseAuth.sendEmailVerification).mockRejectedValueOnce(err);
            await expect(resendVerificationEmail()).rejects.toBe(err);
            expect(await wasVerificationSent('v4')).toBe(false);

            vi.mocked(firebaseAuth.sendEmailVerification).mockResolvedValue(undefined);
            await resendVerificationEmail();
            expect(firebaseAuth.sendEmailVerification).toHaveBeenLastCalledWith(user);
            expect(await wasVerificationSent('v4')).toBe(true);
            (firebaseConfig.auth as any).currentUser = null;
        });

        it('reloads the user before reporting whether the email is verified', async () => {
            const user = {
                emailVerified: false,
                reload: vi.fn(async () => {
                    user.emailVerified = true;
                }),
            };
            (firebaseConfig.auth as any).currentUser = user;
            await expect(reloadEmailVerified()).resolves.toBe(true);
            expect(user.reload).toHaveBeenCalled();

            (firebaseConfig.auth as any).currentUser = null;
            await expect(reloadEmailVerified()).resolves.toBe(false);
        });
    });

    describe('signInWithEmail', () => {
        it('successfully signs in with valid credentials', async () => {
            const mockCredential = { user: mockUser };
            vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue(
                mockCredential as any
            );

            const result = await signInWithEmail('test@example.com', 'password123');

            expect(firebaseAuth.signInWithEmailAndPassword).toHaveBeenCalledWith(
                expect.anything(),
                'test@example.com',
                'password123'
            );
            expect(result).toEqual(mockUser);
        });

        it('throws error when user is not found', async () => {
            const authError = new Error('Firebase: Error (auth/user-not-found).');
            vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(authError);

            await expect(
                signInWithEmail('nonexistent@example.com', 'password123')
            ).rejects.toThrow();
        });

        it('throws error when password is incorrect', async () => {
            const authError = new Error('Firebase: Error (auth/wrong-password).');
            vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(authError);

            await expect(signInWithEmail('test@example.com', 'wrongpassword')).rejects.toThrow();
        });

        it('throws error when too many failed attempts', async () => {
            const authError = new Error('Firebase: Error (auth/too-many-requests).');
            vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(authError);

            await expect(signInWithEmail('test@example.com', 'password123')).rejects.toThrow();
        });
    });

    describe('signInWithGoogle', () => {
        it('successfully signs in with Google popup', async () => {
            const mockCredential = { user: mockUser };
            vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue(mockCredential as any);

            const result = await signInWithGoogle();

            expect(firebaseAuth.signInWithPopup).toHaveBeenCalledWith(
                expect.anything(),
                expect.any(firebaseAuth.GoogleAuthProvider)
            );
            expect(result).toEqual(mockUser);
        });

        it('throws error when popup is blocked', async () => {
            const authError = new Error('Firebase: Error (auth/popup-blocked).');
            vi.mocked(firebaseAuth.signInWithPopup).mockRejectedValue(authError);

            await expect(signInWithGoogle()).rejects.toThrow();
        });

        it('throws error when popup is closed by user', async () => {
            const authError = new Error('Firebase: Error (auth/popup-closed-by-user).');
            vi.mocked(firebaseAuth.signInWithPopup).mockRejectedValue(authError);

            await expect(signInWithGoogle()).rejects.toThrow();
        });

        it('throws error when network fails', async () => {
            const authError = new Error('Firebase: Error (auth/network-request-failed).');
            vi.mocked(firebaseAuth.signInWithPopup).mockRejectedValue(authError);

            await expect(signInWithGoogle()).rejects.toThrow();
        });
    });

    describe('logoutUser', () => {
        it('successfully logs out', async () => {
            vi.mocked(firebaseAuth.signOut).mockResolvedValue(undefined);

            await logoutUser();

            expect(firebaseAuth.signOut).toHaveBeenCalledWith(expect.anything());
        });

        it('announces, signs out, then clears this device for the signed-in user', async () => {
            const order: string[] = [];
            (firebaseConfig.auth as any).currentUser = { uid: 'u1' };
            announceSignOutEffects.mockImplementation(async () => order.push('announce'));
            vi.mocked(firebaseAuth.signOut).mockImplementation(async () => {
                order.push('signOut');
            });
            clearDeviceAfterSignOut.mockImplementation(async () => order.push('clear'));

            await logoutUser();

            expect(order).toEqual(['announce', 'signOut', 'clear']);
            expect(clearDeviceAfterSignOut).toHaveBeenCalledWith('u1');
            (firebaseConfig.auth as any).currentUser = null;
        });

        it('does not clear the device when sign out fails', async () => {
            (firebaseConfig.auth as any).currentUser = { uid: 'u1' };
            vi.mocked(firebaseAuth.signOut).mockRejectedValue(new Error('network'));
            await expect(logoutUser()).rejects.toThrow();
            expect(clearDeviceAfterSignOut).not.toHaveBeenCalled();
            (firebaseConfig.auth as any).currentUser = null;
        });

        it('throws error when sign out fails', async () => {
            const authError = new Error('Firebase: Error (auth/network-request-failed).');
            vi.mocked(firebaseAuth.signOut).mockRejectedValue(authError);

            await expect(logoutUser()).rejects.toThrow();
        });
    });

    describe('error handling', () => {
        it('logs errors to console', async () => {
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            const authError = new Error('Test error');
            vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(authError);

            await expect(signInWithEmail('test@example.com', 'password')).rejects.toThrow();

            expect(consoleSpy).toHaveBeenCalledWith('Error signing in:', authError);
            consoleSpy.mockRestore();
        });

        it('preserves original error for caller', async () => {
            const authError = new Error('Firebase: Error (auth/user-not-found).');
            vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(authError);

            try {
                await signInWithEmail('test@example.com', 'password');
                expect.fail('Should have thrown error');
            } catch (error) {
                expect(error).toBe(authError);
            }
        });
    });
});

describe('sendPasswordReset', () => {
    beforeEach(() => vi.clearAllMocks());

    it('calls Firebase with the auth instance and email', async () => {
        vi.mocked(firebaseAuth.sendPasswordResetEmail).mockResolvedValue(undefined);
        await sendPasswordReset('a@b.com');
        expect(firebaseAuth.sendPasswordResetEmail).toHaveBeenCalledWith(
            firebaseConfig.auth,
            'a@b.com'
        );
    });

    it('rethrows Firebase errors', async () => {
        const err = Object.assign(new Error('x'), { code: 'auth/invalid-email' });
        vi.mocked(firebaseAuth.sendPasswordResetEmail).mockRejectedValue(err);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await expect(sendPasswordReset('bad')).rejects.toBe(err);
    });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const callable = vi.fn();
const signOut = vi.fn();
const currentUser: { uid: string } | null = { uid: 'u1' };
const authMock: any = { currentUser, signOut: () => signOut() };
vi.mock('../../services/firebaseConfig', () => ({
    auth: authMock,
    db: { name: 'db' },
    deleteAccountCallable: (...a: unknown[]) => callable(...a),
}));
const terminate = vi.fn();
const clearIndexedDbPersistence = vi.fn();
vi.mock('firebase/firestore', () => ({
    terminate: (...a: unknown[]) => terminate(...a),
    clearIndexedDbPersistence: (...a: unknown[]) => clearIndexedDbPersistence(...a),
}));
const deleteAllSessionsForUser = vi.fn();
const findRecoverableSessions = vi.fn();
vi.mock('../../services/recordingSessionStore', () => ({
    deleteAllSessionsForUser: (...a: unknown[]) => deleteAllSessionsForUser(...a),
    findRecoverableSessions: (...a: unknown[]) => findRecoverableSessions(...a),
}));
vi.mock('../../services/loggingService', () => ({ logWarning: vi.fn() }));

const {
    deleteAccount,
    AccountDeletionError,
    clearLocalAccountData,
    finishAccountDeletion,
    announceSignOutEffects,
    clearDeviceAfterSignOut,
} = await import('../../services/accountService');
const { onStatusNotice } = await import('../../services/statusNotice');
const { hasAccountDeletedNotice, clearAccountDeletedNotice } =
    await import('../../services/accountDeletedNotice');

const callableError = (code: string, message = code) => Object.assign(new Error(message), { code });

// test/setup.ts stubs localStorage without length/key; use a working one here.
class MemoryStorage {
    private items = new Map<string, string>();
    get length() {
        return this.items.size;
    }
    key(i: number) {
        return [...this.items.keys()][i] ?? null;
    }
    getItem(k: string) {
        return this.items.has(k) ? this.items.get(k)! : null;
    }
    setItem(k: string, v: string) {
        this.items.set(k, String(v));
    }
    removeItem(k: string) {
        this.items.delete(k);
    }
    clear() {
        this.items.clear();
    }
    keys() {
        return [...this.items.keys()];
    }
}
let storage: MemoryStorage;

beforeEach(() => {
    vi.clearAllMocks();
    authMock.currentUser = { uid: 'u1' };
    storage = new MemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { value: storage, writable: true });
    sessionStorage.clear();
    deleteAllSessionsForUser.mockResolvedValue(undefined);
});

describe('deleteAccount', () => {
    it('calls the callable with no arguments (the server takes the uid from the token)', async () => {
        callable.mockResolvedValue({ data: { ok: true } });
        await deleteAccount();
        expect(callable).toHaveBeenCalledWith();
    });

    it.each([
        ['functions/failed-precondition', 'recent-login-required'],
        ['functions/permission-denied', 'protected'],
        ['functions/unauthenticated', 'not-signed-in'],
        ['functions/unavailable', 'network'],
        ['functions/internal', 'failed'],
        ['something-else', 'failed'],
    ])('maps %s to %s', async (serverCode, code) => {
        callable.mockRejectedValue(callableError(serverCode));
        const error = await deleteAccount().catch((e) => e);
        expect(error).toBeInstanceOf(AccountDeletionError);
        expect(error.code).toBe(code);
        expect(error.message).toBeTruthy();
    });

    it("passes on the server's message for a partial failure", async () => {
        callable.mockRejectedValue(
            callableError('functions/internal', 'Some data may already be gone. Please try again.')
        );
        await expect(deleteAccount()).rejects.toThrow('Some data may already be gone');
    });

    it('asks to confirm again on recent-login-required', async () => {
        callable.mockRejectedValue(callableError('functions/failed-precondition'));
        await expect(deleteAccount()).rejects.toThrow(/confirm it is you again/i);
    });

    it('fails without calling the server when nobody is signed in', async () => {
        authMock.currentUser = null;
        await expect(deleteAccount()).rejects.toMatchObject({ code: 'not-signed-in' });
        expect(callable).not.toHaveBeenCalled();
    });

    it('treats a response without ok as a failure', async () => {
        callable.mockResolvedValue({ data: {} });
        await expect(deleteAccount()).rejects.toMatchObject({ code: 'failed' });
    });
});

describe('clearLocalAccountData', () => {
    it("removes this user's keys and shared content caches, and keeps other users' keys", async () => {
        localStorage.setItem('vocal_journal_voice_settings_u1', '{}');
        localStorage.setItem('vocal_journal_salt_u1', 's');
        localStorage.setItem('heredara_theme_u1', 'dark');
        localStorage.setItem('mentorPinnedInsights_u1', '[]');
        localStorage.setItem('heredara_biographer_cache_v1', '{}');
        localStorage.setItem('vocal_journal_voice_settings_u2', '{}');
        localStorage.setItem('heredara_theme', 'light');

        await clearLocalAccountData('u1');

        expect(storage.keys().sort()).toEqual([
            'heredara_theme',
            'vocal_journal_voice_settings_u2',
        ]);
        expect(deleteAllSessionsForUser).toHaveBeenCalledWith('u1');
    });

    it('keeps going when the recordings cannot be cleared', async () => {
        localStorage.setItem('x_u1', '1');
        deleteAllSessionsForUser.mockRejectedValue(new Error('blocked'));
        await expect(clearLocalAccountData('u1')).resolves.toBeUndefined();
        expect(localStorage.getItem('x_u1')).toBeNull();
    });
});

describe('finishAccountDeletion', () => {
    it('signs out, clears the device and the offline cache, sets the notice, then reloads', async () => {
        localStorage.setItem('vocal_journal_voice_settings_u1', '{}');
        const order: string[] = [];
        signOut.mockImplementation(async () => order.push('signOut'));
        deleteAllSessionsForUser.mockImplementation(async () => order.push('sessions'));
        terminate.mockImplementation(async () => order.push('terminate'));
        clearIndexedDbPersistence.mockImplementation(async () => order.push('clearCache'));
        const reload = vi.fn(() => order.push('reload'));

        await finishAccountDeletion('u1', reload);

        expect(order).toEqual(['signOut', 'sessions', 'terminate', 'clearCache', 'reload']);
        expect(localStorage.getItem('vocal_journal_voice_settings_u1')).toBeNull();
        expect(hasAccountDeletedNotice()).toBe(true);
        clearAccountDeletedNotice();
        expect(hasAccountDeletedNotice()).toBe(false);
    });

    it('still reloads when sign-out or the cache clear fails', async () => {
        signOut.mockRejectedValue(new Error('gone'));
        clearIndexedDbPersistence.mockRejectedValue(new Error('other tab'));
        const reload = vi.fn();
        await finishAccountDeletion('u1', reload);
        expect(reload).toHaveBeenCalled();
        expect(hasAccountDeletedNotice()).toBe(true);
    });
});

describe('sign-out clearing', () => {
    beforeEach(() => {
        findRecoverableSessions.mockResolvedValue([]);
    });

    it("removes this user's draft, Mentor chat and caches, keeps others, keeps recordings", async () => {
        localStorage.setItem('heredara_textDraft_u1', 'half a story');
        localStorage.setItem('heredara_mentorChat_u1', '[]');
        localStorage.setItem('vocal_journal_voice_settings_u1', '{}');
        localStorage.setItem('heredara_biographer_cache_v1', '{}');
        localStorage.setItem('heredara_textDraft_u2', 'theirs');
        // Display preferences stay, so signing back in doesn't reset them.
        localStorage.setItem('heredara_theme_u1', 'dark');
        localStorage.setItem('heredara_memoryscape_defaults_u1', '{}');
        localStorage.setItem('heredara_microphone_u1', 'usb');
        localStorage.setItem('vocal_journal_onboarding_completed_u1', 'true');
        const reload = vi.fn();

        await clearDeviceAfterSignOut('u1', reload);

        expect(storage.keys().sort()).toEqual(
            [
                'heredara_memoryscape_defaults_u1',
                'heredara_microphone_u1',
                'heredara_textDraft_u2',
                'heredara_theme_u1',
                'vocal_journal_onboarding_completed_u1',
            ].sort()
        );
        expect(deleteAllSessionsForUser).not.toHaveBeenCalled();
        expect(terminate).toHaveBeenCalled();
        expect(clearIndexedDbPersistence).toHaveBeenCalled();
        expect(reload).toHaveBeenCalled();
    });

    it('still reloads when clearing the cache or storage fails', async () => {
        clearIndexedDbPersistence.mockRejectedValue(new Error('other tab'));
        const reload = vi.fn();
        await expect(clearDeviceAfterSignOut('u1', reload)).resolves.toBeUndefined();
        expect(reload).toHaveBeenCalled();
    });

    describe('announceSignOutEffects', () => {
        beforeEach(() => vi.useFakeTimers());
        afterEach(() => vi.useRealTimers());

        it('says the draft will be removed and the recording kept, then waits', async () => {
            localStorage.setItem('heredara_textDraft_u1', 'half a story');
            findRecoverableSessions.mockResolvedValue([{ id: 's1' }]);
            const seen: string[] = [];
            const off = onStatusNotice((_type, message) => seen.push(message));
            const done = announceSignOutEffects('u1');
            await vi.advanceTimersByTimeAsync(3000);
            await done;
            off();
            expect(seen).toHaveLength(1);
            expect(seen[0]).toContain('draft will be removed');
            expect(seen[0]).toContain('recording stays saved');
        });

        it('shows nothing when there is no draft or recording', async () => {
            localStorage.setItem('heredara_textDraft_u1', '   ');
            const seen: string[] = [];
            const off = onStatusNotice((_type, message) => seen.push(message));
            await announceSignOutEffects('u1');
            off();
            expect(seen).toEqual([]);
        });
    });
});

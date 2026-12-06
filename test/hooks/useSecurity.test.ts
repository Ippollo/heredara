import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';

const getUserProfile = vi.fn();
const saveSecuritySettings = vi.fn();
vi.mock('../../services/dbService', () => ({
    getUserProfile: () => getUserProfile(),
    saveSecuritySettings: (s: unknown) => saveSecuritySettings(s),
}));

import { useSecurity } from '../../hooks/useSecurity';
import { computeValidator } from '../../services/appLock';

const USER = { uid: 'u1' } as User;
const SALT = '00112233445566778899aabbccddeeff';
let store: Map<string, string>;

const seedLocal = async (pin: string) => {
    store.set('vocal_journal_salt_u1', SALT);
    store.set('vocal_journal_validator_u1', await computeValidator(pin, SALT));
};

beforeEach(() => {
    store = new Map();
    vi.mocked(localStorage.getItem).mockImplementation((k) => store.get(k) ?? null);
    vi.mocked(localStorage.setItem).mockImplementation((k, v) => void store.set(k, String(v)));
    vi.mocked(localStorage.removeItem).mockImplementation((k) => void store.delete(k));
    getUserProfile.mockReset().mockResolvedValue(null);
    saveSecuritySettings.mockReset().mockResolvedValue(undefined);
});

const render = (user: User | null = USER) =>
    renderHook(({ u }) => useSecurity(u), { initialProps: { u: user } });

describe('useSecurity: unlock', () => {
    it('starts locked with an existing passcode and unlocks with the right PIN', async () => {
        await seedLocal('1234');
        const { result } = render();

        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));
        expect(result.current.isLocked).toBe(true);
        expect(result.current.hasPasscode).toBe(true);

        let ok = false;
        await act(async () => {
            ok = await result.current.handleUnlock('1234');
        });
        expect(ok).toBe(true);
        expect(result.current.isLocked).toBe(false);
    });

    it('stays locked on a wrong PIN', async () => {
        await seedLocal('1234');
        const { result } = render();
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));

        let ok = true;
        await act(async () => {
            ok = await result.current.handleUnlock('9999');
        });
        expect(ok).toBe(false);
        expect(result.current.isLocked).toBe(true);
    });

    it('restores the lock from the profile on a new device', async () => {
        getUserProfile.mockResolvedValue({
            security: { salt: SALT, validator: await computeValidator('2468', SALT) },
        });
        const { result } = render();

        // Not "loaded" (so the app is not shown) until the profile has been read.
        expect(result.current.isAppLoaded).toBe(false);
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));
        expect(result.current.isLocked).toBe(true);
        expect(store.get('vocal_journal_salt_u1')).toBe(SALT);

        await act(async () => {
            await result.current.handleUnlock('2468');
        });
        expect(result.current.isLocked).toBe(false);
    });

    it('takes a passcode changed on another device from the profile', async () => {
        await seedLocal('1234');
        const otherSalt = 'ffeeddccbbaa99887766554433221100';
        getUserProfile.mockResolvedValue({
            security: { salt: otherSalt, validator: await computeValidator('5555', otherSalt) },
        });
        const { result } = render();
        await waitFor(() => expect(store.get('vocal_journal_salt_u1')).toBe(otherSalt));

        let oldOk = true;
        await act(async () => {
            oldOk = await result.current.handleUnlock('1234');
        });
        expect(oldOk).toBe(false);
        await act(async () => {
            await result.current.handleUnlock('5555');
        });
        expect(result.current.isLocked).toBe(false);
    });

    it('is not locked without a passcode', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));
        expect(result.current.isLocked).toBe(false);
        expect(result.current.hasPasscode).toBe(false);
    });
});

describe('useSecurity: sign-out', () => {
    it('locks again after signing out and back in (the PIN is not bypassed)', async () => {
        await seedLocal('1234');
        const { result, rerender } = render();
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));

        act(() => result.current.resetSecurity());
        rerender({ u: null });
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));
        expect(result.current.isLocked).toBe(false);

        rerender({ u: USER });
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));
        expect(result.current.isLocked).toBe(true);
    });
});

describe('useSecurity: set, change and remove', () => {
    it('sets a passcode: saves to the profile, then stores it locally', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));

        await act(async () => {
            await result.current.updatePasscodeConfig('4321');
        });

        const saved = saveSecuritySettings.mock.calls[0][0];
        expect(saved.validator).toBe(await computeValidator('4321', saved.salt));
        expect(store.get('vocal_journal_validator_u1')).toBe(saved.validator);
        expect(result.current.hasPasscode).toBe(true);
        // Setting a passcode does not lock the app right away.
        expect(result.current.isLocked).toBe(false);

        act(() => result.current.lockApp());
        let ok = false;
        await act(async () => {
            ok = await result.current.handleUnlock('4321');
        });
        expect(ok).toBe(true);
    });

    it('changes the passcode only with the current PIN', async () => {
        await seedLocal('1234');
        const { result } = render();
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));

        await expect(result.current.updatePasscodeConfig('7777', '0000')).rejects.toThrow(
            'The current passcode is incorrect.'
        );
        expect(saveSecuritySettings).not.toHaveBeenCalled();

        await act(async () => {
            await result.current.updatePasscodeConfig('7777', '1234');
        });
        act(() => result.current.lockApp());
        let oldOk = true;
        await act(async () => {
            oldOk = await result.current.handleUnlock('1234');
        });
        expect(oldOk).toBe(false);
        await act(async () => {
            await result.current.handleUnlock('7777');
        });
        expect(result.current.isLocked).toBe(false);
    });

    it('removes the passcode with the current PIN, clearing profile and local copy', async () => {
        await seedLocal('1234');
        const { result } = render();
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));

        await act(async () => {
            await result.current.updatePasscodeConfig(null, '1234');
        });
        expect(saveSecuritySettings).toHaveBeenCalledWith({ salt: '', validator: '' });
        expect(store.has('vocal_journal_salt_u1')).toBe(false);
        expect(result.current.hasPasscode).toBe(false);
        expect(result.current.isLocked).toBe(false);
    });

    it('reports a failed profile save and changes nothing on this device', async () => {
        await seedLocal('1234');
        const before = store.get('vocal_journal_validator_u1');
        saveSecuritySettings.mockRejectedValue(new Error('offline'));
        const { result } = render();
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));

        await expect(result.current.updatePasscodeConfig('7777', '1234')).rejects.toThrow(
            /Could not save the passcode/
        );
        expect(store.get('vocal_journal_validator_u1')).toBe(before);
        await expect(result.current.updatePasscodeConfig(null, '1234')).rejects.toThrow(
            /Could not save the passcode/
        );
        expect(result.current.hasPasscode).toBe(true);
    });

    it('waits for the profile save before it applies the passcode on this device', async () => {
        let finishSave: () => void = () => {};
        saveSecuritySettings.mockReturnValue(
            new Promise<void>((resolve) => (finishSave = resolve))
        );
        const { result } = render();
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));

        let done = false;
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = result.current.updatePasscodeConfig('4321').then(() => {
                done = true;
            });
        });
        await waitFor(() => expect(saveSecuritySettings).toHaveBeenCalled());
        // The save has not finished, so nothing is stored or applied yet.
        expect(done).toBe(false);
        expect(store.has('vocal_journal_salt_u1')).toBe(false);
        expect(result.current.hasPasscode).toBe(false);

        await act(async () => {
            finishSave();
            await pending;
        });
        expect(store.has('vocal_journal_salt_u1')).toBe(true);
        expect(result.current.hasPasscode).toBe(true);
    });

    it('rejects a new passcode that is not 4 digits', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.isAppLoaded).toBe(true));
        await expect(result.current.updatePasscodeConfig('12')).rejects.toThrow('4 digits');
        expect(saveSecuritySettings).not.toHaveBeenCalled();
    });
});

describe('useSecurity: resetPasscodeAfterReauth', () => {
    it('clears the profile first, then the local copy, then unlocks', async () => {
        await seedLocal('1234');
        const { result } = render();
        await waitFor(() => expect(result.current.isLocked).toBe(true));

        await act(async () => {
            await result.current.resetPasscodeAfterReauth();
        });
        expect(saveSecuritySettings).toHaveBeenCalledWith({ salt: '', validator: '' });
        expect(store.has('vocal_journal_salt_u1')).toBe(false);
        expect(store.has('vocal_journal_validator_u1')).toBe(false);
        expect(result.current.isLocked).toBe(false);
        expect(result.current.hasPasscode).toBe(false);
    });

    it('stays locked and keeps the local copy when the server save fails', async () => {
        await seedLocal('1234');
        saveSecuritySettings.mockRejectedValue(new Error('offline'));
        const { result } = render();
        await waitFor(() => expect(result.current.isLocked).toBe(true));

        await act(async () => {
            await expect(result.current.resetPasscodeAfterReauth()).rejects.toThrow(
                /could not remove/i
            );
        });
        expect(result.current.isLocked).toBe(true);
        expect(store.has('vocal_journal_validator_u1')).toBe(true);
    });
});

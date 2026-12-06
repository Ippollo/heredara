import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import LockScreen from '../../components/LockScreen';

const getReauthMethods = vi.fn();
const reauthenticateCurrentUser = vi.fn();
vi.mock('../../services/authService', () => ({
    getReauthMethods: () => getReauthMethods(),
    reauthenticateCurrentUser: (...a: unknown[]) => reauthenticateCurrentUser(...a),
}));

const press = (key: string) => fireEvent.keyDown(window, { key });

describe('LockScreen', () => {
    it('accepts keyboard digits and submits at four', async () => {
        const onUnlock = vi.fn().mockResolvedValue(true);
        render(<LockScreen onUnlock={onUnlock} onSignOut={vi.fn()} />);

        ['1', '2', '9', '4'].forEach(press);
        await waitFor(() => expect(onUnlock).toHaveBeenCalledWith('1294'));
        expect(onUnlock).toHaveBeenCalledTimes(1);
    });

    it('Backspace removes the last digit', async () => {
        const onUnlock = vi.fn().mockResolvedValue(true);
        render(<LockScreen onUnlock={onUnlock} onSignOut={vi.fn()} />);

        ['1', '2', 'Backspace', '3', '4', '5'].forEach(press);
        await waitFor(() => expect(onUnlock).toHaveBeenCalledWith('1345'));
    });

    it('shows an inline error and clears the digits on a wrong PIN (no dialog)', async () => {
        const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
        const onUnlock = vi.fn().mockResolvedValue(false);
        render(<LockScreen onUnlock={onUnlock} onSignOut={vi.fn()} />);

        ['1', '1', '1', '1'].forEach((d) =>
            fireEvent.click(screen.getByRole('button', { name: d }))
        );
        expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect passcode');
        expect(alertSpy).not.toHaveBeenCalled();

        // Digits were cleared: four more presses submit a fresh PIN.
        ['2', '2', '2', '2'].forEach(press);
        await waitFor(() => expect(onUnlock).toHaveBeenLastCalledWith('2222'));
        alertSpy.mockRestore();
    });

    it('offers sign-out', () => {
        const onSignOut = vi.fn();
        render(<LockScreen onUnlock={vi.fn()} onSignOut={onSignOut} />);
        fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
        expect(onSignOut).toHaveBeenCalled();
    });

    it('has a real, named button for each digit and for deleting, and announces progress', () => {
        render(<LockScreen onUnlock={vi.fn()} onSignOut={vi.fn()} />);
        for (const d of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']) {
            const key = screen.getByRole('button', { name: d });
            expect(key.tagName).toBe('BUTTON');
        }
        expect(screen.getByRole('button', { name: 'Delete last digit' })).toBeInTheDocument();

        expect(screen.getByRole('status')).toHaveTextContent('0 of 4 digits entered');
        press('7');
        press('8');
        expect(screen.getByRole('status')).toHaveTextContent('2 of 4 digits entered');
    });

    it('ignores keys with a modifier held and non-digit keys', async () => {
        const onUnlock = vi.fn().mockResolvedValue(true);
        render(<LockScreen onUnlock={onUnlock} onSignOut={vi.fn()} />);
        fireEvent.keyDown(window, { key: '1', ctrlKey: true });
        ['a', 'Enter', ' '].forEach(press);
        ['1', '2', '3'].forEach(press);
        expect(onUnlock).not.toHaveBeenCalled();
        press('4');
        await waitFor(() => expect(onUnlock).toHaveBeenCalledWith('1234'));
    });

    it('does not claim encryption', () => {
        const { container } = render(<LockScreen onUnlock={vi.fn()} onSignOut={vi.fn()} />);
        expect(container.textContent).not.toMatch(/encrypted storage/i);
        expect(container.textContent).toMatch(/does not encrypt/i);
    });

    describe('forgotten passcode', () => {
        const setup = (reset = vi.fn().mockResolvedValue(undefined)) => {
            render(<LockScreen onUnlock={vi.fn()} onSignOut={vi.fn()} onResetPasscode={reset} />);
            fireEvent.click(screen.getByRole('button', { name: /forgot passcode/i }));
            return reset;
        };
        const typePassword = (value: string) =>
            fireEvent.change(screen.getByLabelText(/account password/i), { target: { value } });
        const confirm = () =>
            fireEvent.click(screen.getByRole('button', { name: /confirm and reset/i }));

        beforeEach(() => {
            getReauthMethods.mockReset().mockReturnValue(['password']);
            reauthenticateCurrentUser.mockReset().mockResolvedValue(undefined);
        });

        it('has no link without a reset handler', () => {
            render(<LockScreen onUnlock={vi.fn()} onSignOut={vi.fn()} />);
            expect(screen.queryByRole('button', { name: /forgot passcode/i })).toBeNull();
        });

        it('shows the panel, with the keypad hidden', () => {
            setup();
            expect(screen.getByLabelText(/account password/i)).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: '1' })).toBeNull();
        });

        it('typing a password is not taken as passcode digits', () => {
            setup();
            const input = screen.getByLabelText(/account password/i);
            const ev = new KeyboardEvent('keydown', { key: '1', cancelable: true, bubbles: true });
            input.dispatchEvent(ev);
            expect(ev.defaultPrevented).toBe(false);
        });

        it('re-authenticates, then clears the lock on success', async () => {
            const reset = setup();
            typePassword('hunter2');
            confirm();
            await waitFor(() => expect(reset).toHaveBeenCalledTimes(1));
            expect(reauthenticateCurrentUser).toHaveBeenCalledWith('hunter2', 'password');
            expect(reauthenticateCurrentUser.mock.invocationCallOrder[0]).toBeLessThan(
                reset.mock.invocationCallOrder[0]
            );
        });

        it('shows the error and does not clear the lock on a wrong password', async () => {
            reauthenticateCurrentUser.mockRejectedValue(new Error('That password is not correct.'));
            const reset = setup();
            typePassword('nope');
            confirm();
            expect(await screen.findByRole('alert')).toHaveTextContent('not correct');
            expect(reset).not.toHaveBeenCalled();
        });

        it('shows the error when the server save fails and stays on the panel', async () => {
            const reset = vi.fn().mockRejectedValue(new Error('Could not remove the passcode'));
            setup(reset);
            typePassword('pw');
            confirm();
            expect(await screen.findByText(/could not remove the passcode/i)).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
        });

        it('offers Google when the account has it', async () => {
            getReauthMethods.mockReturnValue(['google']);
            const reset = setup();
            expect(screen.queryByLabelText(/account password/i)).toBeNull();
            fireEvent.click(screen.getByRole('button', { name: /continue with google/i }));
            await waitFor(() => expect(reset).toHaveBeenCalled());
            expect(reauthenticateCurrentUser).toHaveBeenCalledWith(undefined, 'google');
        });

        it('offers both methods for an account with both', () => {
            getReauthMethods.mockReturnValue(['password', 'google']);
            setup();
            expect(screen.getByLabelText(/account password/i)).toBeInTheDocument();
            expect(
                screen.getByRole('button', { name: /continue with google/i })
            ).toBeInTheDocument();
        });

        it('cancel returns to the passcode pad', () => {
            setup();
            fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
            expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
            expect(screen.queryByLabelText(/account password/i)).toBeNull();
        });
    });
});

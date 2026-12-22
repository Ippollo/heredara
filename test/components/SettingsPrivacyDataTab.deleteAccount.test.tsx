import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const getReauthMethods = vi.fn();
const reauthenticateCurrentUser = vi.fn();
vi.mock('../../services/authService', () => ({
    getReauthMethods: () => getReauthMethods(),
    reauthenticateCurrentUser: (...a: unknown[]) => reauthenticateCurrentUser(...a),
}));
const deleteAccount = vi.fn();
const finishAccountDeletion = vi.fn();
vi.mock('../../services/accountService', () => ({
    deleteAccount: () => deleteAccount(),
    finishAccountDeletion: (...a: unknown[]) => finishAccountDeletion(...a),
}));

import PrivacyDataTab from '../../components/settings/PrivacyDataTab';
import { AuthModal } from '../../components/AuthModal';

const order: string[] = [];

const setup = (onDeletingChange = vi.fn()) => {
    render(
        <PrivacyDataTab
            hasPasscode={false}
            onUpdatePasscode={vi.fn()}
            uid="u1"
            onDeletingChange={onDeletingChange}
        />
    );
    fireEvent.click(screen.getByRole('button', { name: /delete account/i }));
    return onDeletingChange;
};
const typeConfirmation = (value = 'DELETE') =>
    fireEvent.change(screen.getByLabelText(/type delete to confirm/i), { target: { value } });
const typePassword = (value: string) =>
    fireEvent.change(screen.getByLabelText(/account password/i), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: /delete my account/i }));

beforeEach(() => {
    order.length = 0;
    getReauthMethods.mockReset().mockReturnValue(['password']);
    reauthenticateCurrentUser.mockReset().mockImplementation(async () => order.push('reauth'));
    deleteAccount.mockReset().mockImplementation(async () => order.push('delete'));
    finishAccountDeletion.mockReset().mockImplementation(async () => order.push('finish'));
});

describe('Settings, Privacy & Data: account deletion', () => {
    it('no longer offers "Delete All Data", only Delete Account', () => {
        const { container } = render(
            <PrivacyDataTab hasPasscode={false} onUpdatePasscode={vi.fn()} uid="u1" />
        );
        expect(container.textContent).not.toMatch(/delete all data/i);
        expect(screen.getByRole('button', { name: /delete account/i })).toBeInTheDocument();
    });

    it('explains what is deleted, including Legacy portal access', () => {
        setup();
        const text = document.body.textContent ?? '';
        expect(text).toMatch(/journal entries/i);
        expect(text).toMatch(/audio recordings and images/i);
        expect(text).toMatch(/lose access to your portal/i);
        expect(text).toMatch(/cannot be undone/i);
    });

    it('needs the typed confirmation and the password before anything runs', () => {
        setup();
        const button = screen.getByRole('button', { name: /delete my account/i });
        expect(button).toBeDisabled();
        typePassword('pw');
        expect(button).toBeDisabled();
        typeConfirmation('delete');
        expect(button).toBeDisabled();
        typeConfirmation('DELETE');
        expect(button).toBeEnabled();
    });

    it('re-authenticates, deletes, then clears the device and signs out', async () => {
        const onDeletingChange = setup();
        typeConfirmation();
        typePassword('pw');
        submit();

        await waitFor(() => expect(finishAccountDeletion).toHaveBeenCalledWith('u1'));
        expect(reauthenticateCurrentUser).toHaveBeenCalledWith('pw', 'password');
        expect(order).toEqual(['reauth', 'delete', 'finish']);
        expect(onDeletingChange).toHaveBeenCalledWith(true);
        expect(onDeletingChange).not.toHaveBeenCalledWith(false);
    });

    it('disables the controls while it runs', async () => {
        let resolveDelete!: () => void;
        deleteAccount.mockImplementation(() => new Promise<void>((r) => (resolveDelete = r)));
        setup();
        typeConfirmation();
        typePassword('pw');
        submit();

        await waitFor(() => expect(deleteAccount).toHaveBeenCalled());
        expect(screen.getByRole('button', { name: /delete my account/i })).toBeDisabled();
        expect(screen.getByRole('button', { name: /cancel/i })).toBeDisabled();
        expect(screen.getByRole('status')).toHaveTextContent(/deleting your account/i);
        resolveDelete();
        await waitFor(() => expect(finishAccountDeletion).toHaveBeenCalled());
    });

    // The alert is always on the page, empty until there is an error, so these tests wait for
    // its text and not for the element.
    it('stops at a failed re-authentication and deletes nothing', async () => {
        reauthenticateCurrentUser.mockRejectedValue(new Error('That password is not correct.'));
        const onDeletingChange = setup();
        typeConfirmation();
        typePassword('bad');
        submit();

        await waitFor(() =>
            expect(screen.getByRole('alert')).toHaveTextContent('That password is not correct.')
        );
        expect(deleteAccount).not.toHaveBeenCalled();
        expect(finishAccountDeletion).not.toHaveBeenCalled();
        expect(onDeletingChange).toHaveBeenLastCalledWith(false);
    });

    it('shows a server failure and keeps everything (no sign-out, no clearing)', async () => {
        deleteAccount.mockRejectedValue(new Error('Your account could not be deleted.'));
        const onDeletingChange = setup();
        typeConfirmation();
        typePassword('pw');
        submit();

        await waitFor(() =>
            expect(screen.getByRole('alert')).toHaveTextContent(
                'Your account could not be deleted.'
            )
        );
        expect(finishAccountDeletion).not.toHaveBeenCalled();
        expect(onDeletingChange).toHaveBeenLastCalledWith(false);
        // Still open, ready to try again.
        expect(screen.getByLabelText(/type delete to confirm/i)).toBeEnabled();
    });

    it('asks to confirm again on recent-login-required, and a retry works', async () => {
        deleteAccount.mockRejectedValueOnce(
            Object.assign(new Error('For your security, please confirm it is you again.'), {
                code: 'recent-login-required',
            })
        );
        setup();
        typeConfirmation();
        typePassword('pw');
        submit();

        await waitFor(() =>
            expect(screen.getByRole('alert')).toHaveTextContent(/confirm it is you again/i)
        );
        expect(screen.getByLabelText(/account password/i)).toHaveValue('');
        expect(finishAccountDeletion).not.toHaveBeenCalled();

        typePassword('pw');
        submit();
        await waitFor(() => expect(finishAccountDeletion).toHaveBeenCalledWith('u1'));
        expect(reauthenticateCurrentUser).toHaveBeenCalledTimes(2);
    });

    it('offers Google for Google accounts', async () => {
        getReauthMethods.mockReturnValue(['google']);
        setup();
        const google = screen.getByRole('button', { name: /confirm with google and delete/i });
        expect(google).toBeDisabled();
        expect(screen.queryByLabelText(/account password/i)).toBeNull();
        typeConfirmation();
        fireEvent.click(google);
        await waitFor(() => expect(finishAccountDeletion).toHaveBeenCalled());
        expect(reauthenticateCurrentUser).toHaveBeenCalledWith(undefined, 'google');
    });

    it('the signed-out screen can show the "account deleted" notice', () => {
        render(
            <AuthModal
                isOpen
                onClose={vi.fn()}
                hideCloseButton
                notice="Your account was deleted."
            />
        );
        expect(screen.getByRole('status')).toHaveTextContent('Your account was deleted.');
    });

    it('Cancel closes the panel without doing anything', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
        expect(screen.queryByLabelText(/type delete to confirm/i)).toBeNull();
        expect(reauthenticateCurrentUser).not.toHaveBeenCalled();
    });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const signInWithEmail = vi.fn();
const sendPasswordReset = vi.fn();
vi.mock('../../services/authService', () => ({
    signUpWithEmail: vi.fn(),
    signInWithEmail: (...a: unknown[]) => signInWithEmail(...a),
    signInWithGoogle: vi.fn(),
    sendPasswordReset: (...a: unknown[]) => sendPasswordReset(...a),
}));

import { AuthModal } from '../../components/AuthModal';

const renderModal = () => render(<AuthModal isOpen onClose={vi.fn()} />);
const typeEmail = (v: string) =>
    fireEvent.change(screen.getByPlaceholderText('your.name@example.com'), {
        target: { value: v },
    });
const openReset = () => fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
const NEUTRAL = /If an account exists for that email/;

describe('AuthModal password reset', () => {
    beforeEach(() => vi.clearAllMocks());

    it('opens the reset view prefilled with the email and sends it', async () => {
        sendPasswordReset.mockResolvedValue(undefined);
        renderModal();
        typeEmail('me@example.com');
        openReset();
        expect(screen.getByLabelText('Email Address')).toHaveValue('me@example.com');
        send();
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(NEUTRAL));
        expect(sendPasswordReset).toHaveBeenCalledWith('me@example.com');
    });

    it('shows the same neutral message for auth/user-not-found', async () => {
        sendPasswordReset.mockRejectedValue({ code: 'auth/user-not-found' });
        renderModal();
        typeEmail('nobody@example.com');
        openReset();
        send();
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(NEUTRAL));
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it.each([
        ['auth/invalid-email', 'Enter a valid email address.'],
        ['auth/too-many-requests', 'Too many attempts. Try again later.'],
        ['auth/network-request-failed', "Can't reach the server. Check your connection."],
    ])('maps %s', async (code, message) => {
        sendPasswordReset.mockRejectedValue({ code });
        renderModal();
        typeEmail('me@example.com');
        openReset();
        send();
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(message));
    });

    it('uses a generic message for other errors and can go back to sign in', async () => {
        sendPasswordReset.mockRejectedValue({ code: 'auth/other' });
        renderModal();
        typeEmail('me@example.com');
        openReset();
        send();
        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
        fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
        expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });

    it('hides Forgot password in sign-up mode', () => {
        render(<AuthModal isOpen onClose={vi.fn()} initialMode="signup" />);
        expect(screen.queryByRole('button', { name: 'Forgot password?' })).toBeNull();
    });

    it('shows "Incorrect email or password." for auth/invalid-credential', async () => {
        signInWithEmail.mockRejectedValue({ code: 'auth/invalid-credential' });
        renderModal();
        typeEmail('me@example.com');
        fireEvent.change(screen.getByPlaceholderText('••••••••'), {
            target: { value: 'wrongpass' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
        await waitFor(() =>
            expect(screen.getByText('Incorrect email or password.')).toBeInTheDocument()
        );
    });
});

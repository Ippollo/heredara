import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const signInWithGoogle = vi.fn();
vi.mock('../../services/authService', () => ({
    signUpWithEmail: vi.fn(),
    signInWithEmail: vi.fn(),
    signInWithGoogle: (...a: unknown[]) => signInWithGoogle(...a),
    sendPasswordReset: vi.fn(),
}));

import { AuthModal } from '../../components/AuthModal';
import { RecipientAuthModal } from '../../components/legacy/RecipientAuthModal';
import { IN_APP_BROWSER_MESSAGE } from '../../services/utils/googleSignInHelp';

const BLOCKED = /Your browser blocked the Google window/;
const GENERIC = /Google sign-in didn.t work/;
const IN_APP_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29.8875';

const onDone = vi.fn();
const MODALS: [string, () => React.ReactElement][] = [
    ['AuthModal', () => <AuthModal isOpen onClose={onDone} />],
    ['RecipientAuthModal', () => <RecipientAuthModal authorName="Sam" onAuthSuccess={onDone} />],
];

const google = () => screen.getByRole('button', { name: 'Continue with Google' });
const failGoogle = async (code: string) => {
    signInWithGoogle.mockRejectedValueOnce({ code });
    fireEvent.click(google());
    await waitFor(() => expect(google()).toBeEnabled());
};

describe.each(MODALS)('%s Google sign-in failures', (name, modal) => {
    beforeEach(() => vi.clearAllMocks());
    afterEach(() => vi.restoreAllMocks());

    it('shows no error when the person closes the Google window', async () => {
        render(modal());
        await failGoogle('auth/popup-blocked');
        expect(screen.getByText(BLOCKED)).toBeInTheDocument();
        await failGoogle('auth/popup-closed-by-user');
        expect(screen.queryByText(BLOCKED)).toBeNull();
        expect(screen.queryByText(GENERIC)).toBeNull();
        expect(onDone).not.toHaveBeenCalled();
    });

    it('explains a blocked window', async () => {
        render(modal());
        expect(screen.queryByText(IN_APP_BROWSER_MESSAGE)).toBeNull();
        await failGoogle('auth/popup-blocked');
        expect(screen.getByText(BLOCKED)).toBeInTheDocument();
        if (name === 'AuthModal') expect(screen.getByRole('alert')).toHaveTextContent(BLOCKED);
    });

    describe('inside another app', () => {
        const writeText = vi.fn();
        beforeEach(() => {
            vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IN_APP_UA);
            Object.defineProperty(navigator, 'clipboard', {
                value: { writeText },
                configurable: true,
            });
        });
        afterEach(() => {
            Reflect.deleteProperty(navigator, 'clipboard');
        });

        it('replaces the Google button with the note and keeps email sign-in', () => {
            const { container } = render(modal());
            expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
            expect(screen.getByText(IN_APP_BROWSER_MESSAGE)).toBeInTheDocument();
            expect(container.querySelector('input[type="email"]')).not.toBeNull();
            expect(container.querySelector('input[type="password"]')).not.toBeNull();
        });

        it('copies the full address of this page', async () => {
            writeText.mockResolvedValueOnce(undefined);
            render(modal());
            fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
            expect(await screen.findByText(/Link copied/)).toBeInTheDocument();
            expect(writeText).toHaveBeenCalledWith(window.location.href);
        });

        it('shows the link to copy by hand when copying fails', async () => {
            writeText.mockRejectedValueOnce(new Error('denied'));
            render(modal());
            fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
            expect(await screen.findByLabelText('Link to this page')).toHaveValue(
                window.location.href
            );
        });
    });

    it('keeps the Google button in a normal browser', () => {
        render(modal());
        expect(google()).toBeEnabled();
        expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
    });
});

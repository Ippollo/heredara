import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    user: null as unknown,
    reload: vi.fn(),
    resend: vi.fn(),
    wasSent: vi.fn(),
}));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('../../services/authService', () => ({
    reloadEmailVerified: () => mocks.reload(),
    resendVerificationEmail: () => mocks.resend(),
    wasVerificationSent: (uid: string) => mocks.wasSent(uid),
}));

import ConfirmEmailBanner from '../../components/ConfirmEmailBanner';

const account = (over: Record<string, unknown> = {}) => ({
    uid: 'u1',
    email: 'ada@example.com',
    emailVerified: false,
    providerData: [{ providerId: 'password' }],
    ...over,
});
const settle = () => act(async () => {});
const show = async () => {
    const view = render(<ConfirmEmailBanner />);
    await settle();
    return view;
};
const notice = () => screen.queryByRole('status');
const resend = async () => {
    fireEvent.click(screen.getByRole('button', { name: /^(Send|Resend) link$/ }));
    await settle();
};
const look = async (event: 'focus' | 'visibilitychange') => {
    fireEvent(event === 'focus' ? window : document, new Event(event));
    await settle();
};

describe('ConfirmEmailBanner', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        sessionStorage.clear();
        mocks.user = account();
        mocks.reload.mockResolvedValue(false);
        mocks.resend.mockResolvedValue(undefined);
        mocks.wasSent.mockResolvedValue(false);
    });
    afterEach(() => vi.restoreAllMocks());

    it.each([
        ['nobody is signed in', null],
        ['a Google account', account({ providerData: [{ providerId: 'google.com' }] })],
        ['a confirmed address', account({ emailVerified: true })],
    ])('shows nothing for %s', async (_name, user) => {
        mocks.user = user;
        const { container } = await show();
        expect(container.textContent).toBe('');
        expect(mocks.reload).not.toHaveBeenCalled();
    });

    it('names the address and does not claim a link was sent', async () => {
        await show();
        expect(notice()).toHaveTextContent('Confirm your email address (ada@example.com)');
        expect(notice()).not.toHaveTextContent(/check your inbox/i);
    });

    it('mentions the inbox once a send succeeded this session', async () => {
        mocks.wasSent.mockResolvedValue(true);
        await show();
        expect(notice()).toHaveTextContent('Check your inbox for the link.');
        expect(screen.getByRole('button', { name: 'Resend link' })).toBeInTheDocument();
    });

    it('disables Resend while sending, then says it was sent', async () => {
        let done: () => void = () => {};
        mocks.resend.mockReturnValue(new Promise<void>((resolve) => (done = resolve)));
        await show();
        await resend();
        expect(screen.getByRole('button', { name: 'Send link' })).toBeDisabled();
        await act(async () => done());
        expect(screen.getByRole('button', { name: 'Resend link' })).toBeEnabled();
        expect(notice()).toHaveTextContent('Link sent. Check your inbox and spam folder.');
    });

    it.each([
        ['auth/too-many-requests', 'Too many attempts. Wait a few minutes and try again.'],
        ['auth/network-request-failed', "Can't reach the server. Check your connection."],
        ['auth/internal-error', "Couldn't send the link. Please try again."],
    ])('explains a failed resend (%s)', async (code, message) => {
        mocks.resend.mockRejectedValue({ code });
        await show();
        await resend();
        expect(notice()).toHaveTextContent(message);
    });

    it.each(['focus', 'visibilitychange'] as const)(
        'clears on %s once confirmed, and stops checking',
        async (event) => {
            await show();
            mocks.reload.mockResolvedValue(true);
            await look(event);
            expect(notice()).toBeNull();
            const calls = mocks.reload.mock.calls.length;
            await look(event);
            expect(mocks.reload).toHaveBeenCalledTimes(calls);
        }
    );

    it('stays quietly when the check fails', async () => {
        mocks.reload.mockRejectedValue(new Error('offline'));
        await show();
        await look('focus');
        expect(notice()).toHaveTextContent('Confirm your email address');
    });

    it('removes its listeners on unmount', async () => {
        const view = await show();
        view.unmount();
        const calls = mocks.reload.mock.calls.length;
        await look('focus');
        await look('visibilitychange');
        expect(mocks.reload).toHaveBeenCalledTimes(calls);
    });

    it('stays dismissed for this account, and shows again for another', async () => {
        const view = await show();
        fireEvent.click(screen.getByRole('button', { name: 'Dismiss email notice' }));
        expect(notice()).toBeNull();
        view.unmount();
        const again = await show();
        expect(notice()).toBeNull();

        mocks.user = account({ uid: 'u2', email: 'bo@example.com' });
        again.rerender(<ConfirmEmailBanner />);
        await settle();
        expect(notice()).toHaveTextContent('bo@example.com');
    });
});

/**
 * LegacyPortal sign-out: a linked, signed-in recipient can sign out, and the portal
 * drops what it loaded and returns to the legacy-key prompt.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

let currentUser: { uid: string } | null = { uid: 'recipient-uid' };
const authListeners = new Set<() => void>();

vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => {
        const [, force] = React.useReducer((n: number) => n + 1, 0);
        React.useEffect(() => {
            authListeners.add(force);
            return () => void authListeners.delete(force);
        }, []);
        return { user: currentUser, loading: false };
    },
}));

const logoutUser = vi.fn(async () => {
    currentUser = null;
    authListeners.forEach((notify) => notify());
});
vi.mock('../../services/authService', () => ({ logoutUser: () => logoutUser() }));

const checkLegacyAccess = vi.fn();
vi.mock('../../services/legacyService', () => ({
    verifyLegacyAccess: vi.fn(),
    fetchLegacyEntries: vi.fn(),
    linkLegacyAccount: vi.fn(),
    checkLegacyAccess: (...args: unknown[]): Promise<any> => checkLegacyAccess(...args),
    linkedAccountHeaders: async () => ({ 'Content-Type': 'application/json' }),
}));

vi.mock('../../components/legacy/RecipientAuthModal', () => ({
    RecipientAuthModal: (): null => null,
}));

import LegacyPortal from '../../components/legacy/LegacyPortal';

beforeEach(() => {
    currentUser = { uid: 'recipient-uid' };
    logoutUser.mockClear();
    checkLegacyAccess.mockReset();
    checkLegacyAccess.mockResolvedValue({
        hasAccess: true,
        authorName: 'Grandma Rose',
        recipientName: 'Sam',
        dedicationMessage: 'For my dear Sam',
    });
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
            json: async (): Promise<any> => ({ success: true, data: { entries: [] } }),
        }))
    );
});

describe('LegacyPortal sign-out', () => {
    it('signs out, clears the portal and returns to the key prompt', async () => {
        render(<LegacyPortal accessKey="access-key-1" />);

        expect(await screen.findByText(/For my dear Sam/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /sign out/i }));

        expect(await screen.findByText('Enter your Legacy Key to continue')).toBeInTheDocument();
        expect(logoutUser).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(/For my dear Sam/)).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /sign out/i })).not.toBeInTheDocument();
        expect(
            (screen.getByPlaceholderText('Enter your Legacy Key') as HTMLInputElement).value
        ).toBe('');
        // No further access check for the signed-out user.
        expect(checkLegacyAccess).toHaveBeenCalledTimes(1);
    });

    it('shows no sign-out control when nobody is signed in', async () => {
        currentUser = null;
        render(<LegacyPortal accessKey="access-key-1" />);

        expect(await screen.findByText('Enter your Legacy Key to continue')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /sign out/i })).not.toBeInTheDocument();
    });
});

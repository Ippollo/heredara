import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    state: { allowed: null as boolean | null, enforced: null as boolean | null, loading: false },
}));
vi.mock('../../hooks/useAiAccess', () => ({ useAiAccess: () => mocks.state }));

import AiWaitlistBanner from '../../components/AiWaitlistBanner';

describe('AiWaitlistBanner', () => {
    beforeEach(() => sessionStorage.clear());

    it.each([
        ['loading', { allowed: null, enforced: null, loading: true }],
        ['unknown (error)', { allowed: null, enforced: null, loading: false }],
        ['allowed', { allowed: true, enforced: true, loading: false }],
    ])('shows nothing when %s', (_name, state) => {
        mocks.state = state;
        const { container } = render(<AiWaitlistBanner />);
        expect(container.textContent).toBe('');
    });

    it('shows the notice when allowed is false, and Dismiss hides it for the session', () => {
        mocks.state = { allowed: false, enforced: true, loading: false };
        const first = render(<AiWaitlistBanner />);
        expect(screen.getByText(/on the waitlist for AI features/i)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(screen.queryByText(/on the waitlist/i)).toBeNull();
        first.unmount();
        render(<AiWaitlistBanner />);
        expect(screen.queryByText(/on the waitlist/i)).toBeNull();
    });
});

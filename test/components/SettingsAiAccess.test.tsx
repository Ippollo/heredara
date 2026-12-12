import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    getUsage: vi.fn(),
    state: { allowed: null as boolean | null, enforced: null as boolean | null, loading: false },
}));
vi.mock('../../services/geminiService', () => ({ getUsage: mocks.getUsage }));
vi.mock('../../hooks/useAiAccess', () => ({ useAiAccess: () => mocks.state }));

import AiUsageSection from '../../components/settings/AiUsageSection';

describe('Settings AI access line', () => {
    beforeEach(() => {
        mocks.getUsage.mockReturnValue(new Promise(() => {}));
    });

    it('says Active when allowed', async () => {
        mocks.state = { allowed: true, enforced: true, loading: false };
        render(<AiUsageSection />);
        await waitFor(() => expect(screen.getByText('Active')).toBeTruthy());
        expect(screen.getByText('AI access')).toBeTruthy();
    });

    it('says Waitlist when not allowed', () => {
        mocks.state = { allowed: false, enforced: true, loading: false };
        render(<AiUsageSection />);
        expect(screen.getByText('Waitlist')).toBeTruthy();
    });

    it('hides the line when the allowlist is not enforced, or while unknown', () => {
        mocks.state = { allowed: true, enforced: false, loading: false };
        const a = render(<AiUsageSection />);
        expect(screen.queryByText('AI access')).toBeNull();
        a.unmount();
        mocks.state = { allowed: null, enforced: null, loading: true };
        render(<AiUsageSection />);
        expect(screen.queryByText('AI access')).toBeNull();
    });
});

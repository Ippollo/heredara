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
        vi.clearAllMocks();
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

    const usageCard = () => screen.queryByText('AI usage today');

    it('shows no usage card to a waitlisted user, and does not ask for usage', async () => {
        mocks.state = { allowed: false, enforced: true, loading: false };
        render(<AiUsageSection />);
        await vi.dynamicImportSettled();
        expect(screen.getByText('Waitlist')).toBeTruthy();
        expect(usageCard()).toBeNull();
        expect(screen.queryByTestId('ai-usage-loading')).toBeNull();
        expect(mocks.getUsage).not.toHaveBeenCalled();
    });

    it('waits for the access check before showing the usage card', async () => {
        mocks.state = { allowed: null, enforced: null, loading: true };
        const view = render(<AiUsageSection />);
        await vi.dynamicImportSettled();
        expect(usageCard()).toBeNull();
        expect(mocks.getUsage).not.toHaveBeenCalled();

        mocks.state = { allowed: true, enforced: true, loading: false };
        view.rerender(<AiUsageSection />);
        expect(usageCard()).toBeTruthy();
        await waitFor(() => expect(mocks.getUsage).toHaveBeenCalledTimes(1));
    });

    it.each([
        ['the access check fails', { allowed: null, enforced: null, loading: false }],
        ['the user has access', { allowed: true, enforced: true, loading: false }],
        ['the allowlist is not enforced', { allowed: true, enforced: false, loading: false }],
    ])('shows the usage card when %s', async (_name, state) => {
        mocks.state = state;
        render(<AiUsageSection />);
        expect(usageCard()).toBeTruthy();
        await waitFor(() => expect(mocks.getUsage).toHaveBeenCalledTimes(1));
    });
});

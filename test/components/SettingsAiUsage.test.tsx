process.env.TZ = 'America/New_York';

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ getUsage: vi.fn() }));
vi.mock('../../services/geminiService', () => ({ getUsage: mocks.getUsage }));
vi.mock('../../hooks/useAiAccess', () => ({
    useAiAccess: () => ({
        allowed: null as boolean | null,
        enforced: null as boolean | null,
        loading: false,
    }),
}));

import AiUsageSection from '../../components/settings/AiUsageSection';

const summary = {
    day: '2099-01-01',
    resetsAt: '2099-01-02T00:00:00.000Z',
    groups: {
        transcribe: { used: 2, cap: 10 },
        analyze: { used: 3, cap: 20 },
        mentor: { used: 75, cap: 75 },
        search: { used: 0, cap: 25 },
        insight: { used: 1, cap: 10 },
        image: { used: 4, cap: 5 },
        portalChat: { used: 0, cap: 50 },
        profileRebuild: { used: 1, cap: 6 },
    },
    month: { resetsAt: '2099-02-01T05:00:00.000Z', groups: { image: { used: 40, cap: 100 } } },
};

describe('Settings AI usage readout', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // 10:00 AM in New York on the day of the summary: only Date is faked.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2099-01-01T15:00:00.000Z'));
    });
    afterEach(() => vi.useRealTimers());

    it('shows loading, then the counts and the reset time', async () => {
        mocks.getUsage.mockResolvedValue(summary);
        render(<AiUsageSection />);
        expect(screen.getByTestId('ai-usage-loading')).toBeTruthy();

        await waitFor(() => expect(screen.getByText('Mentor messages')).toBeTruthy());
        const row = (name: string) => screen.getByText(name).closest('li')!;
        expect(row('Transcriptions').textContent).toContain('2 / 10');
        expect(row('Entry analyses').textContent).toContain('3 / 20');
        expect(row('Mentor messages').textContent).toContain('75 / 75');
        expect(row('Journal searches').textContent).toContain('0 / 25');
        expect(row('Insights').textContent).toContain('1 / 10');
        expect(row('Images').textContent).toContain('4 / 5');
        expect(row('Images').textContent).toContain('This month');
        expect(row('Images').textContent).toContain('40 / 100');
        expect(row('Portal chat messages').textContent).toContain('0 / 50');
        expect(screen.queryByText(/profile updates/i)).toBeNull();
        expect(document.body.textContent).toContain(
            'Resets in 9 hours. The monthly image limit resets on February 1.'
        );
    });

    it('says a group is turned off when its cap is 0', async () => {
        mocks.getUsage.mockResolvedValue({
            ...summary,
            groups: { ...summary.groups, image: { used: 0, cap: 0 } },
        });
        render(<AiUsageSection />);
        await waitFor(() => expect(screen.getByText('Images')).toBeTruthy());
        expect(screen.getByText('Images').closest('li')!.textContent).toContain('Turned off');
    });

    it('shows an error when the usage cannot be loaded', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        mocks.getUsage.mockRejectedValue(new Error('offline'));
        render(<AiUsageSection />);
        await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
        expect(screen.getByRole('alert').textContent).toContain("Couldn't load your AI usage");
        expect(screen.queryByTestId('ai-usage-loading')).toBeNull();
    });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const exportJournal = vi.hoisted(() =>
    vi.fn<(onProgress?: (p: unknown) => void) => Promise<unknown>>()
);
vi.mock('../../services/journalExportService', () => ({ exportJournal }));
vi.mock('../../services/authService', () => ({
    getReauthMethods: (): string[] => [],
    reauthenticateCurrentUser: vi.fn(),
}));
vi.mock('../../services/accountService', () => ({
    deleteAccount: vi.fn(),
    finishAccountDeletion: vi.fn(),
}));

import PrivacyDataTab from '../../components/settings/PrivacyDataTab';

const setup = () =>
    render(<PrivacyDataTab hasPasscode={false} onUpdatePasscode={vi.fn()} uid="u1" />);
const click = () => fireEvent.click(screen.getByRole('button', { name: /export my journal/i }));

beforeEach(() => {
    exportJournal.mockReset();
});

describe('Settings, Privacy & Data: export', () => {
    it('the button starts the export and shows progress, then the result', async () => {
        let finish: (v: unknown) => void = () => {};
        exportJournal.mockImplementation(
            (onProgress: (p: { done: number; total: number }) => void) => {
                onProgress({ done: 11, total: 40 });
                return new Promise((resolve) => (finish = resolve));
            }
        );
        setup();
        click();
        expect(await screen.findByText('Exporting 12 of 40…')).toBeInTheDocument();
        expect(exportJournal).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', { name: /exporting/i })).toBeDisabled();
        // The rest of Settings stays usable.
        expect(screen.getByRole('button', { name: /set passcode/i })).toBeEnabled();
        finish({ exported: 40, skipped: 1, failures: 2 });
        expect(await screen.findByRole('status')).toHaveTextContent(
            /Exported 40 entries.*1 unreadable skipped, 2 files missing/
        );
    });

    it('shows an error when the export fails, and can be retried', async () => {
        exportJournal.mockRejectedValueOnce(new Error('offline'));
        setup();
        click();
        expect(await screen.findByRole('alert')).toHaveTextContent(/could not export/i);
        exportJournal.mockResolvedValueOnce({ exported: 1, skipped: 0, failures: 0 });
        click();
        await waitFor(() =>
            expect(screen.getByRole('status')).toHaveTextContent('Exported 1 entry.')
        );
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

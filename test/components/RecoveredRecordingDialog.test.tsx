import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { RecoveredRecordingDialog } from '../../components/RecordingDialogs';

const renderDialog = (onDiscard: () => void) =>
    render(
        <RecoveredRecordingDialog
            durationMs={60000}
            startedAt={Date.now()}
            busy={false}
            onSave={vi.fn()}
            onDiscard={onDiscard}
        />
    );

describe('RecoveredRecordingDialog discard', () => {
    it('asks in the app before discarding, not with window.confirm', async () => {
        const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
        const onDiscard = vi.fn();
        renderDialog(onDiscard);

        fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
        const dialog = screen.getByRole('alertdialog', {
            name: 'Discard the recovered recording?',
        });
        expect(onDiscard).not.toHaveBeenCalled();

        await act(async () => {
            fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));
        });
        expect(onDiscard).toHaveBeenCalledTimes(1);
        expect(nativeConfirm).not.toHaveBeenCalled();
        nativeConfirm.mockRestore();
    });

    it('keeps the recording when the dialog is cancelled', async () => {
        const onDiscard = vi.fn();
        renderDialog(onDiscard);
        fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
        await act(async () => {
            fireEvent.keyDown(window, { key: 'Escape' });
        });
        expect(onDiscard).not.toHaveBeenCalled();
    });
});

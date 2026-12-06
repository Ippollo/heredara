import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { useConfirm } from '../../components/ConfirmDialog';

const Harness: React.FC<{ onResult: (value: boolean) => void }> = ({ onResult }) => {
    const { confirm, confirmDialog } = useConfirm();
    return (
        <>
            <button
                onClick={async () =>
                    onResult(
                        await confirm({
                            title: 'Delete it?',
                            message: 'Gone for good.',
                            confirmLabel: 'Delete',
                            cancelLabel: 'Keep',
                        })
                    )
                }
            >
                open
            </button>
            {confirmDialog}
        </>
    );
};

const open = async (onResult: (value: boolean) => void) => {
    render(<Harness onResult={onResult} />);
    await act(async () => {
        fireEvent.click(screen.getByText('open'));
    });
};

describe('useConfirm / ConfirmDialog', () => {
    it('renders an accessible alertdialog with focus on the safe button', async () => {
        await open(vi.fn());
        const dialog = screen.getByRole('alertdialog');
        expect(dialog).toHaveAccessibleName('Delete it?');
        expect(dialog).toHaveAccessibleDescription('Gone for good.');
        expect(screen.getByRole('button', { name: 'Keep' })).toHaveFocus();
    });

    it('resolves true on the confirm button and closes', async () => {
        const onResult = vi.fn();
        await open(onResult);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        });
        expect(onResult).toHaveBeenCalledWith(true);
        expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('resolves false on the cancel button', async () => {
        const onResult = vi.fn();
        await open(onResult);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
        });
        expect(onResult).toHaveBeenCalledWith(false);
    });

    it('resolves false on Escape', async () => {
        const onResult = vi.fn();
        await open(onResult);
        await act(async () => {
            fireEvent.keyDown(window, { key: 'Escape' });
        });
        expect(onResult).toHaveBeenCalledWith(false);
        expect(screen.queryByRole('alertdialog')).toBeNull();
    });
});

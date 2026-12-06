import { describe, it, expect, vi } from 'vitest';
import React, { useRef, useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { useFocusTrap } from '../../hooks/useFocusTrap';

const Modal: React.FC<{ onEscape?: () => void; onClose?: () => void }> = ({
    onEscape,
    onClose,
}) => {
    const ref = useRef<HTMLDivElement>(null);
    useFocusTrap(ref, { onEscape });
    return (
        <div ref={ref} role="dialog" tabIndex={-1} aria-label="Test dialog">
            <button>first</button>
            <input aria-label="middle" />
            <button disabled>disabled one</button>
            <button onClick={onClose}>last</button>
        </div>
    );
};

const Harness: React.FC<{ onEscape?: () => void }> = ({ onEscape }) => {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button onClick={() => setOpen(true)}>opener</button>
            {open && <Modal onEscape={onEscape} onClose={() => setOpen(false)} />}
        </>
    );
};

describe('useFocusTrap', () => {
    it('moves focus to the first focusable element when the modal opens', () => {
        render(<Modal />);
        expect(screen.getByRole('button', { name: 'first' })).toHaveFocus();
    });

    it('leaves focus alone when something inside already has it', () => {
        const Pre: React.FC = () => {
            const ref = useRef<HTMLDivElement>(null);
            useFocusTrap(ref);
            return (
                <div ref={ref}>
                    <button>a</button>
                    <input aria-label="named" autoFocus />
                </div>
            );
        };
        render(<Pre />);
        expect(screen.getByLabelText('named')).toHaveFocus();
    });

    it('wraps Tab from the last element to the first, and Shift+Tab back', () => {
        render(<Modal />);
        const first = screen.getByRole('button', { name: 'first' });
        const last = screen.getByRole('button', { name: 'last' });

        last.focus();
        fireEvent.keyDown(last, { key: 'Tab' });
        expect(first).toHaveFocus();

        fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
        expect(last).toHaveFocus();
    });

    it('does not interfere with Tab in the middle', () => {
        render(<Modal />);
        const input = screen.getByLabelText('middle');
        input.focus();
        const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        input.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
    });

    it('calls onEscape on Escape, and ignores Escape when there is no handler', () => {
        const onEscape = vi.fn();
        const { unmount } = render(<Modal onEscape={onEscape} />);
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(onEscape).toHaveBeenCalledTimes(1);
        unmount();

        const bare = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
        });
        render(<Modal />);
        screen.getByRole('dialog').dispatchEvent(bare);
        expect(bare.defaultPrevented).toBe(false);
    });

    it('returns focus to the opener when the modal closes', () => {
        render(<Harness />);
        const opener = screen.getByRole('button', { name: 'opener' });
        opener.focus();
        fireEvent.click(opener);
        expect(screen.getByRole('button', { name: 'first' })).toHaveFocus();

        fireEvent.click(screen.getByRole('button', { name: 'last' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(opener).toHaveFocus();
    });
});

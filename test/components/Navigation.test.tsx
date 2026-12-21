import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Sidebar } from '../../components/Sidebar';
import { MobileFooter } from '../../components/MobileNavigation';

const NAV = ['Record', 'Journal', 'Insights', 'Mentor'];

describe('Navigation', () => {
    it('the sidebar shows Record, Journal, Insights and Mentor, and no Biographer or Legacy', () => {
        const setView = vi.fn();
        render(
            <Sidebar
                view="home"
                setView={setView}
                onOpenSettings={vi.fn()}
                onLock={vi.fn()}
                hasSecurity={false}
            />
        );
        const labels = screen
            .getAllByRole('button')
            .map((b) => b.textContent?.trim())
            .filter((t) => t && t !== 'Settings');
        expect(labels).toEqual(NAV);
        expect(screen.queryByText(/Biographer/)).toBeNull();
        expect(screen.queryByText(/Legacy/)).toBeNull();
        expect(screen.getByRole('button', { name: 'Record' })).toHaveAttribute(
            'aria-current',
            'page'
        );

        fireEvent.click(screen.getByRole('button', { name: 'Record' }));
        expect(setView).toHaveBeenCalledWith('home');
    });

    it('the phone navigation shows the same views, with Record as the centre button', () => {
        const setView = vi.fn();
        render(<MobileFooter view="journal" setView={setView} onOpenSettings={vi.fn()} />);
        for (const label of NAV) {
            expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
        }
        expect(screen.queryByText(/Biographer/)).toBeNull();
        expect(screen.queryByText(/Legacy/)).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Record' }));
        expect(setView).toHaveBeenCalledWith('home');
    });

    it('the phone bar fills its fifth slot with Settings, which opens the Settings dialog', () => {
        const onOpenSettings = vi.fn();
        render(<MobileFooter view="home" setView={vi.fn()} onOpenSettings={onOpenSettings} />);
        const settings = screen.getByRole('button', { name: 'Settings' });
        expect(settings).not.toHaveAttribute('aria-current');
        fireEvent.click(settings);
        expect(onOpenSettings).toHaveBeenCalledTimes(1);
    });
});

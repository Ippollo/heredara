import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '../../contexts/ThemeContext';
import AppearanceTab from '../../components/settings/AppearanceTab';

describe('Settings Appearance tiles', () => {
    it('gives each tile its own theme so it previews that palette', () => {
        render(
            <ThemeProvider>
                <AppearanceTab />
            </ThemeProvider>
        );
        const sage = screen.getByRole('button', { name: /Sage/ });
        expect(sage.getAttribute('data-theme')).toBe('sage');
        expect(screen.getByRole('button', { name: /Earthy/ }).getAttribute('data-theme')).toBe(
            'earthy'
        );
    });

    it('marks the chosen theme as pressed', () => {
        render(
            <ThemeProvider>
                <AppearanceTab />
            </ThemeProvider>
        );
        const earthy = screen.getByRole('button', { name: /Earthy/ });
        const navy = screen.getByRole('button', { name: /Navy/ });
        expect(earthy.getAttribute('aria-pressed')).toBe('true');
        fireEvent.click(navy);
        expect(navy.getAttribute('aria-pressed')).toBe('true');
        expect(earthy.getAttribute('aria-pressed')).toBe('false');
        expect(document.documentElement.getAttribute('data-theme')).toBe('navy');
    });
});

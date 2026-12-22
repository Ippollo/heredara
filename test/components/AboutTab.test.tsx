/**
 * The About tab shows the app name and version, and a feedback link that opens an email
 * (it replaced a placeholder Google Form link).
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import AboutTab from '../../components/settings/AboutTab';
import { version } from '../../package.json';

describe('AboutTab', () => {
    it('renders the app name and version', () => {
        render(<AboutTab />);

        expect(screen.getByRole('heading', { name: 'Heredara' })).toBeInTheDocument();
        expect(screen.getByText(`Version ${version}`)).toBeInTheDocument();
    });

    it('links feedback to an email draft that carries only the app version', () => {
        render(<AboutTab />);

        const href = screen.getByRole('link', { name: 'Send feedback' }).getAttribute('href');
        expect(decodeURIComponent(href ?? '')).toBe(
            `mailto:hello@heredara.com?subject=Heredara feedback (version ${version})`
        );
    });

    it('has no link to the placeholder form', () => {
        const { container } = render(<AboutTab />);

        expect(container.querySelector('a[href*="YOUR_FORM_ID"]')).toBeNull();
        expect(container.querySelector('a[href*="forms.google.com"]')).toBeNull();
    });
});

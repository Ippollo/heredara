/**
 * The About tab shows the app name and version, and has no feedback link
 * (the placeholder Google Form link was removed).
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

    it('has no "Send Feedback" link', () => {
        render(<AboutTab />);

        expect(screen.queryByText('Send Feedback')).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /feedback/i })).not.toBeInTheDocument();
    });

    it('has no link to the placeholder form', () => {
        const { container } = render(<AboutTab />);

        expect(container.querySelector('a[href*="YOUR_FORM_ID"]')).toBeNull();
        expect(container.querySelector('a[href*="forms.google.com"]')).toBeNull();
    });
});

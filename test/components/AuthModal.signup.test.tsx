import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../../services/authService', () => ({
    signUpWithEmail: vi.fn(),
    signInWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
    sendPasswordReset: vi.fn(),
}));

import { AuthModal } from '../../components/AuthModal';

const INVITE = /Start recording today\. AI features turn on when you.re invited\./;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('AuthModal sign-up and sign-in modes', () => {
    it('sign-up mode shows Create Account and the invite line', () => {
        render(<AuthModal isOpen onClose={vi.fn()} initialMode="signup" />);
        expect(screen.getByRole('heading', { name: 'Create Account' })).toBeInTheDocument();
        expect(screen.getByText(INVITE)).toBeInTheDocument();
    });

    it('sign-in and reset views do not show it, and switching modes toggles it', () => {
        render(<AuthModal isOpen onClose={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
        expect(screen.queryByText(INVITE)).toBeNull();
        click('Forgot password?');
        expect(screen.queryByText(INVITE)).toBeNull();
        click('Back to sign in');
        click("Don't have an account? Sign up");
        expect(screen.getByText(INVITE)).toBeInTheDocument();
        click('Already have an account? Sign in');
        expect(screen.queryByText(INVITE)).toBeNull();
    });
});

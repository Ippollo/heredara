import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';

// Skip animation timing: render the current slide straight away.
vi.mock('framer-motion', () => ({
    motion: {
        div: ({ children, className }: { children?: ReactNode; className?: string }) => (
            <div className={className}>{children}</div>
        ),
    },
    AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

// The real recorder step needs a microphone; stand in a button that "records" 7 seconds.
vi.mock('../../components/onboarding/OnboardingRecordStep', () => ({
    default: ({
        onRecordingComplete,
        hasRecording,
    }: {
        onRecordingComplete: (blob: Blob, duration: number) => void;
        hasRecording: boolean;
    }) => (
        <div>
            <h2>Your First Memory</h2>
            <button onClick={() => onRecordingComplete(new Blob(['audio']), 7)}>fake record</button>
            {hasRecording && <span>Recording ready to save</span>}
        </div>
    ),
}));

import { OnboardingTour } from '../../components/OnboardingTour';

describe('OnboardingTour', () => {
    const onComplete = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    const next = () => fireEvent.click(screen.getByRole('button', { name: /next/i }));

    it('has exactly three steps, in order: name, privacy, first memory', () => {
        render(<OnboardingTour onComplete={onComplete} />);

        expect(screen.getAllByRole('button', { name: /go to slide/i })).toHaveLength(3);
        expect(screen.getByRole('progressbar')).toHaveAttribute(
            'aria-label',
            'Onboarding progress: step 1 of 3'
        );
        expect(screen.getByText('What should we call you?')).toBeInTheDocument();

        next();
        expect(screen.getByText('Stored in Your Account')).toBeInTheDocument();
        expect(screen.getByRole('progressbar')).toHaveAttribute(
            'aria-label',
            'Onboarding progress: step 2 of 3'
        );

        next();
        expect(screen.getByText('Your First Memory')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /get started/i })).toBeInTheDocument();
        expect(onComplete).not.toHaveBeenCalled();
    });

    it('describes privacy honestly, without claiming encryption', () => {
        render(<OnboardingTour onComplete={onComplete} />);
        next();
        const text = document.body.textContent ?? '';
        expect(text).toMatch(/protected by sign-in and access rules/);
        expect(text).toMatch(/passcode only locks the app/);
        expect(text).not.toMatch(/encrypt|end-to-end|vault|only you/i);
    });

    it('hands the name and the first recording (with its real duration) to onComplete', () => {
        render(<OnboardingTour onComplete={onComplete} />);
        fireEvent.change(screen.getByPlaceholderText(/first name/i), {
            target: { value: '  Ada ' },
        });
        next();
        next();
        fireEvent.click(screen.getByText('fake record'));
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));

        expect(onComplete).toHaveBeenCalledTimes(1);
        const result = onComplete.mock.calls[0][0];
        expect(result.userName).toBe('Ada');
        expect(result.firstRecording.duration).toBe(7);
        expect(result.firstRecording.blob).toBeInstanceOf(Blob);
    });

    it('finishing the last step without a recording completes with no recording', () => {
        render(<OnboardingTour onComplete={onComplete} />);
        next();
        next();
        fireEvent.click(screen.getByRole('button', { name: /get started/i }));

        expect(onComplete).toHaveBeenCalledWith({ userName: undefined, firstRecording: undefined });
    });

    it('skipping completes onboarding with an empty result', () => {
        render(<OnboardingTour onComplete={onComplete} />);
        fireEvent.click(screen.getByTitle('Skip onboarding'));

        expect(onComplete).toHaveBeenCalledTimes(1);
        expect(onComplete).toHaveBeenCalledWith({});
    });
});

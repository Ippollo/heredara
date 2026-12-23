import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import MentorInputArea from '../../components/mentor/MentorInputArea';

const renderArea = (waitlisted: boolean) =>
    render(
        <MentorInputArea
            inputText=""
            onInputChange={vi.fn()}
            onSend={vi.fn()}
            isTyping={false}
            waitlisted={waitlisted}
        />
    );

describe('MentorInputArea safety line', () => {
    it('says the Mentor is an AI and where to turn in an emergency', () => {
        renderArea(false);
        expect(
            screen.getByText(
                'The Mentor is an AI, not a substitute for professional help. In an emergency, contact local emergency services.'
            )
        ).toBeInTheDocument();
    });

    it('is left out next to the waitlist note', () => {
        renderArea(true);
        expect(screen.getByRole('status')).toHaveTextContent('waitlist');
        expect(screen.queryByText(/not a substitute for professional help/)).toBeNull();
    });
});

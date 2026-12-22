/**
 * Mentor and Create image tell a waitlisted user that AI is off, and stay as usual when
 * access is granted or not known yet.
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import type { JournalEntry } from '../../types';

const mocks = vi.hoisted(() => ({ allowed: null as boolean | null }));
vi.mock('../../hooks/useAiAccess', () => ({
    useAiAccess: () => ({ allowed: mocks.allowed, enforced: true, loading: false }),
}));
vi.mock('../../services/firebaseConfig', () => ({
    auth: { currentUser: null },
    getConfigBoolean: () => true,
}));
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({ voiceSettings: { authorName: 'Sam' } }),
}));
vi.mock('../../hooks/useMentorChat', () => ({
    isErrorMessage: () => false,
    useMentorChat: () => ({
        messages: [
            { id: 'intro', role: 'model', text: "What's on your mind?" },
            { id: 'old', role: 'model', text: 'An earlier reply' },
        ],
        isTyping: false,
        initializeChat: vi.fn(),
        resetSession: vi.fn(),
        sendMessage: vi.fn(),
    }),
}));

import MentorChat from '../../components/MentorChat';
import EntryImagePanel from '../../components/entry-card/EntryImagePanel';

const renderPanel = (onGenerateArt = vi.fn()) => {
    render(
        <EntryImagePanel
            entry={{ id: 'a' } as JournalEntry}
            imageUrl={null}
            isGeneratingArt={false}
            medium={'watercolor' as React.ComponentProps<typeof EntryImagePanel>['medium']}
            confirmImageDelete={false}
            previousImageBlob={null}
            onSetMedium={vi.fn()}
            onGenerateArt={onGenerateArt}
            onUploadImage={vi.fn()}
            onDeleteImage={vi.fn()}
            onUndoImage={vi.fn()}
            onImageError={vi.fn()}
            onLightboxOpen={vi.fn()}
        />
    );
    return onGenerateArt;
};

beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
});
beforeEach(() => {
    mocks.allowed = null;
});

describe('waitlisted user', () => {
    beforeEach(() => {
        mocks.allowed = false;
    });

    it('sees a note instead of the Mentor input and greeting, and keeps earlier messages', () => {
        render(<MentorChat onClose={vi.fn()} />);
        expect(screen.getByText(/Mentor will turn on when/)).toBeInTheDocument();
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(screen.queryByText("What's on your mind?")).toBeNull();
        expect(screen.getByText('An earlier reply')).toBeInTheDocument();
    });

    it('cannot create an image, is told why, and can still upload a photo', () => {
        const onGenerateArt = renderPanel();
        const button = screen.getByRole('button', { name: 'Create image' });
        expect(button).toBeDisabled();
        fireEvent.click(button);
        expect(onGenerateArt).not.toHaveBeenCalled();
        expect(screen.getByText(/Image creation turns on/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Upload a photo' })).toBeEnabled();
    });
});

describe.each([
    ['allowed', true],
    ['unknown', null],
])('when access is %s', (_name, allowed) => {
    beforeEach(() => {
        mocks.allowed = allowed;
    });

    it('leaves the Mentor and Create image as usual', () => {
        render(<MentorChat onClose={vi.fn()} />);
        expect(screen.getByRole('textbox')).toBeInTheDocument();
        expect(screen.getByText("What's on your mind?")).toBeInTheDocument();
        const onGenerateArt = renderPanel();
        fireEvent.click(screen.getByRole('button', { name: 'Create image' }));
        expect(onGenerateArt).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(/when you.re invited/)).toBeNull();
    });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

const mentor = vi.hoisted(() => ({ isTyping: false, sendMessage: vi.fn() }));

vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({ entries: [] as unknown[], voiceSettings: {} }),
}));
vi.mock('../../hooks/useAiAccess', () => ({
    useAiAccess: () => ({ allowed: true, enforced: true, loading: false }),
}));
vi.mock('../../hooks/usePinnedInsights', () => ({
    usePinnedInsights: () => ({ showToast: false, pinnedIds: new Set(), pinnedCount: 0 }),
}));
vi.mock('../../hooks/useMentorChat', () => ({
    isErrorMessage: () => false,
    useMentorChat: () => ({
        messages: [] as unknown[],
        isTyping: mentor.isTyping,
        initializeChat: vi.fn(),
        resetSession: vi.fn(),
        sendMessage: mentor.sendMessage,
    }),
}));

import MentorChat from '../../components/MentorChat';

const typeAndPressEnter = (text: string) => {
    render(<MentorChat onClose={vi.fn()} />);
    const box = screen.getByLabelText('Message your mentor');
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: 'Enter' });
    return box;
};

describe('MentorChat sending', () => {
    beforeEach(() => {
        // jsdom has no scrollIntoView.
        Element.prototype.scrollIntoView = vi.fn();
        mentor.isTyping = false;
        mentor.sendMessage.mockReset();
        // The reply never arrives in these tests.
        mentor.sendMessage.mockReturnValue(new Promise(() => {}));
    });

    it('empties the box as soon as the message is sent, before the reply', () => {
        const box = typeAndPressEnter('hello');
        expect(mentor.sendMessage).toHaveBeenCalledWith('hello');
        expect(box).toHaveValue('');
    });

    it('keeps a draft when Enter is pressed while a reply is pending', () => {
        mentor.isTyping = true;
        const box = typeAndPressEnter('next thought');
        expect(mentor.sendMessage).not.toHaveBeenCalled();
        expect(box).toHaveValue('next thought');
    });
});

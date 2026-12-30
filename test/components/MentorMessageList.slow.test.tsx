import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { act, render, screen } from '@testing-library/react';

vi.mock('../../hooks/useMentorChat', () => ({ isErrorMessage: () => false }));

import MentorMessageList from '../../components/mentor/MentorMessageList';
import type { ChatMessage } from '../../hooks/useMentorChat';
import { SLOW_NOTICE_DELAY_MS } from '../../hooks/useSlowNotice';

const NOTE = 'Still thinking. This one is taking a while.';

const list = (isTyping: boolean, messages: ChatMessage[] = []) => (
    <MentorMessageList
        messages={messages}
        pinnedIds={new Set()}
        onPinMessage={() => {}}
        isTyping={isTyping}
        messagesEndRef={React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>}
    />
);
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('MentorMessageList pending reply', () => {
    it('shows one Mentor label and nothing to pin until the reply lands', () => {
        const pending: ChatMessage = { id: 'b1', role: 'model', text: '', isStreaming: true };
        const view = render(list(true, [pending]));
        expect(screen.getAllByText('Mentor')).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'Pin this insight' })).toBeNull();
        view.rerender(list(false, [{ ...pending, text: 'A reply', isStreaming: false }]));
        expect(screen.getAllByText('Mentor')).toHaveLength(1);
        expect(screen.getByText('A reply')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Pin this insight' })).toBeInTheDocument();
    });
});

describe('MentorMessageList slow reply', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('says it is still going after 30 seconds, in the status region already there', () => {
        render(list(true));
        const status = screen.getByRole('status');
        expect(status).toBeEmptyDOMElement();
        advance(SLOW_NOTICE_DELAY_MS - 1);
        expect(screen.queryByText(NOTE)).toBeNull();
        advance(1);
        expect(status).toHaveTextContent(NOTE);
    });

    it('drops the line once the reply lands or fails, and starts over for the next one', () => {
        const view = render(list(true));
        advance(SLOW_NOTICE_DELAY_MS);
        view.rerender(list(false));
        expect(screen.queryByText(NOTE)).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
        view.rerender(list(true));
        expect(screen.queryByText(NOTE)).toBeNull();
    });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { act, render, screen } from '@testing-library/react';

vi.mock('../../hooks/useMentorChat', () => ({ isErrorMessage: () => false }));

import MentorMessageList from '../../components/mentor/MentorMessageList';
import { SLOW_NOTICE_DELAY_MS } from '../../hooks/useSlowNotice';

const NOTE = 'Still thinking. This one is taking a while.';

const list = (isTyping: boolean) => (
    <MentorMessageList
        messages={[]}
        pinnedIds={new Set()}
        onPinMessage={() => {}}
        isTyping={isTyping}
        messagesEndRef={React.createRef<HTMLDivElement>() as React.RefObject<HTMLDivElement>}
    />
);
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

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

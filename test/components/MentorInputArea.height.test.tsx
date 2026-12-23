import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import MentorInputArea from '../../components/mentor/MentorInputArea';

const Harness = () => {
    const [text, setText] = useState('');
    return (
        <MentorInputArea
            inputText={text}
            onInputChange={setText}
            onSend={() => setText('')}
            isTyping={false}
        />
    );
};

describe('MentorInputArea height', () => {
    afterEach(() => vi.restoreAllMocks());

    it('grows with the text, up to a limit, and shrinks back once the message is sent', () => {
        const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get');
        render(<Harness />);
        const box = screen.getByLabelText('Message your mentor');

        scrollHeight.mockReturnValue(102);
        fireEvent.change(box, { target: { value: 'two lines' } });
        expect(box.style.height).toBe('102px');

        scrollHeight.mockReturnValue(400);
        fireEvent.change(box, { target: { value: 'a great many lines' } });
        expect(box.style.height).toBe('150px');

        fireEvent.keyDown(box, { key: 'Enter' });
        expect(box).toHaveValue('');
        expect(box.style.height).toBe('auto');
    });
});

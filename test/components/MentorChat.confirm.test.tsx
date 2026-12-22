import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';

const mentor = vi.hoisted(() => ({ resetSession: vi.fn() }));

vi.mock('../../services/dbService', () => ({
    getCoreProfile: vi.fn(async () => null),
    getUserProfile: vi.fn(async () => null),
}));
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({ entries: [] as unknown[], voiceSettings: {} }),
}));
vi.mock('../../hooks/useAiAccess', () => ({
    useAiAccess: () => ({ allowed: true, enforced: true, loading: false }),
}));
vi.mock('../../hooks/usePinnedInsights', () => ({
    usePinnedInsights: () => ({ showToast: false, pinnedInsights: [] as unknown[] }),
}));
vi.mock('../../hooks/useMentorChat', () => ({
    useMentorChat: () => ({
        messages: [] as unknown[],
        initializeChat: vi.fn(),
        resetSession: mentor.resetSession,
        sendMessage: vi.fn(),
    }),
}));
vi.mock('../../components/mentor', () => ({
    MentorHeader: ({ onNewSession }: { onNewSession: () => void }) => (
        <button onClick={onNewSession}>new session</button>
    ),
    MentorMessageList: (): null => null,
    MentorInputArea: (): null => null,
    PinnedInsightsDrawer: (): null => null,
}));

import MentorChat from '../../components/MentorChat';

describe('MentorChat new session', () => {
    it('asks in the app and resets only when confirmed, without window.confirm', async () => {
        const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
        render(<MentorChat onClose={vi.fn()} />);

        fireEvent.click(screen.getByText('new session'));
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Start a new session?');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        });
        expect(mentor.resetSession).not.toHaveBeenCalled();

        fireEvent.click(screen.getByText('new session'));
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start new session' }));
        });
        expect(mentor.resetSession).toHaveBeenCalledTimes(1);
        expect(nativeConfirm).not.toHaveBeenCalled();
        nativeConfirm.mockRestore();
    });
});

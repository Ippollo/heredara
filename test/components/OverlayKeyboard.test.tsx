/**
 * Keyboard and ARIA behaviour of the remaining overlays: the legacy lightbox,
 * the recording dialogs, PromptPicker and the mobile header logo. (RecipientAuthModal is
 * an inline card on the page, not an overlay, so it gets no dialog role or focus trap.)
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../../services/authService', () => ({
    signUpWithEmail: vi.fn(),
    signInWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
}));
vi.mock('../../hooks/usePromptSet', () => ({
    usePromptSet: () => ({
        prompts: [] as unknown[],
        pillars: [] as unknown[],
        isLoading: false,
        refresh: vi.fn(),
        refreshStatus: 'idle',
        canRefresh: false,
        entriesNeeded: 3,
    }),
}));

import LegacyJournalView from '../../components/legacy/LegacyJournalView';
import { RecordingLeaveDialog, RecoveredRecordingDialog } from '../../components/RecordingDialogs';
import PromptPicker from '../../components/PromptPicker';
import { MobileHeader } from '../../components/MobileNavigation';

const escape = (el: Element) => fireEvent.keyDown(el, { key: 'Escape' });

describe('legacy image lightbox', () => {
    it('is a labelled modal dialog and Escape closes it', () => {
        render(
            <LegacyJournalView
                entries={[
                    {
                        id: 'e1',
                        title: 'Memory 1',
                        transcription: 'Words',
                        mood: 'Calm',
                        tags: [],
                        createdAt: 1_700_000_000_000,
                        insights: [],
                        imageUrl: 'https://example.test/pic.png',
                    } as any,
                ]}
                authorName="Grandma Rose"
                accessKey="k"
                uid="u"
                onBack={vi.fn()}
            />
        );
        fireEvent.click(screen.getByText('Memory 1'));
        fireEvent.click(screen.getByAltText('Memory 1'));
        const dialog = screen.getByRole('dialog', { name: 'Picture' });
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        expect(dialog).toContainElement(document.activeElement as HTMLElement);
        escape(dialog);
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('recording dialogs', () => {
    it('Escape on the leave dialog keeps recording', () => {
        const onKeepRecording = vi.fn();
        const onDiscard = vi.fn();
        render(
            <RecordingLeaveDialog
                canSave
                onStopAndSave={vi.fn()}
                onDiscard={onDiscard}
                onKeepRecording={onKeepRecording}
            />
        );
        const dialog = screen.getByRole('alertdialog');
        expect(screen.getByRole('button', { name: 'Keep recording' })).toHaveFocus();
        escape(dialog);
        expect(onKeepRecording).toHaveBeenCalledTimes(1);
        expect(onDiscard).not.toHaveBeenCalled();
    });

    it('Escape on the recovered-recording dialog does not discard or save', () => {
        const onDiscard = vi.fn();
        const onSave = vi.fn();
        render(
            <RecoveredRecordingDialog
                durationMs={60000}
                startedAt={Date.now()}
                busy={false}
                onSave={onSave}
                onDiscard={onDiscard}
            />
        );
        const dialog = screen.getByRole('alertdialog', { name: 'Recovered recording' });
        escape(dialog);
        escape(document.activeElement as Element);
        expect(onDiscard).not.toHaveBeenCalled();
        expect(onSave).not.toHaveBeenCalled();
        expect(
            screen.getByRole('alertdialog', { name: 'Recovered recording' })
        ).toBeInTheDocument();
    });
});

describe('PromptPicker', () => {
    it('Escape closes it', () => {
        const onClose = vi.fn();
        render(<PromptPicker onPick={vi.fn()} onClose={onClose} />);
        escape(screen.getByRole('dialog'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe('mobile header logo', () => {
    it('is a button that goes Home', () => {
        const setView = vi.fn();
        render(
            <MobileHeader
                setView={setView}
                hasSecurity={false}
                onLock={vi.fn()}
                onOpenSettings={vi.fn()}
            />
        );
        const logo = screen.getByRole('button', { name: 'Go to Home' });
        expect(logo.tagName).toBe('BUTTON');
        expect(logo).toHaveAttribute('type', 'button');
        fireEvent.click(logo);
        expect(setView).toHaveBeenCalledWith('home');
    });
});

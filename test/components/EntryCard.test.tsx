import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// Mock Firebase before importing components
vi.mock('../../services/firebaseConfig', () => ({
    auth: { currentUser: null },
    db: {},
    storage: {},
    getConfigBoolean: vi.fn(() => false),
}));

const access = vi.hoisted(() => ({ allowed: null as boolean | null }));
vi.mock('../../hooks/useAiAccess', () => ({
    useAiAccess: () => ({ allowed: access.allowed, enforced: true, loading: false }),
}));

import EntryCard from '../../components/EntryCard';
import { AI_WAITLIST_BASE_MESSAGE } from '../../services/usageLimitMessage';
import { StatusProvider } from '../../components/StatusIndicator';
import { getCachedImageUrl, updateCachedImage, removeCachedImage } from '../../hooks/useImageCache';
import { JournalEntry } from '../../types';
import { deleteEntry, deleteEntryImage, saveEntry, getEntryAudio } from '../../services/dbService';
import {
    analyzeEntry,
    analyzeTranscript,
    generateMemoryScape,
    transcribeEntry,
} from '../../services/geminiService';
import { getConfigBoolean } from '../../services/firebaseConfig';

// Mock dependencies
vi.mock('../../hooks/useImageCache', () => ({
    getCachedImageUrl: vi.fn(() => null),
    updateCachedImage: vi.fn(() => ''),
    removeCachedImage: vi.fn(),
}));

vi.mock('../../services/dbService', () => ({
    getEntryAudio: vi.fn(),
    getEntryImage: vi.fn(),
    saveEntry: vi.fn(),
    deleteEntry: vi.fn(),
    deleteEntryImage: vi.fn(),
}));

vi.mock('../../services/geminiService', () => ({
    analyzeEntry: vi.fn(),
    transcribeEntry: vi.fn(),
    analyzeTranscript: vi.fn(),
    generateMemoryScape: vi.fn(),
}));

describe('EntryCard', () => {
    const mockEntry: JournalEntry = {
        id: 'test-entry-123',
        createdAt: Date.now(),
        duration: 120,
        transcription: 'This is a test journal entry about my day.',
        title: 'A Great Day',
        summary: 'Had a wonderful day exploring the city.',
        mood: 'joyful',
        tags: ['adventure', 'happiness'] as string[],
        insights: [
            {
                type: 'observation',
                title: 'Personal Growth',
                content: 'You are becoming more adventurous.',
            },
        ],
        isProcessing: false,
        inputType: 'audio',
    };

    const mockOnEntryDeleted = vi.fn();
    const mockOnEntryUpdated = vi.fn();

    beforeAll(() => {
        // jsdom doesn't implement scrollIntoView, which EntryCard calls after expanding
        Element.prototype.scrollIntoView = vi.fn();
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    // The transcription lives behind a "Transcription" toggle in the expanded card.
    const openTranscription = () => fireEvent.click(screen.getByText('Transcription'));

    describe('Basic Rendering', () => {
        it('renders entry with all basic fields', () => {
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            expect(screen.getByText('A Great Day')).toBeInTheDocument();
            expect(screen.getByText('Had a wonderful day exploring the city.')).toBeInTheDocument();
            openTranscription();
            expect(
                screen.getByText('This is a test journal entry about my day.')
            ).toBeInTheDocument();
        });

        it('displays mood indicator', () => {
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={false}
                />
            );

            expect(screen.getByText('joyful')).toBeInTheDocument();
        });

        it('displays insights', () => {
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            expect(screen.getByText('Personal Growth')).toBeInTheDocument();
            expect(screen.getByText('You are becoming more adventurous.')).toBeInTheDocument();
        });

        it('handles missing optional fields gracefully', () => {
            const minimalEntry: JournalEntry = {
                id: 'minimal-123',
                createdAt: Date.now(),
                duration: 0,
                transcription: 'Minimal entry',
                title: 'Minimal',
                mood: 'neutral',
                tags: [] as string[],
                insights: [],
                isProcessing: false,
                inputType: 'text',
            };

            render(
                <EntryCard
                    entry={minimalEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            expect(screen.getByText('Minimal')).toBeInTheDocument();
            openTranscription();
            expect(screen.getByText('Minimal entry')).toBeInTheDocument();
        });
    });

    describe('One transcript', () => {
        it('shows the original transcript of an entry that has a stored refined version', () => {
            // Old entries may still hold a refined version in Firestore; it is ignored.
            const oldEntry = {
                ...mockEntry,
                refinedTranscription: 'A polished version nobody should see.',
            } as JournalEntry;
            render(
                <EntryCard
                    entry={oldEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            openTranscription();
            expect(
                screen.getByText('This is a test journal entry about my day.')
            ).toBeInTheDocument();
            expect(
                screen.queryByText('A polished version nobody should see.')
            ).not.toBeInTheDocument();
            expect(screen.queryByText('Raw')).not.toBeInTheDocument();
            expect(screen.queryByText('Refined')).not.toBeInTheDocument();
            expect(screen.queryByText(/Refine/)).not.toBeInTheDocument();
        });
    });

    describe('Expand/Collapse', () => {
        it('starts collapsed when defaultExpanded is false', () => {
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={false}
                />
            );

            // Summary should be visible, but not full transcription
            expect(screen.getByText('Had a wonderful day exploring the city.')).toBeInTheDocument();
            // Transcription should not be visible when collapsed
            expect(
                screen.queryByText('This is a test journal entry about my day.')
            ).not.toBeInTheDocument();
        });

        it('starts expanded when defaultExpanded is true', () => {
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            // Summary is visible; the transcription is collapsed behind its own toggle
            expect(screen.getByText('Had a wonderful day exploring the city.')).toBeInTheDocument();
            expect(screen.getByTitle('Collapse')).toBeInTheDocument();
            expect(
                screen.queryByText('This is a test journal entry about my day.')
            ).not.toBeInTheDocument();
            openTranscription();
            expect(
                screen.getByText('This is a test journal entry about my day.')
            ).toBeInTheDocument();
        });

        it('toggles expansion when clicked', async () => {
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={false}
                />
            );

            // The collapsed card expands when its title is clicked
            fireEvent.click(screen.getByText('A Great Day'));

            await waitFor(() => {
                expect(screen.getByTitle('Collapse')).toBeInTheDocument();
            });

            // ...and collapses again via the Collapse button
            fireEvent.click(screen.getByTitle('Collapse'));
            await waitFor(() => {
                expect(screen.queryByTitle('Collapse')).not.toBeInTheDocument();
            });
        });
    });

    describe('Delete Functionality', () => {
        const renderExpanded = () =>
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

        it('asks for confirmation before deleting', () => {
            renderExpanded();

            fireEvent.click(screen.getByTitle('More Options'));
            fireEvent.click(screen.getByText('Delete Entry'));

            expect(screen.getByText(/confirm delete/i)).toBeInTheDocument();
            expect(deleteEntry).not.toHaveBeenCalled();
            expect(mockOnEntryDeleted).not.toHaveBeenCalled();
        });

        it('shows progress while deleting, and the entry again if it fails', async () => {
            let fail = (_e: Error) => {};
            vi.mocked(deleteEntry).mockReturnValue(
                new Promise<void>((_, reject) => {
                    fail = reject;
                })
            );
            renderExpanded();

            fireEvent.click(screen.getByTitle('More Options'));
            fireEvent.click(screen.getByText('Delete Entry'));
            fireEvent.click(screen.getByText(/confirm delete/i));
            expect(await screen.findByText('Deleting...')).toBeInTheDocument();

            fail(new Error('refused'));
            await waitFor(() => expect(screen.queryByText('Deleting...')).not.toBeInTheDocument());
            expect(mockOnEntryDeleted).not.toHaveBeenCalled();
        });

        it('calls onEntryDeleted when deletion confirmed', async () => {
            vi.mocked(deleteEntry).mockResolvedValue(undefined as any);
            renderExpanded();

            fireEvent.click(screen.getByTitle('More Options'));
            fireEvent.click(screen.getByText('Delete Entry'));
            fireEvent.click(screen.getByText(/confirm delete/i));

            await waitFor(() => {
                expect(deleteEntry).toHaveBeenCalledWith('test-entry-123');
                expect(mockOnEntryDeleted).toHaveBeenCalledWith('test-entry-123');
            });
        });
    });

    describe('Audio Playback', () => {
        it('shows audio controls for audio entries', () => {
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            // Should have play button for audio entries
            const playButton = screen
                .getAllByRole('button')
                .find((btn) => btn.getAttribute('title')?.includes('Play'));

            expect(playButton).toBeDefined();
        });

        it('does not show audio controls for text entries', () => {
            const textEntry: JournalEntry = {
                ...mockEntry,
                inputType: 'text',
            };

            render(
                <EntryCard
                    entry={textEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            // Should not have audio controls for text entries
            const playButton = screen
                .queryAllByRole('button')
                .find((btn) => btn.getAttribute('title')?.includes('Play'));

            expect(playButton).toBeUndefined();
        });
    });

    describe('Date Display', () => {
        it('formats and displays entry date correctly', () => {
            const testDate = new Date('2024-01-15T14:30:00').getTime();
            const entryWithDate: JournalEntry = {
                ...mockEntry,
                createdAt: testDate,
            };

            render(
                <EntryCard
                    entry={entryWithDate}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            // Should display some formatted date
            // The exact format depends on locale, so we just check for month/day/year components
            const dateText = screen.getByText(/Jan|15|2024/i);
            expect(dateText).toBeInTheDocument();
        });
    });
    describe('Create image', () => {
        const renderExpanded = () =>
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

        afterEach(() => {
            vi.mocked(getConfigBoolean).mockImplementation(() => false);
        });

        it('shows a style picker and one Create image button when the feature is on', () => {
            vi.mocked(getConfigBoolean).mockImplementation(() => true);
            renderExpanded();

            expect(screen.getByLabelText('Style')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Create image' })).toBeInTheDocument();
            // The removed controls are gone
            expect(screen.queryByText(/fine-tune/i)).not.toBeInTheDocument();
            expect(screen.queryByTitle('Edit with AI')).not.toBeInTheDocument();
            expect(screen.queryByTitle('Take Photo')).not.toBeInTheDocument();
            expect(screen.queryByTitle('Image modification prompt')).not.toBeInTheDocument();
        });

        it('hides the style picker and the button when the feature is off', () => {
            renderExpanded();

            expect(screen.queryByLabelText('Style')).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'Create image' })).not.toBeInTheDocument();
        });

        it('creates the image in the chosen style', async () => {
            vi.mocked(getConfigBoolean).mockImplementation(() => true);
            vi.mocked(generateMemoryScape).mockResolvedValue(
                new Blob(['art'], { type: 'image/png' })
            );
            renderExpanded();

            fireEvent.change(screen.getByLabelText('Style'), { target: { value: 'watercolor' } });
            fireEvent.click(screen.getByRole('button', { name: 'Create image' }));

            await waitFor(() => {
                expect(generateMemoryScape).toHaveBeenCalledWith(mockEntry, 'watercolor');
            });
            await waitFor(() => {
                expect(mockOnEntryUpdated).toHaveBeenCalledWith(
                    expect.objectContaining({ generatedImageBlob: expect.any(Blob) })
                );
            });
            // The list's update saves; the card does not write as well.
            expect(saveEntry).not.toHaveBeenCalled();
        });

        it.each([
            ['a dropped connection', 'internal', /connection dropped before your image arrived/],
            ['a server error', 'Model failed', "Couldn't create the image. Please try again."],
        ])('explains %s', async (_name, message, shown) => {
            vi.mocked(getConfigBoolean).mockImplementation(() => true);
            vi.mocked(generateMemoryScape).mockRejectedValue(
                Object.assign(new Error(message), { code: 'functions/internal' })
            );
            render(
                <StatusProvider>
                    <EntryCard
                        entry={mockEntry}
                        onEntryDeleted={mockOnEntryDeleted}
                        onEntryUpdated={mockOnEntryUpdated}
                        defaultExpanded={true}
                    />
                </StatusProvider>
            );

            fireEvent.click(screen.getByRole('button', { name: 'Create image' }));

            expect(screen.getByText(/Keep Heredara open until/)).toBeInTheDocument();
            expect(await screen.findByText(shown)).toBeInTheDocument();
            expect(screen.queryByText(/Keep Heredara open until/)).not.toBeInTheDocument();
        });

        it('uploads a photo through a plain image input that does not force the camera', () => {
            const { container } = renderExpanded();

            const input = container.querySelector('input[type="file"]') as HTMLInputElement;
            expect(input).not.toBeNull();
            expect(input.getAttribute('accept')).toBe('image/*');
            expect(input.hasAttribute('capture')).toBe(false);
        });
    });

    describe('Failed entries and re-analysis', () => {
        const failedEntry: JournalEntry = {
            ...mockEntry,
            title: '',
            mood: '',
            summary: undefined,
            transcription: '',
            processingStatus: 'failed',
            processingError: 'The analysis did not finish. Tap Try again.',
        };

        it('shows a visible Try again button on a collapsed failed entry', () => {
            render(
                <EntryCard
                    entry={failedEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={false}
                />
            );

            expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
            expect(screen.getByText(/analysis did not finish/i)).toBeInTheDocument();
        });

        describe('waiting for AI access', () => {
            const waiting: JournalEntry = {
                ...failedEntry,
                transcription: 'What I typed.',
                processingError: `${AI_WAITLIST_BASE_MESSAGE} Your entry is saved.`,
            };
            const show = (entry: JournalEntry, allowed: boolean | null) => {
                access.allowed = allowed;
                render(
                    <EntryCard
                        entry={entry}
                        onEntryDeleted={mockOnEntryDeleted}
                        onEntryUpdated={mockOnEntryUpdated}
                        defaultExpanded
                    />
                );
            };
            afterEach(() => {
                access.allowed = null;
            });

            it('is a calm note with the text open and no Try again', () => {
                show(waiting, false);
                expect(screen.getByText(/^Your entry is saved/)).toBeInTheDocument();
                expect(screen.queryByRole('alert')).toBeNull();
                expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
                expect(screen.getByText('What I typed.')).toBeInTheDocument();
            });

            it('offers Try again once access is on', () => {
                show(waiting, true);
                expect(screen.getByText(/AI features are on for you now/)).toBeInTheDocument();
                expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
            });

            it('keeps the warning and Try again for a real failure', () => {
                show(failedEntry, false);
                expect(screen.getByRole('alert')).toHaveTextContent(/did not finish/);
                expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
            });
        });

        it('does not show Try again on a normal entry', () => {
            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={false}
                />
            );

            expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
        });

        it('leaves the entry untouched when re-analysis fails', async () => {
            vi.mocked(transcribeEntry).mockRejectedValue(new Error('down'));
            vi.spyOn(console, 'error').mockImplementation(() => {});

            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            fireEvent.click(screen.getByTitle('More Options'));
            fireEvent.click(screen.getByText('Re-analyze'));

            await waitFor(() => expect(transcribeEntry).toHaveBeenCalledWith(mockEntry.id));
            await waitFor(() =>
                expect(screen.queryByText('Re-analyzing...')).not.toBeInTheDocument()
            );

            // Nothing stored or shown was changed
            expect(saveEntry).not.toHaveBeenCalled();
            expect(mockOnEntryUpdated).not.toHaveBeenCalled();
            expect(screen.getByText('A Great Day')).toBeInTheDocument();
        });

        it('replaces the entry when re-analysis succeeds (recordings are transcribed on the server)', async () => {
            vi.mocked(transcribeEntry).mockResolvedValue('New transcript');
            vi.mocked(analyzeTranscript).mockResolvedValue({
                summary: 'New summary',
                title: 'New Title',
                mood: 'Calm',
                tags: [],
                insights: [],
            });

            render(
                <EntryCard
                    entry={mockEntry}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={true}
                />
            );

            fireEvent.click(screen.getByTitle('More Options'));
            fireEvent.click(screen.getByText('Re-analyze'));

            await waitFor(() => expect(mockOnEntryUpdated).toHaveBeenCalled());
            expect(mockOnEntryUpdated.mock.calls[0][0]).toMatchObject({
                title: 'New Title',
                transcription: 'New transcript',
                processingStatus: null,
            });
            // No audio is downloaded to the device or sent in a request.
            expect(getEntryAudio).not.toHaveBeenCalled();
            expect(analyzeEntry).not.toHaveBeenCalled();
            // The list's update does the saving; the card must not save a second time.
            expect(saveEntry).not.toHaveBeenCalled();
            expect(mockOnEntryUpdated).toHaveBeenCalledTimes(1);
        });
    });

    describe('Retrying a failed entry', () => {
        const failedText: JournalEntry = {
            ...mockEntry,
            inputType: 'text',
            title: '',
            mood: '',
            summary: undefined,
            transcription: 'Some text I wrote.',
            processingStatus: 'failed',
            processingError: 'The analysis did not finish. Tap Try again.',
        };

        it('writes the retried entry once and hands it to the list as already saved', async () => {
            vi.mocked(saveEntry).mockResolvedValue(undefined);
            vi.mocked(analyzeEntry).mockResolvedValue({
                transcription: 'Some text I wrote.',
                summary: 'A summary',
                title: 'Retried Title',
                mood: 'Calm',
                tags: [],
                insights: [],
            });
            render(
                <EntryCard
                    entry={failedText}
                    onEntryDeleted={mockOnEntryDeleted}
                    onEntryUpdated={mockOnEntryUpdated}
                    defaultExpanded={false}
                />
            );

            fireEvent.click(screen.getByRole('button', { name: /try again/i }));

            await waitFor(() => expect(mockOnEntryUpdated).toHaveBeenCalledTimes(1));
            expect(mockOnEntryUpdated).toHaveBeenCalledWith(
                expect.objectContaining({ title: 'Retried Title', processingStatus: null }),
                { alreadySaved: true }
            );
            expect(saveEntry).toHaveBeenCalledTimes(1);
        });
    });

    describe('Save failures', () => {
        const renderWithStatus = () =>
            render(
                <StatusProvider>
                    <EntryCard
                        entry={mockEntry}
                        onEntryDeleted={mockOnEntryDeleted}
                        onEntryUpdated={mockOnEntryUpdated}
                        defaultExpanded={true}
                    />
                </StatusProvider>
            );
        const editTitle = (text: string) => {
            fireEvent.click(screen.getByText('A Great Day'));
            const input = screen.getByDisplayValue('A Great Day');
            fireEvent.change(input, { target: { value: text } });
            fireEvent.keyDown(input, { key: 'Enter' });
        };

        beforeEach(() => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
        });

        it('saves an edit once, through the list', async () => {
            renderWithStatus();
            editTitle('Renamed');
            await waitFor(() =>
                expect(mockOnEntryUpdated).toHaveBeenCalledWith(
                    expect.objectContaining({ title: 'Renamed' })
                )
            );
            expect(mockOnEntryUpdated).toHaveBeenCalledTimes(1);
            expect(saveEntry).not.toHaveBeenCalled();
            expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        });

        it('shows an error and keeps the old value when an edit cannot be saved', async () => {
            mockOnEntryUpdated.mockRejectedValueOnce(new Error('offline'));
            renderWithStatus();
            editTitle('Renamed');

            expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't save your change/);
            expect(mockOnEntryUpdated).toHaveBeenCalledTimes(1);
            expect(saveEntry).not.toHaveBeenCalled();
            expect(screen.getByText('A Great Day')).toBeInTheDocument();
            expect(screen.queryByText('Renamed')).not.toBeInTheDocument();
        });

        it('does not show an uploaded photo that was not saved', async () => {
            mockOnEntryUpdated.mockRejectedValue(new Error('offline'));
            const { container } = renderWithStatus();
            const input = container.querySelector('input[type="file"]') as HTMLInputElement;
            const file = new File(['img'], 'photo.png', { type: 'image/png' });
            fireEvent.change(input, { target: { files: [file] } });

            expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't save the photo/);
            expect(updateCachedImage).not.toHaveBeenCalledWith('test-entry-123', 'snapshot', file);
        });

        it('puts the old image back when a new one cannot be saved', async () => {
            vi.mocked(getConfigBoolean).mockImplementation(() => true);
            vi.mocked(generateMemoryScape).mockResolvedValue(
                new Blob(['art'], { type: 'image/png' })
            );
            mockOnEntryUpdated.mockRejectedValue(new Error('offline'));
            renderWithStatus();

            fireEvent.click(screen.getByRole('button', { name: 'Create image' }));

            expect(await screen.findByRole('alert')).toHaveTextContent(
                /Couldn't save the new image/
            );
            // The unsaved image is dropped from the cache and the stored one is reloaded.
            expect(removeCachedImage).toHaveBeenCalledWith('test-entry-123', 'art');
            vi.mocked(getConfigBoolean).mockImplementation(() => false);
        });

        it('has the Gallery reload the image when removing it fails', async () => {
            vi.mocked(getCachedImageUrl).mockImplementation((_id, type) =>
                type === 'art' ? 'blob:art' : null
            );
            vi.mocked(deleteEntryImage).mockRejectedValueOnce(new Error('offline'));
            renderWithStatus();

            fireEvent.click(await screen.findByRole('button', { name: 'Remove picture' }));
            fireEvent.click(screen.getByRole('button', { name: 'Confirm remove picture' }));

            expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't remove the image/);
            // The unchanged entry goes back to the list as already saved, which drops the
            // Gallery's (now revoked) URL for it; nothing is written.
            expect(mockOnEntryUpdated).toHaveBeenCalledWith(mockEntry, { alreadySaved: true });
            expect(saveEntry).not.toHaveBeenCalled();
            vi.mocked(getCachedImageUrl).mockImplementation(() => null);
        });
    });
});

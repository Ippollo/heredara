import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { JournalEntry } from '../../types';

vi.mock('../../components/EntryCard', () => ({ default: (): null => null }));

import EntryList from '../../components/EntryList';

const processing: JournalEntry = {
    id: 'p1',
    createdAt: 1,
    transcription: 'Transcribing...',
    title: 'Analyzing...',
    mood: '...',
    tags: [],
    insights: [],
    isProcessing: true,
    processingStage: 'analyzing',
    inputType: 'audio',
};

const renderList = (entry: JournalEntry) =>
    render(<EntryList entries={[entry]} onEntryDeleted={vi.fn()} onEntryUpdated={vi.fn()} />);

describe('EntryList processing card', () => {
    it('shows no transcript while the recording is still being transcribed', () => {
        renderList(processing);
        expect(screen.queryByTestId('processing-transcript')).not.toBeInTheDocument();
        expect(screen.getByText('Listening to your story...')).toBeInTheDocument();
    });

    it('shows the transcript as soon as it is in, while the analysis runs', () => {
        renderList({
            ...processing,
            transcription: 'I walked along the river.',
            processingStage: 'reflecting',
        });
        expect(screen.getByTestId('processing-transcript')).toHaveTextContent(
            'I walked along the river.'
        );
        expect(screen.getByText('Reflecting on your words...')).toBeInTheDocument();
    });
});

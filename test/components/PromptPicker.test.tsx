import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { BiographerResponse, JournalEntry, Prompt } from '../../types';

const mocks = vi.hoisted(() => ({
    getCoreProfile: vi.fn(),
    getBiographerAnalysis: vi.fn(),
    setBiographerCache: vi.fn(),
}));

vi.mock('../../services/dbService', () => ({ getCoreProfile: mocks.getCoreProfile }));
vi.mock('../../services/geminiService', () => ({
    getBiographerAnalysis: mocks.getBiographerAnalysis,
}));

let journalState: { entries: JournalEntry[]; biographerCache: BiographerResponse | null };
vi.mock('../../contexts/JournalContext', () => ({
    useJournal: () => ({ ...journalState, setBiographerCache: mocks.setBiographerCache }),
}));

import PromptPicker from '../../components/PromptPicker';
import { LEGACY_TRAINING_PROMPTS, STATIC_PROMPTS } from '../../services/promptCatalog';
import { SLOW_NOTICE_DELAY_MS } from '../../hooks/useSlowNotice';

const entry = (i: number): JournalEntry => ({
    id: `e${i}`,
    createdAt: i,
    transcription: 't',
    title: `T${i}`,
    mood: 'Calm',
    tags: [],
    insights: [],
    isProcessing: false,
});
const entries = (n: number) => Array.from({ length: n }, (_, i) => entry(i + 1));

const prompt = (id: string, pillarId: string, text = `Prompt ${id}`): Prompt => ({
    id,
    text,
    category: 'biography',
    pillarId,
});

const aiResponse: BiographerResponse = {
    prompts: [prompt('ai-1', 'origins', 'Where did you grow up?'), prompt('ai-2', 'vocation')],
    pillars: [{ id: 'origins', label: 'Origins', status: 'strong', description: '' }],
};

const renderPicker = (props: Partial<React.ComponentProps<typeof PromptPicker>> = {}) => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<PromptPicker onPick={onPick} onClose={onClose} {...props} />);
    return { onPick, onClose };
};

const listItems = () =>
    within(screen.getByRole('list', { name: 'Prompts' })).getAllByRole('button');

describe('PromptPicker', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        journalState = { entries: entries(2), biographerCache: null };
        mocks.getCoreProfile.mockResolvedValue(null);
    });

    it('is a labelled dialog that takes focus, and Escape and the backdrop close it', async () => {
        const { onClose } = renderPicker();
        const dialog = screen.getByRole('dialog', { name: 'Prompts' });
        expect(dialog).toHaveFocus();
        await screen.findByText(`“${STATIC_PROMPTS[0].text}”`);

        fireEvent.keyDown(dialog, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('prompt-picker-backdrop'));
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('opens on the cached AI prompts without reading the profile or calling the AI', () => {
        journalState.biographerCache = aiResponse;
        renderPicker();
        expect(screen.getByText('“Where did you grow up?”')).toBeInTheDocument();
        expect(mocks.getCoreProfile).not.toHaveBeenCalled();
        expect(mocks.getBiographerAnalysis).not.toHaveBeenCalled();
    });

    it('without a cache uses the saved profile prompts, still without calling the AI', async () => {
        mocks.getCoreProfile.mockResolvedValue({
            suggestedPrompts: [prompt('saved-1', 'identity', 'What do you stand for?')],
            pillars: [{ id: 'identity', label: 'Identity', status: 'partial', description: '' }],
        });
        renderPicker();
        expect(await screen.findByText('“What do you stand for?”')).toBeInTheDocument();
        expect(mocks.getCoreProfile).toHaveBeenCalledTimes(1);
        expect(mocks.getBiographerAnalysis).not.toHaveBeenCalled();
    });

    it('shows the Legacy training prompts under their own filter, and picking one passes it on', async () => {
        const { onPick } = renderPicker();
        await waitFor(() => expect(listItems()).toHaveLength(STATIC_PROMPTS.length));
        // Not mixed into the full list.
        expect(screen.queryByText(`“${LEGACY_TRAINING_PROMPTS[0].text}”`)).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Legacy' }));
        expect(listItems()).toHaveLength(LEGACY_TRAINING_PROMPTS.length);

        fireEvent.click(screen.getByText(`“${LEGACY_TRAINING_PROMPTS[0].text}”`));
        expect(onPick).toHaveBeenCalledWith(LEGACY_TRAINING_PROMPTS[0]);
        expect(onPick.mock.calls[0][0].category).toBe('legacy');
        expect(mocks.getBiographerAnalysis).not.toHaveBeenCalled();
    });

    it('falls back to the built-in prompts when nothing is saved', async () => {
        renderPicker();
        await waitFor(() => expect(listItems()).toHaveLength(STATIC_PROMPTS.length));
    });

    it('picking a prompt hands it to the parent', async () => {
        const { onPick } = renderPicker();
        fireEvent.click(await screen.findByText(`“${STATIC_PROMPTS[1].text}”`));
        expect(onPick).toHaveBeenCalledWith(STATIC_PROMPTS[1]);
    });

    it('tapping a pillar filters the list, and tapping it again clears the filter', async () => {
        renderPicker();
        await waitFor(() => expect(listItems()).toHaveLength(5));

        const vocation = screen.getByRole('button', { name: /^Vocation/ });
        fireEvent.click(vocation);
        expect(vocation).toHaveAttribute('aria-pressed', 'true');
        expect(listItems()).toHaveLength(1);
        expect(screen.getByText(`“${STATIC_PROMPTS[3].text}”`)).toBeInTheDocument();

        fireEvent.click(vocation);
        expect(vocation).toHaveAttribute('aria-pressed', 'false');
        expect(listItems()).toHaveLength(5);
    });

    it('shows pillar progress from the cached response', () => {
        journalState.biographerCache = aiResponse;
        renderPicker();
        expect(screen.getByRole('button', { name: /Origins.*Well covered/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Wisdom.*Not started/ })).toBeInTheDocument();
    });

    it('under 5 entries the refresh is disabled and says why', async () => {
        renderPicker();
        const refresh = screen.getByRole('button', { name: /New prompts/ });
        expect(refresh).toBeDisabled();
        expect(screen.getByText(/unlock after 5 entries: 3 more to go/)).toBeInTheDocument();
        fireEvent.click(refresh);
        expect(mocks.getBiographerAnalysis).not.toHaveBeenCalled();
    });

    it('refresh asks the AI once, shows the new prompts and caches them', async () => {
        journalState.entries = entries(5);
        mocks.getBiographerAnalysis.mockResolvedValue(aiResponse);
        renderPicker();
        await waitFor(() => expect(listItems()).toHaveLength(5));
        expect(mocks.getBiographerAnalysis).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: /New prompts/ }));
        expect(await screen.findByText('“Where did you grow up?”')).toBeInTheDocument();
        expect(mocks.getBiographerAnalysis).toHaveBeenCalledTimes(1);
        expect(mocks.getBiographerAnalysis).toHaveBeenCalledWith(journalState.entries);
        expect(mocks.setBiographerCache).toHaveBeenCalledWith(aiResponse);
    });

    it('a failed refresh keeps the old list and says so', async () => {
        journalState.entries = entries(6);
        // getBiographerAnalysis throws when the AI call fails.
        mocks.getBiographerAnalysis.mockRejectedValue(new Error('Cloud Function returned error'));
        renderPicker();
        await waitFor(() => expect(listItems()).toHaveLength(5));

        fireEvent.click(screen.getByRole('button', { name: /New prompts/ }));
        expect(await screen.findByText(/Couldn't load new prompts/)).toBeInTheDocument();
        expect(listItems()).toHaveLength(5);
        expect(mocks.setBiographerCache).not.toHaveBeenCalled();
    });

    describe('a slow refresh', () => {
        const NOTE = 'Still working. This one is taking a while.';
        const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
        afterEach(() => {
            vi.useRealTimers();
        });

        it.each(['finishes', 'fails'])(
            'says so after 30 seconds, until the refresh %s',
            async (outcome) => {
                journalState.entries = entries(5);
                let settle!: () => void;
                mocks.getBiographerAnalysis.mockReturnValue(
                    new Promise((resolve, reject) => {
                        settle = () =>
                            outcome === 'finishes'
                                ? resolve(aiResponse)
                                : reject(new Error('nope'));
                    })
                );
                renderPicker();
                await waitFor(() => expect(listItems()).toHaveLength(5));

                vi.useFakeTimers();
                await act(async () => {
                    fireEvent.click(screen.getByRole('button', { name: /New prompts/ }));
                });
                const status = screen.getByRole('status');
                await advance(SLOW_NOTICE_DELAY_MS - 1);
                expect(status).toHaveTextContent('Finding new prompts for you…');
                await advance(1);
                expect(status).toHaveTextContent(NOTE);

                // The dynamic import of the service resolves outside the fake clock.
                vi.useRealTimers();
                await waitFor(() => expect(mocks.getBiographerAnalysis).toHaveBeenCalled());
                await act(async () => settle());
                expect(screen.queryByText(NOTE)).toBeNull();
            }
        );
    });
});

/**
 * Caps on the entry arrays the client sends (semanticSearch, biographerAnalysis,
 * extractLifeThemes, refreshCoreProfile), and semantic search running on Flash.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const generateContent = vi.hoisted(() => vi.fn());
const generateCoreProfile = vi.hoisted(() => vi.fn());
const modelKeys = vi.hoisted(() => [] as string[]);
const genAiGenerate = vi.hoisted(() => vi.fn());
const getInitializedGenAIClient = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: () => ({
        collection: () => ({ doc: () => ({ set: vi.fn(async () => undefined) }) }),
    }),
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/aiService', () => ({
    generateContent,
    generateCoreProfile,
    getInitializedGenAIClient,
}));
vi.mock('../../functions/accountDeletion', () => ({ userAccountExists: async () => true }));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (key: string) => {
        modelKeys.push(key);
        return key;
    },
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: {
        ai_model_single_entry: 'flash',
        ai_model_multi_entry: 'pro',
    },
}));

const { boundEntries, MAX_CLIENT_ENTRIES, MAX_ENTRY_TEXT_CHARS, MAX_ENTRY_SHORT_CHARS } =
    await import('../../functions/handlers/inputLimits');
const search = await import('../../functions/handlers/searchHandlers');
const analysis = await import('../../functions/handlers/analysisHandlers');

const makeEntries = (n: number, extra: Record<string, unknown> = {}) =>
    Array.from({ length: n }, (_, i) => ({
        id: `e${i}`,
        createdAt: 1000 + i,
        title: `Title ${i}`,
        summary: `Summary ${i}`,
        mood: 'Calm',
        tags: ['a'],
        transcription: `Text ${i}`,
        ...extra,
    }));

beforeEach(() => {
    vi.clearAllMocks();
    modelKeys.length = 0;
    generateContent.mockResolvedValue(
        JSON.stringify({ themes: [], connections: [], values: [], sentimentTrend: '' })
    );
    generateCoreProfile.mockResolvedValue({ lifeThemes: [] });
    genAiGenerate.mockResolvedValue({ text: JSON.stringify({ matchingIds: ['e1'] }) });
    getInitializedGenAIClient.mockReset().mockReturnValue({
        models: { generateContent: genAiGenerate },
    });
});

describe('boundEntries', () => {
    it('keeps at most 500 entries, the first ones', () => {
        const out = boundEntries(makeEntries(800));
        expect(out).toHaveLength(MAX_CLIENT_ENTRIES);
        expect(MAX_CLIENT_ENTRIES).toBe(500);
        expect(out[0].id).toBe('e0');
        expect(out[499].id).toBe('e499');
    });

    it('shortens long text fields and leaves short ones and other fields alone', () => {
        const [e] = boundEntries(
            makeEntries(1, {
                transcription: 't'.repeat(100000),
                summary: 's'.repeat(5000),
                title: 'h'.repeat(5000),
                tags: Array.from({ length: 100 }, () => 'tag'),
                durationSeconds: 42,
            })
        ) as any[];
        expect(e.transcription).toHaveLength(MAX_ENTRY_TEXT_CHARS);
        expect(e.summary).toHaveLength(MAX_ENTRY_SHORT_CHARS);
        expect(e.title).toHaveLength(MAX_ENTRY_SHORT_CHARS);
        expect(e.tags).toHaveLength(20);
        expect(e.mood).toBe('Calm');
        expect(e.durationSeconds).toBe(42);
        expect(e.id).toBe('e0');
    });

    it('does not mutate its input and tolerates odd values', () => {
        const input = makeEntries(2, { transcription: 't'.repeat(10000) });
        boundEntries(input);
        expect(input[0].transcription).toHaveLength(10000);
        expect(() => boundEntries([null, 5, { transcription: 7 }] as any[])).not.toThrow();
    });
});

describe('semanticSearch', () => {
    it('runs on the Flash model key, not the Pro one', async () => {
        await search.handleSemanticSearch({ query: 'dad', entries: makeEntries(3) });
        expect(modelKeys).toContain('ai_model_single_entry');
        expect(modelKeys).not.toContain('ai_model_multi_entry');
        expect(genAiGenerate.mock.calls[0][0].model).toBe('ai_model_single_entry');
    });

    it('sends at most 500 entries to the model', async () => {
        await search.handleSemanticSearch({ query: 'dad', entries: makeEntries(900) });
        const prompt: string = genAiGenerate.mock.calls[0][0].contents;
        expect(prompt.match(/ID:e\d+/g)).toHaveLength(500);
        expect(prompt).not.toContain('ID:e500 ');
    });

    it('returns nothing for an empty list or a missing query without calling the model', async () => {
        expect((await search.handleSemanticSearch({ query: 'x', entries: [] })).data).toEqual({
            matchingIds: [],
        });
        expect(
            (await search.handleSemanticSearch({ query: '', entries: makeEntries(2) })).data
        ).toEqual({
            matchingIds: [],
        });
        expect(genAiGenerate).not.toHaveBeenCalled();
    });

    it('throws AI not initialized when there is no client', async () => {
        getInitializedGenAIClient.mockImplementation(() => {
            throw new Error('AI not initialized');
        });
        await expect(
            search.handleSemanticSearch({ query: 'dad', entries: makeEntries(3) })
        ).rejects.toThrow('AI not initialized');
    });
});

describe('biographerAnalysis', () => {
    it('keeps the 500 newest entries and shortens text', async () => {
        generateContent.mockResolvedValue(JSON.stringify({ prompts: [], pillars: [] }));
        await analysis
            .handleBiographerAnalysis({
                entries: makeEntries(700, { transcription: 'z'.repeat(20000) }),
            } as any)
            .catch((): void => undefined);
        const prompt = JSON.stringify(generateContent.mock.calls[0][0]);
        expect(prompt.match(/Title: Title \d+/g)).toHaveLength(500);
        expect(prompt).toContain('Title: Title 699');
        expect(prompt).not.toContain('Title: Title 100,');
        expect(prompt).not.toContain('z'.repeat(1000));
    });
});

describe('extractLifeThemes', () => {
    it('caps the entries it sends and counts the capped number', async () => {
        await analysis.handleExtractLifeThemes({ entries: makeEntries(900) } as any);
        const prompt = JSON.stringify(generateContent.mock.calls[0][0]);
        expect(prompt).toContain('INPUT DATA (500 entries)');
        expect(prompt.match(/\[Entry \d+\]/g)).toHaveLength(500);
    });

    it('still needs at least 3 entries', async () => {
        const res = await analysis.handleExtractLifeThemes({ entries: makeEntries(2) } as any);
        expect(res.data.themes).toEqual([]);
        expect(generateContent).not.toHaveBeenCalled();
    });
});

describe('refreshCoreProfile', () => {
    const request = { auth: { uid: 'u1' } } as any;

    it('hands at most 500 bounded entries to the profile builder', async () => {
        await analysis.handleRefreshCoreProfile(
            { entries: makeEntries(900, { transcription: 'q'.repeat(50000) }) } as any,
            request
        );
        const sent = generateCoreProfile.mock.calls[0][0].entries;
        expect(sent).toHaveLength(500);
        expect(sent[0].transcription).toHaveLength(MAX_ENTRY_TEXT_CHARS);
    });

    it('returns null for fewer than 3 entries or a non-array', async () => {
        expect(
            (await analysis.handleRefreshCoreProfile({ entries: makeEntries(2) } as any, request))
                .data
        ).toBeNull();
        expect(
            (await analysis.handleRefreshCoreProfile({ entries: 'x' } as any, request)).data
        ).toBeNull();
        expect(generateCoreProfile).not.toHaveBeenCalled();
    });
});

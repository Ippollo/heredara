/**
 * analysisHandlers / searchHandlers: input checks (HttpsError codes) and reading of the
 * model's JSON (parseJsonResponse + normalizing). The AI service and config are mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const generateContent = vi.hoisted(() => vi.fn());
const clientGenerate = vi.hoisted(() => vi.fn());
const logger = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }));

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => logger);
vi.mock('../../functions/aiService', () => ({
    generateContent,
    getInitializedGenAIClient: () => ({ models: { generateContent: clientGenerate } }),
}));
vi.mock('../../functions/accountDeletion', () => ({ userAccountExists: vi.fn() }));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (_k: string, d: unknown) => d,
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: { ai_model_multi_entry: 'm', ai_model_single_entry: 's' },
}));

const analysis = await import('../../functions/handlers/analysisHandlers');
const { handleSemanticSearch } = await import('../../functions/handlers/searchHandlers');

const entry = (n: number) => ({
    id: `e${n}`,
    createdAt: n,
    title: `T${n}`,
    summary: 'S',
    tags: [] as string[],
});
const entries = [entry(1), entry(2), entry(3)];

beforeEach(() => {
    vi.clearAllMocks();
});

describe('handleAnalyzeWritingStyle', () => {
    const text = (n: number) => ({ transcription: `Words ${n}`, title: `T${n}` });

    it('refuses with invalid-argument when fewer than 3 entries have a transcription', async () => {
        const data = {
            entries: [text(1), text(2), { title: 'none' }, { transcription: '  ' }, null],
        } as any;
        await expect(analysis.handleAnalyzeWritingStyle(data)).rejects.toMatchObject({
            code: 'invalid-argument',
        });
        expect(generateContent).not.toHaveBeenCalled();
    });

    it('refuses a non-array', async () => {
        await expect(
            analysis.handleAnalyzeWritingStyle({ entries: 'x' } as any)
        ).rejects.toMatchObject({ code: 'invalid-argument' });
    });

    it('skips entries without text instead of crashing on them', async () => {
        generateContent.mockResolvedValue(
            JSON.stringify({
                formality: 'casual',
                tone: 'warm',
                vocabulary: 'simple',
                examplePhrases: [],
                rationale: { formality: 'a', tone: 'b', vocabulary: 'c' },
            })
        );
        const data = {
            entries: [{ title: 'none' }, text(1), text(2), { transcription: 5 }, text(3)],
        } as any;
        await analysis.handleAnalyzeWritingStyle(data);
        const prompt = JSON.stringify(generateContent.mock.calls[0][0].contents);
        expect(prompt).toContain('Words 1');
        expect(prompt).toContain('Words 3');
        expect(prompt).not.toContain('[Entry 4]');
    });
});

describe('handleRefreshCoreProfile and the entries checks', () => {
    it('refuses a missing sign-in as unauthenticated', async () => {
        await expect(analysis.handleRefreshCoreProfile({} as any, {} as any)).rejects.toMatchObject(
            { code: 'unauthenticated' }
        );
    });

    it.each([
        ['biographer', () => analysis.handleBiographerAnalysis({ entries: 'x' } as any)],
        ['themes', () => analysis.handleExtractLifeThemes({ entries: {} } as any)],
    ])('%s refuses non-array entries as invalid-argument', async (_n, run) => {
        await expect(run()).rejects.toMatchObject({ code: 'invalid-argument' });
    });
});

describe('handleBiographerAnalysis reply', () => {
    it('reads fenced JSON and fills in missing pieces', async () => {
        generateContent.mockResolvedValue(
            '```json\n' +
                JSON.stringify({
                    pillars: [
                        { id: 'origins', status: 'strong' },
                        { id: 'wisdom', status: 'weird' },
                        { status: 'strong' },
                    ],
                    prompts: [{ text: 'Tell me.', pillarId: 'origins' }, { text: '' }, 5],
                }) +
                '\n```'
        );
        const { data } = await analysis.handleBiographerAnalysis({ entries } as any);
        const status = Object.fromEntries(data.pillars.map((p: any) => [p.id, p.status]));
        expect(status.origins).toBe('strong');
        expect(status.wisdom).toBe('empty');
        expect(status.identity).toBe('empty');
        expect(data.prompts).toHaveLength(1);
        expect(data.prompts[0]).toMatchObject({
            text: 'Tell me.',
            pillarId: 'origins',
            category: 'biography',
            isGenerated: true,
        });
    });

    it('defaults missing arrays to empty', async () => {
        generateContent.mockResolvedValue('{}');
        const { data } = await analysis.handleBiographerAnalysis({ entries } as any);
        expect(data.prompts).toEqual([]);
        expect(data.pillars.every((p: any) => p.status === 'empty')).toBe(true);
    });

    it('throws a plain Error on non-JSON and logs only a length', async () => {
        const secret = 'my private diary words';
        generateContent.mockResolvedValue(secret);
        const error = await analysis.handleBiographerAnalysis({ entries } as any).catch((e) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error.code).toBeUndefined();
        expect(JSON.stringify(logger.error.mock.calls)).not.toContain(secret);
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), { length: secret.length });
    });
});

describe('handleExtractLifeThemes reply', () => {
    it('normalizes fields and defaults missing ones', async () => {
        generateContent.mockResolvedValue(
            JSON.stringify({
                themes: [{ topic: 'Home', context: 'You...' }, { topic: '' }, 'x'],
                values: [
                    { value: 'Care', strength: '80' },
                    { value: 'Odd', strength: 900 },
                ],
                sentimentTrend: 12,
            })
        );
        const { data } = await analysis.handleExtractLifeThemes({ entries } as any);
        expect(data.themes).toEqual([{ topic: 'Home', context: 'You...' }]);
        expect(data.connections).toEqual([]);
        expect(data.values).toEqual([
            { value: 'Care', strength: 80, evidence: undefined },
            { value: 'Odd', strength: 100, evidence: undefined },
        ]);
        expect(data.sentimentTrend).toBeNull();
    });

    it('throws a plain Error on unparseable output', async () => {
        generateContent.mockResolvedValue('no json at all');
        const error = await analysis.handleExtractLifeThemes({ entries } as any).catch((e) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error.code).toBeUndefined();
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), { length: 14 });
    });
});

describe('handleSemanticSearch reply', () => {
    const search = () =>
        handleSemanticSearch({
            query: 'garden',
            entries: [
                { id: 'a', title: 'A' },
                { id: 'b', title: 'B' },
            ] as any,
        });

    it('keeps string ids that were in the request, once', async () => {
        clientGenerate.mockResolvedValue({
            text: '```json\n{"matchingIds":["a","a","zzz",7,"b"]}\n```',
        });
        expect((await search()).data.matchingIds).toEqual(['a', 'b']);
    });

    it('defaults to no matches when the field is missing', async () => {
        clientGenerate.mockResolvedValue({ text: '{}' });
        expect((await search()).data.matchingIds).toEqual([]);
    });

    it('throws a plain Error on non-JSON', async () => {
        clientGenerate.mockResolvedValue({ text: 'sorry, cannot' });
        const error = await search().catch((e) => e);
        expect(error).toBeInstanceOf(Error);
        expect(logger.error).toHaveBeenCalledWith(expect.any(String), { length: 13 });
    });
});

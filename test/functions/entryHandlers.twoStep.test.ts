/**
 * transcribeEntry and analyzeTranscript: a recording is read from a Storage path the
 * server builds from the token uid (never from the client), transcribed to plain text,
 * and the transcript is analyzed on its own. aiService, Storage and Firestore are mocked;
 * nothing calls a model.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MOODS } from '../../functions/src/moods';

const ai = vi.hoisted(() => ({
    generateContent: vi.fn(),
    generateContentWithFinishReason: vi.fn(),
    isVertexMode: vi.fn(),
}));
const storage = vi.hoisted(() => ({
    file: vi.fn(),
    exists: vi.fn(),
    getMetadata: vi.fn(),
    download: vi.fn(),
}));

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (_key: string, d: unknown): Promise<unknown> => d,
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: { ai_model_single_entry: 'model' },
}));
vi.mock('../../functions/aiService', () => ai);
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/storage/index.js', () => ({
    getStorage: () => ({
        bucket: () => ({
            name: 'demo.firebasestorage.app',
            file: (path: string) => {
                storage.file(path);
                return {
                    exists: storage.exists,
                    getMetadata: storage.getMetadata,
                    download: storage.download,
                };
            },
        }),
    }),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => {
    const empty = { docs: [] as unknown[] };
    const query = { orderBy: () => query, limit: () => query, get: async () => empty };
    const userDoc = {
        get: async () => ({ data: () => ({}) }),
        collection: () => query,
    };
    return { getFirestore: () => ({ collection: () => ({ doc: () => userDoc }) }) };
});

const {
    handleTranscribeEntry,
    handleAnalyzeTranscript,
    entryAudioPath,
    normalizeAudioMimeType,
    INLINE_AUDIO_MAX_BYTES,
    MAX_ANALYSIS_TRANSCRIPT_CHARS,
    TRANSCRIPT_MAX_OUTPUT_TOKENS,
} = await import('../../functions/handlers/entryHandlers');

const request = (uid = 'user-a') => ({ auth: { uid } }) as any;

beforeEach(() => {
    vi.clearAllMocks();
    ai.isVertexMode.mockReturnValue(true);
    storage.exists.mockResolvedValue([true]);
    storage.getMetadata.mockResolvedValue([
        { size: '2048', contentType: 'audio/webm;codecs=opus' },
    ]);
    storage.download.mockResolvedValue([Buffer.from('audio-bytes')]);
    ai.generateContentWithFinishReason.mockResolvedValue({
        text: 'I walked along the river.\n\nIt was quiet.',
        finishReason: 'STOP',
    });
});

describe('entryAudioPath', () => {
    it('builds the path from the uid and a checked entry id', () => {
        expect(entryAudioPath('user-a', '3f2b8c1e-0d4a-4b7e-9c1a-2e5f6a7b8c9d')).toBe(
            'users/user-a/audio/3f2b8c1e-0d4a-4b7e-9c1a-2e5f6a7b8c9d'
        );
    });

    it.each([
        '../user-b/audio/x',
        'a/b',
        '',
        'x'.repeat(129),
        'id with spaces',
        'gs://bucket/users/user-b/audio/x',
        'https://evil.example/a',
        'a%2Fb',
        42,
        null,
        undefined,
    ])('rejects the entry id %j', (bad) => {
        expect(() => entryAudioPath('user-a', bad)).toThrow(/valid entry id/);
    });
});

describe('handleTranscribeEntry', () => {
    it('reads the recording at the path made from the token uid and passes Vertex a gs:// URI', async () => {
        const result = await handleTranscribeEntry({ entryId: 'entry-1' }, request('user-a'));

        expect(storage.file).toHaveBeenCalledWith('users/user-a/audio/entry-1');
        const arg = ai.generateContentWithFinishReason.mock.calls[0][0];
        expect(arg.contents[0]).toEqual({
            fileData: {
                fileUri: 'gs://demo.firebasestorage.app/users/user-a/audio/entry-1',
                mimeType: 'audio/webm',
            },
        });
        expect(arg.config.maxOutputTokens).toBe(TRANSCRIPT_MAX_OUTPUT_TOKENS);
        // Plain text: no JSON mode, no schema to cut off
        expect(arg.config.responseMimeType).toBeUndefined();
        expect(arg.config.responseSchema).toBeUndefined();
        expect(storage.download).not.toHaveBeenCalled();
        expect(result).toEqual({
            success: true,
            data: { transcription: 'I walked along the river.\n\nIt was quiet.' },
        });
    });

    it('returns the plain text without a stray code fence', async () => {
        ai.generateContentWithFinishReason.mockResolvedValue({
            text: '```text\nJust words.\n```',
            finishReason: 'STOP',
        });
        const result = await handleTranscribeEntry({ entryId: 'entry-1' }, request());
        expect(result.data.transcription).toBe('Just words.');
    });

    it.each([
        [{ entryId: 'entry-1', path: 'users/user-b/audio/x' }],
        [{ entryId: 'entry-1', audioUrl: 'https://evil.example/a.webm' }],
        [{ entryId: 'entry-1', fileUri: 'gs://other-bucket/x' }],
        [{ entryId: 'entry-1', userId: 'user-b' }],
        [{ entryId: 'entry-1', input: { data: 'base64', mimeType: 'audio/webm' } }],
    ])('rejects a client-supplied path, URL, uid or audio: %j', async (data) => {
        await expect(handleTranscribeEntry(data as any, request())).rejects.toMatchObject({
            code: 'invalid-argument',
        });
        expect(storage.file).not.toHaveBeenCalled();
        expect(ai.generateContentWithFinishReason).not.toHaveBeenCalled();
    });

    it('rejects a bad entry id before touching Storage', async () => {
        await expect(
            handleTranscribeEntry({ entryId: '../user-b/audio/x' }, request())
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        expect(storage.file).not.toHaveBeenCalled();
    });

    it('requires a signed-in user', async () => {
        await expect(
            handleTranscribeEntry({ entryId: 'entry-1' }, { auth: undefined } as any)
        ).rejects.toMatchObject({ code: 'unauthenticated' });
        expect(storage.file).not.toHaveBeenCalled();
    });

    it('answers not-found when the recording is not in Storage', async () => {
        storage.exists.mockResolvedValue([false]);
        await expect(
            handleTranscribeEntry({ entryId: 'entry-1' }, request())
        ).rejects.toMatchObject({ code: 'not-found' });
        expect(ai.generateContentWithFinishReason).not.toHaveBeenCalled();
    });

    it('sends the audio inline from the server when Vertex cannot read the gs:// URI', async () => {
        ai.generateContentWithFinishReason
            .mockRejectedValueOnce(new Error('403 PERMISSION_DENIED'))
            .mockResolvedValueOnce({ text: 'Words.', finishReason: 'STOP' });

        const result = await handleTranscribeEntry({ entryId: 'entry-1' }, request());

        const second = ai.generateContentWithFinishReason.mock.calls[1][0];
        expect(second.contents[0]).toEqual({
            inlineData: {
                mimeType: 'audio/webm',
                data: Buffer.from('audio-bytes').toString('base64'),
            },
        });
        expect(result.data.transcription).toBe('Words.');
    });

    it('does not fall back to inline for a recording over the inline limit', async () => {
        storage.getMetadata.mockResolvedValue([
            { size: String(INLINE_AUDIO_MAX_BYTES + 1), contentType: 'audio/webm' },
        ]);
        ai.generateContentWithFinishReason.mockRejectedValue(new Error('403'));
        await expect(handleTranscribeEntry({ entryId: 'entry-1' }, request())).rejects.toThrow(
            '403'
        );
        expect(storage.download).not.toHaveBeenCalled();
    });

    it('downloads and sends inline outside Vertex mode (the Developer API cannot read gs://)', async () => {
        ai.isVertexMode.mockReturnValue(false);
        await handleTranscribeEntry({ entryId: 'entry-1' }, request());
        expect(storage.download).toHaveBeenCalled();
        const part = ai.generateContentWithFinishReason.mock.calls[0][0].contents[0];
        expect(part.fileData).toBeUndefined();
        expect(part.inlineData.mimeType).toBe('audio/webm');
    });

    it('fails when the model returns no text', async () => {
        ai.generateContentWithFinishReason.mockResolvedValue({ text: '  ', finishReason: 'STOP' });
        await expect(handleTranscribeEntry({ entryId: 'entry-1' }, request())).rejects.toThrow(
            /No transcription/
        );
    });

    it('keeps a transcript that reached the output limit', async () => {
        ai.generateContentWithFinishReason.mockResolvedValue({
            text: 'A very long story',
            finishReason: 'MAX_TOKENS',
        });
        const result = await handleTranscribeEntry({ entryId: 'entry-1' }, request());
        expect(result.data.transcription).toBe('A very long story');
    });
});

describe('normalizeAudioMimeType', () => {
    it.each([
        ['audio/webm;codecs=opus', 'audio/webm'],
        ['audio/mp4', 'audio/mp4'],
        ['AUDIO/OGG', 'audio/ogg'],
        ['application/octet-stream', 'audio/webm'],
        [undefined, 'audio/webm'],
    ])('%j -> %j', (input, expected) => {
        expect(normalizeAudioMimeType(input)).toBe(expected);
    });
});

describe('handleAnalyzeTranscript', () => {
    const analysis = {
        title: 'River Walk',
        summary: 'You walked.',
        mood: 'Calm',
        tags: ['walk'],
        insights: [] as unknown[],
    };

    it('analyzes the transcript text with the schema minus transcription', async () => {
        ai.generateContent.mockResolvedValue(JSON.stringify(analysis));

        const result = await handleAnalyzeTranscript(
            { transcription: 'I walked along the river.', promptContext: 'A walk?' },
            request()
        );

        const arg = ai.generateContent.mock.calls[0][0];
        expect(arg.contents).toEqual([
            { text: 'Journal Entry Transcript:\n\nI walked along the river.' },
        ]);
        expect(arg.systemInstruction).toContain('A walk?');
        for (const m of MOODS) expect(arg.systemInstruction).toContain(m);
        expect(arg.config.responseSchema.properties.transcription).toBeUndefined();
        expect(arg.config.responseSchema.required).not.toContain('transcription');
        expect(arg.config.responseSchema.properties.mood.enum).toEqual([...MOODS]);
        expect(result).toEqual({ success: true, data: analysis });
    });

    it('maps an invented mood onto the list and fills missing fields', async () => {
        ai.generateContent.mockResolvedValue(JSON.stringify({ mood: 'Contemplative' }));
        const result = await handleAnalyzeTranscript({ transcription: 'Words.' }, request());
        expect(result.data).toEqual({
            title: 'Untitled Entry',
            summary: '',
            mood: 'Reflective',
            tags: [],
            insights: [],
        });
    });

    it('rejects an empty transcript and unknown fields', async () => {
        await expect(
            handleAnalyzeTranscript({ transcription: '   ' }, request())
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        await expect(
            handleAnalyzeTranscript({ transcription: 'x', entryId: 'e' } as any, request())
        ).rejects.toMatchObject({ code: 'invalid-argument' });
        expect(ai.generateContent).not.toHaveBeenCalled();
    });

    it('bounds a very long transcript for the prompt', async () => {
        ai.generateContent.mockResolvedValue(JSON.stringify(analysis));
        const long = 'a'.repeat(MAX_ANALYSIS_TRANSCRIPT_CHARS + 5000);

        await handleAnalyzeTranscript({ transcription: long }, request());

        const sent: string = ai.generateContent.mock.calls[0][0].contents[0].text;
        expect(sent.length).toBeLessThan(MAX_ANALYSIS_TRANSCRIPT_CHARS + 200);
        expect(sent).toContain('shortened for this analysis');
    });

    it('throws when the model output is not JSON', async () => {
        ai.generateContent.mockResolvedValue('not json');
        await expect(handleAnalyzeTranscript({ transcription: 'x' }, request())).rejects.toThrow(
            /parse/
        );
    });
});

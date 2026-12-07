/**
 * Cost recording (functions/src/usageCost.ts): metrics pulled from each kind of response,
 * the client wrapping, the one merged write per context, and that recording never fails a
 * request. Firestore is in memory with a deep-merging set and FieldValue.increment.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const docs = new Map<string, Record<string, any>>();
const fail = { write: false };
const sets = vi.hoisted(() => ({ calls: [] as Array<{ path: string; data: any; opts: any }> }));
const logger = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }));

const isInc = (v: unknown): v is { __op: 'inc'; n: number } =>
    !!v && typeof v === 'object' && (v as any).__op === 'inc';

function mergeInto(target: Record<string, any>, data: Record<string, any>) {
    for (const [k, v] of Object.entries(data)) {
        if (isInc(v)) target[k] = (typeof target[k] === 'number' ? target[k] : 0) + v.n;
        else if (v && typeof v === 'object' && !(v instanceof Date) && !('__op' in v)) {
            target[k] = target[k] && typeof target[k] === 'object' ? target[k] : {};
            mergeInto(target[k], v);
        } else target[k] = v;
    }
}

function docRef(path: string): any {
    return {
        collection: (name: string) => ({ doc: (id: string) => docRef(`${path}/${name}/${id}`) }),
        set: async (data: any, opts: any) => {
            sets.calls.push({ path, data, opts });
            if (fail.write) throw new Error('unavailable');
            const current = docs.get(path) ?? {};
            mergeInto(current, data);
            docs.set(path, current);
        },
    };
}

vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: () => ({
        collection: (name: string) => ({ doc: (id: string) => docRef(`${name}/${id}`) }),
    }),
    FieldValue: {
        increment: (n: number) => ({ __op: 'inc', n }),
        serverTimestamp: () => ({ __op: 'ts' }),
    },
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => logger);
vi.mock('../../functions/src/config', () => ({ getRemoteConfigValue: async () => '' }));

const cost = await import('../../functions/src/usageCost');
const {
    runWithUsageContext,
    recordModelUsage,
    instrumentClient,
    metricsFromGenerateContent,
    metricsFromGenerateImages,
    metricsFromEmbedContent,
    modelKey,
} = cost;

const UID = 'user-1';
const today = new Date().toISOString().slice(0, 10);
const DAY_PATH = `users/${UID}/aiUsage/${today}`;

beforeEach(() => {
    docs.clear();
    sets.calls.length = 0;
    fail.write = false;
    vi.clearAllMocks();
});

describe('modelKey', () => {
    it('replaces dots and slashes', () => {
        expect(modelKey('gemini-3.8-flash')).toBe('gemini-3_8-flash');
        expect(modelKey('publishers/google/models/x.y')).toBe('publishers_google_models_x_y');
    });
});

describe('metric extraction', () => {
    it('reads tokens and the input split from a text response', () => {
        expect(
            metricsFromGenerateContent({
                usageMetadata: {
                    promptTokenCount: 1200,
                    candidatesTokenCount: 300,
                    thoughtsTokenCount: 500,
                    cachedContentTokenCount: 100,
                    promptTokensDetails: [
                        { modality: 'TEXT', tokenCount: 1200 },
                        { modality: 'VIDEO', tokenCount: 0 },
                    ],
                },
            })
        ).toEqual({
            calls: 1,
            inputTokens: 1200,
            outputTokens: 300,
            thinkingTokens: 500,
            cachedTokens: 100,
            inputTextTokens: 1200,
        });
    });

    it('splits audio input from text input', () => {
        const m = metricsFromGenerateContent({
            usageMetadata: {
                promptTokenCount: 9100,
                candidatesTokenCount: 80,
                promptTokensDetails: [
                    { modality: 'AUDIO', tokenCount: 9000 },
                    { modality: 'TEXT', tokenCount: 100 },
                ],
            },
        });
        expect(m).toMatchObject({ inputAudioTokens: 9000, inputTextTokens: 100 });
        expect(m).not.toHaveProperty('thinkingTokens');
    });

    it('records the image output tokens of an image-editing response', () => {
        const m = metricsFromGenerateContent({
            usageMetadata: {
                promptTokenCount: 10,
                candidatesTokenCount: 1300,
                promptTokensDetails: [{ modality: 'IMAGE', tokenCount: 258 }],
                candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1290 }],
            },
        });
        expect(m).toMatchObject({ inputImageTokens: 258, outputImageTokens: 1290 });
    });

    it('still counts the call when the response has no usage metadata', () => {
        expect(metricsFromGenerateContent({ text: 'hi' })).toEqual({ calls: 1 });
    });

    it('counts generated images, not filtered ones', () => {
        expect(
            metricsFromGenerateImages({
                generatedImages: [{ image: { imageBytes: 'a' } }, { raiFilteredReason: 'x' }],
            })
        ).toEqual({ calls: 1, images: 1 });
        expect(metricsFromGenerateImages({})).toEqual({ calls: 1 });
    });

    it('counts embeddings and the characters sent', () => {
        expect(
            metricsFromEmbedContent({ embeddings: [{ values: [1] }] }, { contents: 'hello world' })
        ).toEqual({ calls: 1, embeddings: 1, inputChars: 11 });
    });

    it('prefers billable characters and picks up token statistics', () => {
        expect(
            metricsFromEmbedContent(
                {
                    embeddings: [
                        { statistics: { tokenCount: 7 } },
                        { statistics: { tokenCount: 5 } },
                    ],
                    metadata: { billableCharacterCount: 40 },
                },
                { contents: ['a', 'b'] }
            )
        ).toEqual({ calls: 1, embeddings: 2, inputChars: 40, inputTokens: 12 });
    });
});

describe('instrumentClient', () => {
    const makeClient = () => {
        const response = {
            text: 'secret journal text',
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        };
        const models = {
            calledWith: [] as any[],
            generateContent: vi.fn(async function (this: any, p: any) {
                this.calledWith.push(p);
                return response;
            }),
            generateImages: vi.fn(async (_p?: any) => ({ generatedImages: [{ image: {} }] })),
            embedContent: vi.fn(async (_p?: any) => ({ embeddings: [{ values: [0.1] }] })),
        };
        return { client: { models }, models, response };
    };

    it('returns the response untouched and records once per call', async () => {
        const { client, response } = makeClient();
        instrumentClient(client);
        const out = await runWithUsageContext({ uid: UID, feature: 'mentorChat' }, async () => {
            const r = await client.models.generateContent({
                model: 'gemini-3.8-flash',
                contents: 'x',
            });
            await client.models.generateImages({
                model: 'imagen-4.0-fast-generate-001',
                prompt: 'p',
            });
            await client.models.embedContent({ model: 'gemini-embedding-001', contents: 'abcd' });
            return r;
        });
        expect(out).toBe(response);
        expect(sets.calls).toHaveLength(1);
        expect(docs.get(DAY_PATH)?.cost).toEqual({
            mentorChat: {
                'gemini-3_8-flash': { calls: 1, inputTokens: 10, outputTokens: 5 },
                'imagen-4_0-fast-generate-001': { calls: 1, images: 1 },
                'gemini-embedding-001': { calls: 1, embeddings: 1, inputChars: 4 },
            },
        });
    });

    it('keeps `this` and the request arguments, and wraps only once', async () => {
        const { client, models } = makeClient();
        const original = models.generateContent;
        instrumentClient(client);
        instrumentClient(client);
        const params = { model: 'm', contents: 'x' };
        await runWithUsageContext({ uid: UID, feature: 'f' }, () =>
            client.models.generateContent(params)
        );
        expect(original).toHaveBeenCalledTimes(1);
        expect(models.calledWith).toEqual([params]);
        expect(docs.get(DAY_PATH)?.cost.f.m.calls).toBe(1);
    });

    it('records nothing for a failed call and rethrows it', async () => {
        const { client, models } = makeClient();
        models.generateContent.mockRejectedValueOnce(new Error('quota'));
        instrumentClient(client);
        await expect(
            runWithUsageContext({ uid: UID, feature: 'f' }, () =>
                client.models.generateContent({ model: 'm', contents: 'x' })
            )
        ).rejects.toThrow('quota');
        expect(sets.calls).toHaveLength(0);
    });
});

describe('runWithUsageContext', () => {
    it('writes ONE merged increment to the day document, with the expiry stamp', async () => {
        await runWithUsageContext({ uid: UID, feature: 'analyzeEntry' }, async () => {
            recordModelUsage('gemini-3.8-flash', { calls: 1, inputTokens: 100 });
            recordModelUsage('gemini-3.8-flash', { calls: 1, inputTokens: 50, outputTokens: 20 });
        });
        expect(sets.calls).toHaveLength(1);
        const [{ path, data, opts }] = sets.calls;
        expect(path).toBe(DAY_PATH);
        expect(opts).toEqual({ merge: true });
        expect(data.cost.analyzeEntry['gemini-3_8-flash'].inputTokens).toEqual({
            __op: 'inc',
            n: 150,
        });
        expect(data.expireAt).toBeInstanceOf(Date);
        expect(docs.get(DAY_PATH)?.cost.analyzeEntry['gemini-3_8-flash']).toEqual({
            calls: 2,
            inputTokens: 150,
            outputTokens: 20,
        });
    });

    it('adds to what is already there and leaves the limit counters alone', async () => {
        docs.set(DAY_PATH, { analyze: 3, cost: { analyzeEntry: { m: { calls: 1 } } } });
        await runWithUsageContext({ uid: UID, feature: 'analyzeEntry' }, async () =>
            recordModelUsage('m', { calls: 1 })
        );
        expect(docs.get(DAY_PATH)).toMatchObject({
            analyze: 3,
            cost: { analyzeEntry: { m: { calls: 2 } } },
        });
    });

    it('records usage even when the work throws, and rethrows the same error', async () => {
        const boom = new Error('later failure');
        await expect(
            runWithUsageContext({ uid: UID, feature: 'f' }, async () => {
                recordModelUsage('m', { calls: 1 });
                throw boom;
            })
        ).rejects.toBe(boom);
        expect(docs.get(DAY_PATH)?.cost.f.m.calls).toBe(1);
    });

    it('swallows a failed write', async () => {
        fail.write = true;
        await expect(
            runWithUsageContext({ uid: UID, feature: 'f' }, async () => {
                recordModelUsage('m', { calls: 1 });
                return 'result';
            })
        ).resolves.toBe('result');
        expect(logger.error).toHaveBeenCalled();
    });

    it('skips the write when shouldWrite says no (account deleted meanwhile)', async () => {
        const shouldWrite = vi.fn(async () => false);
        await runWithUsageContext({ uid: UID, feature: 'profileRebuild', shouldWrite }, async () =>
            recordModelUsage('m', { calls: 1 })
        );
        expect(shouldWrite).toHaveBeenCalledTimes(1);
        expect(sets.calls).toHaveLength(0);
    });

    it('writes when shouldWrite says yes', async () => {
        await runWithUsageContext(
            { uid: UID, feature: 'profileRebuild', shouldWrite: async () => true },
            async () => recordModelUsage('m', { calls: 1 })
        );
        expect(docs.get(DAY_PATH)?.cost.profileRebuild.m.calls).toBe(1);
    });

    it('writes nothing when no model call was recorded', async () => {
        await runWithUsageContext({ uid: UID, feature: 'f' }, async () => 'x');
        expect(sets.calls).toHaveLength(0);
    });

    it('with no context, warns once per model and method and writes nothing', () => {
        recordModelUsage('unlabelled-model', { calls: 1 }, 'generateContent');
        recordModelUsage('unlabelled-model', { calls: 1 }, 'generateContent');
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(sets.calls).toHaveLength(0);
    });

    it('keeps concurrent contexts apart', async () => {
        await Promise.all([
            runWithUsageContext({ uid: 'a', feature: 'fa' }, async () => {
                await new Promise((r) => setTimeout(r, 5));
                recordModelUsage('m', { calls: 1 });
            }),
            runWithUsageContext({ uid: 'b', feature: 'fb' }, async () => {
                recordModelUsage('m', { calls: 2 });
            }),
        ]);
        expect(docs.get(`users/a/aiUsage/${today}`)?.cost).toEqual({ fa: { m: { calls: 1 } } });
        expect(docs.get(`users/b/aiUsage/${today}`)?.cost).toEqual({ fb: { m: { calls: 2 } } });
    });
});

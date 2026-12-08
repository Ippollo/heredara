/**
 * A CoreProfile the model returned as unusable output (not JSON, or JSON that is not an
 * object) must throw, so buildAndSaveCoreProfile saves nothing and the caller sees a
 * failure instead of a fresh-looking empty profile.
 *
 * The real aiService runs; the GenAI client, Firebase Admin and the logger are faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const modelText = vi.hoisted(() => ({ value: '' as string | undefined }));
const sets: Array<{ path: string; data: any }> = [];
const logged: unknown[][] = [];

vi.mock('../../functions/node_modules/@google/genai/dist/node/index.mjs', () => ({
    GoogleGenAI: class {
        models = { generateContent: async () => ({ text: modelText.value }) };
    },
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/app/index.js', () => ({
    getApps: () => [{}],
    initializeApp: vi.fn(),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/auth/index.js', () => ({
    getAuth: () => ({ getUser: async (uid: string) => ({ uid }) }),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: () => ({
        collection: (c: string) => ({
            doc: (id: string) => ({
                set: async (data: any) => {
                    sets.push({ path: `${c}/${id}`, data });
                },
            }),
        }),
    }),
    FieldValue: { serverTimestamp: () => 'ts', increment: (n: number) => n },
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/v2/index.mjs', () => ({
    logger: {
        warn: vi.fn(),
        error: (...a: unknown[]) => logged.push(a),
        info: vi.fn(),
    },
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: (...a: unknown[]) => logged.push(a),
    info: vi.fn(),
}));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (_k: string, d: string) => d,
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: { ai_model_multi_entry: 'test-model' },
}));

process.env.GCLOUD_PROJECT = 'test-project';
const { generateCoreProfile } = await import('../../functions/aiService');
const { buildAndSaveCoreProfile } = await import('../../functions/handlers/analysisHandlers');

const opts = { model: 'test-model', entries: [] as any[] };

beforeEach(() => {
    sets.length = 0;
    logged.length = 0;
});

describe('generateCoreProfile output handling', () => {
    it('parses an object and stamps entryCount, lastAnalyzedAt and version', async () => {
        modelText.value = '{"lifeThemes":[]}';
        const p = await generateCoreProfile(opts);
        expect(p).toMatchObject({ lifeThemes: [], entryCount: 0, version: 1 });
        expect(typeof p.lastAnalyzedAt).toBe('number');
    });

    it('throws on text that is not JSON, logging only its length', async () => {
        modelText.value = 'You said "my secret garden" {oops';
        await expect(generateCoreProfile(opts)).rejects.toThrow();
        expect(JSON.stringify(logged)).not.toContain('secret garden');
        expect(JSON.stringify(logged)).toContain(String(modelText.value.length));
    });

    it.each(['[1,2]', 'null', '42', '"text"'])(
        'throws on JSON that is not an object: %s',
        async (t) => {
            modelText.value = t;
            await expect(generateCoreProfile(opts)).rejects.toThrow();
        }
    );
});

describe('buildAndSaveCoreProfile on unusable model output', () => {
    it('writes nothing to Firestore for unparseable text or a JSON array', async () => {
        for (const t of ['not json at all', '[{"a":1}]']) {
            modelText.value = t;
            await expect(buildAndSaveCoreProfile('u1', [])).rejects.toThrow();
        }
        expect(sets).toHaveLength(0);
    });

    it('saves a good profile', async () => {
        modelText.value = '{"lifeThemes":[]}';
        await buildAndSaveCoreProfile('u1', []);
        expect(sets).toHaveLength(1);
        expect(sets[0].path).toBe('user_profiles/u1');
    });
});

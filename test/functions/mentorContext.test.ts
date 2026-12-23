/**
 * The Mentor's system instruction, built on the server (functions/handlers/mentorContext.ts).
 * Firestore is in memory; the firebase packages are mocked by their resolved paths.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const docs = new Map<string, any>();
const reads: string[] = [];
let failPaths: string[] = [];

function docRef(path: string): any {
    return {
        get: async () => {
            reads.push(path);
            if (failPaths.includes(path)) throw new Error('unavailable');
            return { exists: docs.has(path), data: () => docs.get(path) };
        },
        collection: (name: string) => collectionRef(`${path}/${name}`),
    };
}
function collectionRef(path: string): any {
    let max = Infinity;
    const query: any = {
        orderBy: (field: string) => {
            query.field = field;
            return query;
        },
        limit: (n: number) => {
            max = n;
            return query;
        },
        get: async () => {
            reads.push(`list ${path}`);
            if (failPaths.includes(path)) throw new Error('unavailable');
            const rows = [...docs.entries()]
                .filter(
                    ([p]) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/')
                )
                .map(([, data]) => data)
                .sort((a, b) => b.createdAt - a.createdAt)
                .slice(0, max);
            return { docs: rows.map((data) => ({ data: () => data })) };
        },
    };
    return { ...query, doc: (id: string) => docRef(`${path}/${id}`), orderBy: query.orderBy };
}

vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: () => ({ collection: (name: string) => collectionRef(name) }),
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));

const { buildMentorSystemInstruction, buildMentorPrompt } =
    await import('../../functions/handlers/mentorContext');
const { MENTOR_SAFETY_BLOCK } = await import('../../functions/src/chatSafety');

const profile = {
    lifeThemes: [
        { topic: 'Family', context: 'Close to siblings' },
        { topic: 'Work', context: 'A long career' },
    ],
    coreValues: ['Honesty', 'Kindness'],
    keyPeople: ['Anna', 'Tom'],
    writingStyle: 'Plain and warm',
    emotionalBaseline: 'Calm',
    connections: [
        { insight: 'One' },
        { insight: 'Two' },
        { insight: 'Three' },
        { insight: 'Four' },
    ],
};
const voice = {
    formality: 'casual',
    tone: 'gentle',
    vocabulary: 'simple',
    examplePhrases: ['well then', 'all right'],
    avoidPhrases: ['journey'],
};

const entry = (i: number, extra: Record<string, unknown> = {}) => ({
    createdAt: Date.UTC(2024, 2, 1 + i),
    title: `Entry ${i}`,
    summary: `Summary ${i}`,
    transcription: `Text ${i} ${'x'.repeat(600)}`,
    ...extra,
});
const addEntries = (uid: string, n: number) =>
    Array.from({ length: n }, (_, i) => docs.set(`users/${uid}/entries/e${i}`, entry(i)));

beforeEach(() => {
    docs.clear();
    reads.length = 0;
    failPaths = [];
});

describe('buildMentorSystemInstruction', () => {
    it('uses the core profile and reads no entries when a profile exists', async () => {
        docs.set('user_profiles/u1', { coreProfile: profile });
        addEntries('u1', 5);
        const prompt = await buildMentorSystemInstruction('u1', 'UTC');
        expect(prompt).toContain("You are the user's wise, compassionate mentor.");
        expect(prompt).toContain('LIFE THEMES: Family (Close to siblings), Work (A long career)');
        expect(prompt).toContain('CORE VALUES: Honesty, Kindness');
        expect(prompt).toContain('IMPORTANT PEOPLE: Anna, Tom');
        expect(prompt).toContain('EMOTIONAL BASELINE: Calm');
        expect(prompt).toContain('WRITING STYLE: Plain and warm');
        expect(prompt).toContain('KEY INSIGHTS:\nOne\nTwo\nThree');
        expect(prompt).not.toContain('Four');
        expect(prompt).not.toContain('Entry 0');
        expect(reads.some((r) => r.includes('entries'))).toBe(false);
    });

    it('falls back to the 30 newest entries when there is no profile', async () => {
        addEntries('u1', 40);
        const prompt = await buildMentorSystemInstruction('u1', 'UTC');
        expect(prompt).toContain("You are the user's wise, compassionate mentor.");
        expect(prompt.match(/Title: Entry/g)).toHaveLength(30);
        expect(prompt).toContain('Title: Entry 39');
        expect(prompt).not.toContain('Title: Entry 9\n');
        expect(prompt).toContain(
            '[4/9/2024] Title: Entry 39\nSummary: Summary 39\nContent: Text 39'
        );
        // Each entry's text is cut at 500 characters.
        expect(prompt).not.toContain('x'.repeat(600));
        expect(prompt).toContain('...\n---\n');
    });

    it('also uses entries when the profile has no life themes', async () => {
        docs.set('user_profiles/u1', { coreProfile: { ...profile, lifeThemes: [] } });
        addEntries('u1', 2);
        const prompt = await buildMentorSystemInstruction('u1');
        expect(prompt).toContain('Title: Entry 1');
        expect(prompt).not.toContain('LIFE THEMES');
    });

    it('greets a brand-new user with the listener persona and no entries', async () => {
        const prompt = await buildMentorSystemInstruction('u1');
        expect(prompt).toContain('You are a warm, curious listener meeting someone new.');
        expect(prompt).toContain(
            'CONTEXT (their journal — use thoughtfully, not constantly):\nNo entries yet.'
        );
    });

    it('adds the writing voice block when the user has a writing voice profile', async () => {
        docs.set('user_profiles/u1', { coreProfile: profile });
        docs.set('users/u1', { writingVoiceProfile: voice });
        const prompt = await buildMentorSystemInstruction('u1');
        expect(prompt).toContain('WRITING VOICE PREFERENCES (match this style in your responses):');
        expect(prompt).toContain('- Formality: casual');
        expect(prompt).toContain('- Tone: gentle');
        expect(prompt).toContain('- Vocabulary: simple');
        expect(prompt).toContain('- Characteristic phrases: "well then", "all right"');
        expect(prompt).toContain('- Avoid these words/phrases: "journey"');
    });

    it('has no voice block without a writing voice profile', async () => {
        docs.set('user_profiles/u1', { coreProfile: profile });
        expect(await buildMentorSystemInstruction('u1')).not.toContain('WRITING VOICE');
    });

    it('reads only under the given uid', async () => {
        docs.set('user_profiles/other', { coreProfile: profile });
        addEntries('other', 3);
        const prompt = await buildMentorSystemInstruction('u1');
        expect(prompt).toContain('meeting someone new');
        expect(reads.every((r) => !r.includes('other'))).toBe(true);
    });

    it('skips old encrypted entries', async () => {
        docs.set('users/u1/entries/a', entry(1, { isEncrypted: true }));
        docs.set('users/u1/entries/b', entry(2, { cipherText: 'abc' }));
        docs.set('users/u1/entries/c', entry(3));
        const prompt = await buildMentorSystemInstruction('u1');
        expect(prompt).toContain('Title: Entry 3');
        expect(prompt).not.toContain('Title: Entry 1');
        expect(prompt).not.toContain('Title: Entry 2');
    });

    it('leaves a part out when its read fails, and never throws', async () => {
        docs.set('users/u1', { writingVoiceProfile: voice });
        failPaths = ['user_profiles/u1', 'users/u1/entries'];
        const prompt = await buildMentorSystemInstruction('u1');
        expect(prompt).toContain('meeting someone new');
        expect(prompt).toContain('WRITING VOICE PREFERENCES');
    });
});

describe('safety block', () => {
    it.each([
        ['a profile', { coreProfile: profile, writingVoiceProfile: voice }],
        ['entries only', { entries: [entry(1)], writingVoiceProfile: voice }],
        ['neither', {}],
    ])('is in the prompt once with %s, before any of the user data', (_name, input) => {
        const prompt = buildMentorPrompt(input);
        expect(prompt.split(MENTOR_SAFETY_BLOCK)).toHaveLength(2);
        const at = prompt.indexOf(MENTOR_SAFETY_BLOCK);
        expect(at).toBeLessThan(prompt.indexOf('CONTEXT (their journal'));
        if ('writingVoiceProfile' in input) {
            expect(at).toBeLessThan(prompt.indexOf('WRITING VOICE PREFERENCES'));
        }
    });

    it('is there when every read fails', async () => {
        failPaths = ['user_profiles/u1', 'users/u1', 'users/u1/entries'];
        expect(await buildMentorSystemInstruction('u1')).toContain(MENTOR_SAFETY_BLOCK);
    });

    it('covers the crisis rules and leaves ordinary sadness alone', () => {
        expect(MENTOR_SAFETY_BLOCK).toContain('thinking about suicide');
        expect(MENTOR_SAFETY_BLOCK).toContain('local emergency services');
        expect(MENTOR_SAFETY_BLOCK).toContain('local crisis line');
        expect(MENTOR_SAFETY_BLOCK).toContain('you are an AI');
        expect(MENTOR_SAFETY_BLOCK).toContain('is not a crisis');
        // No phone number of our own: we don't know the user's country.
        expect(MENTOR_SAFETY_BLOCK).not.toMatch(/\d/);
    });
});

describe('buildMentorPrompt', () => {
    it('is pure: the same input gives the same text', () => {
        const input = { coreProfile: profile, writingVoiceProfile: voice };
        expect(buildMentorPrompt(input)).toBe(buildMentorPrompt(input));
    });
});

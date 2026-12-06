/**
 * Mentor memory: the related-entry lookup in handleMentorChat and the stored entry
 * embeddings (syncEntryMemory, backfill).
 *
 * functions/ has its own node_modules, so the firebase packages are mocked by their
 * resolved paths. Firestore is in memory; the AI service is mocked (no live calls):
 * embeddings are one-hot vectors over a few topic words, so "father" matches entries
 * about a father and nothing else.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---- In-memory Firestore (documents by full path) ---------------------------------
const docs = new Map<string, any>();
const accessed: string[] = [];
let countMode: 'ok' | 'fail' | 'hang' = 'ok';

function snap(path: string): any {
    return {
        id: path.split('/').pop(),
        exists: docs.has(path),
        data: () => docs.get(path),
        ref: docRef(path),
    };
}
function docRef(path: string): any {
    return {
        path,
        id: path.split('/').pop(),
        collection: (name: string) => collectionRef(`${path}/${name}`),
        get: async () => {
            accessed.push(`get ${path}`);
            return snap(path);
        },
        set: async (data: any) => {
            accessed.push(`set ${path}`);
            docs.set(path, data);
        },
        delete: async () => {
            accessed.push(`delete ${path}`);
            docs.delete(path);
        },
    };
}
function collectionRef(path: string): any {
    const direct = () =>
        [...docs.keys()].filter(
            (p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/')
        );
    return {
        path,
        doc: (id: string) => docRef(`${path}/${id}`),
        get: async () => {
            accessed.push(`list ${path}`);
            const paths = direct();
            return { size: paths.length, docs: paths.map(snap) };
        },
        count: () => ({
            get: () => {
                accessed.push(`count ${path}`);
                if (countMode === 'fail') return Promise.reject(new Error('unavailable'));
                if (countMode === 'hang') return new Promise(() => undefined);
                return Promise.resolve({ data: () => ({ count: direct().length }) });
            },
        }),
    };
}
const db: any = {
    collection: (name: string) => collectionRef(name),
    getAll: vi.fn(async (...refs: any[]) =>
        refs.map((r) => {
            accessed.push(`get ${r.path}`);
            return snap(r.path);
        })
    ),
    batch: () => {
        const pending: Array<() => void> = [];
        return {
            set: (ref: any, data: any) =>
                pending.push(() => {
                    accessed.push(`set ${ref.path}`);
                    docs.set(ref.path, data);
                }),
            delete: (ref: any) =>
                pending.push(() => {
                    accessed.push(`delete ${ref.path}`);
                    docs.delete(ref.path);
                }),
            commit: async () => pending.forEach((op) => op()),
        };
    },
};

// ---- Fake embeddings and chat -----------------------------------------------------
const TOPICS = ['father', 'garden', 'work', 'sailing'];
function vectorFor(text: string): number[] {
    const v = new Array(256).fill(0);
    const lower = text.toLowerCase();
    TOPICS.forEach((t, i) => {
        if (lower.includes(t)) v[i] = 1;
    });
    v[255] = 0.2;
    return v;
}
const embedText = vi.fn(async ({ text }: { text: string }) => vectorFor(text));
const chat = vi.fn(async (_opts: any) => 'mentor reply');
const accountExists = vi.fn(async (_uid: string) => true);

vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: () => db,
}));
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/aiService', () => ({
    embedText: (opts: any) => embedText(opts),
    chat: (opts: any) => chat(opts),
    transcribeAudio: vi.fn(),
}));
vi.mock('../../functions/accountDeletion', () => ({
    userAccountExists: (uid: string) => accountExists(uid),
}));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (_k: string, d: unknown) => d,
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: { ai_model_chat: 'chat-model', ai_model_transcription: 't-model' },
}));

// The Mentor's own context is covered by mentorContext.test.ts; here it is a fixed string.
vi.mock('../../functions/handlers/mentorContext', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../functions/handlers/mentorContext')>()),
    buildMentorSystemInstruction: async () => 'BASE CONTEXT',
}));

const memory = await import('../../functions/handlers/mentorMemory');
const { handleMentorChat } = await import('../../functions/handlers/mentorHandlers');
const { syncEntryMemory, DEFAULT_EMBEDDING_MODEL, STATE_DOC_ID, RELATED_TEXT_CHARS } = memory;

// ---- Journal helpers ----------------------------------------------------------------
const NOW = Date.UTC(2026, 10, 28);
const DAY = 24 * 60 * 60 * 1000;
const entryPath = (uid: string, id: string) => `users/${uid}/entries/${id}`;
const memoryPath = (uid: string, id: string) => `users/${uid}/mentorMemory/${id}`;

function makeEntry(i: number, topic: string, extra: Record<string, unknown> = {}) {
    return {
        createdAt: Date.UTC(2024, 0, 1) + i * DAY,
        title: `${topic} entry ${i}`,
        summary: `Thoughts about ${topic}.`,
        transcription: `Today I wrote at length about ${topic}, and what it has meant to me over the years.`,
        tags: [topic],
        mood: 'reflective',
        isProcessing: false,
        processingStatus: 'complete',
        ...extra,
    };
}
function addEntries(uid: string, count: number, topic: string, start = 0, prefix = topic) {
    for (let i = 0; i < count; i++) {
        docs.set(entryPath(uid, `${prefix}-${start + i}`), makeEntry(start + i, topic));
    }
}
/** Memory for every usable entry, plus the state doc of a completed check. */
async function syncAll(uid: string) {
    for (const path of [...docs.keys()].filter((p) => p.startsWith(`users/${uid}/entries/`))) {
        await syncEntryMemory(uid, path.split('/').pop()!, docs.get(path), NOW);
    }
    docs.set(memoryPath(uid, STATE_DOC_ID), {
        model: DEFAULT_EMBEDDING_MODEL,
        checkedAt: Date.now(),
    });
}
const memoryIds = (uid: string) =>
    [...docs.keys()]
        .filter((p) => p.startsWith(`users/${uid}/mentorMemory/`))
        .map((p) => p.split('/').pop());

const turn = (message: string, uid: string | null = 'u1', extra: Record<string, unknown> = {}) =>
    handleMentorChat(
        { history: [], message, timeZone: 'UTC', ...extra },
        (uid ? { auth: { uid } } : {}) as any
    );
const lastSystemInstruction = () => chat.mock.calls.at(-1)![0].systemInstruction as string;
const listedTitles = () =>
    lastSystemInstruction()
        .split('\n')
        .filter((l) => l.startsWith('- '))
        .map((l) => l.match(/titled "([^"]+)"/)?.[1]);

beforeEach(() => {
    docs.clear();
    accessed.length = 0;
    countMode = 'ok';
    vi.clearAllMocks();
    vi.useRealTimers();
    accountExists.mockImplementation(async () => true);
    embedText.mockImplementation(async ({ text }: { text: string }) => vectorFor(text));
    chat.mockImplementation(async () => 'mentor reply');
});
afterEach(() => vi.useRealTimers());

// ---- Retrieval ---------------------------------------------------------------------
describe('Mentor turn: related older entries', () => {
    it('does nothing for a small journal: one count, no embedding, prompt unchanged', async () => {
        addEntries('u1', 3, 'father');
        const result = await turn('I keep thinking about my father');
        expect(result).toEqual({ success: true, data: 'mentor reply' });
        expect(embedText).not.toHaveBeenCalled();
        expect(accessed).toEqual(['count users/u1/entries']);
        expect(lastSystemInstruction()).toBe('BASE CONTEXT');
    });

    it('adds at most 5 relevant entries, never failed, processing or unreadable ones', async () => {
        addEntries('u1', 35, 'work');
        // Relevant and usable, but a weaker match (also about work).
        for (let i = 0; i < 8; i++) {
            docs.set(entryPath('u1', `dad-${i}`), {
                ...makeEntry(100 + i, 'father'),
                summary: 'Father and work.',
            });
        }
        // Perfect matches whose memory is stale: the entries became unusable since.
        ['failed', 'processing', 'encrypted'].forEach((id, i) =>
            docs.set(entryPath('u1', id), makeEntry(200 + i, 'father'))
        );
        await syncAll('u1');
        docs.set(entryPath('u1', 'failed'), {
            ...docs.get(entryPath('u1', 'failed')),
            processingStatus: 'failed',
        });
        docs.set(entryPath('u1', 'processing'), {
            ...docs.get(entryPath('u1', 'processing')),
            isProcessing: true,
        });
        docs.set(entryPath('u1', 'encrypted'), {
            createdAt: 1,
            isEncrypted: true,
            cipherText: 'x',
        });
        embedText.mockClear();

        await turn('I keep thinking about my father');

        const titles = listedTitles();
        expect(titles).toHaveLength(5);
        for (const t of titles) expect(t).toMatch(/^father entry 10\d$/);
        const prompt = lastSystemInstruction();
        expect(prompt.startsWith('BASE CONTEXT\n\nRELATED ENTRIES FROM EARLIER')).toBe(true);
        expect(prompt).toContain('refer to one by its date or title');
        expect(prompt).toContain('April 10, 2024'); // entry 100's date
        expect(prompt).not.toContain('father entry 20');
        // One query embedding per turn; entries re-checked with one getAll.
        expect(embedText).toHaveBeenCalledTimes(1);
        expect(embedText.mock.calls[0][0]).toMatchObject({ taskType: 'RETRIEVAL_QUERY' });
        expect(db.getAll).toHaveBeenCalledTimes(1);
        expect(accessed).not.toContain('list users/u1/entries'); // no full read once synced
    });

    it('gives the closest matches their own words, so details deep in an entry reach the Mentor', async () => {
        addEntries('u1', 10, 'work');
        const filler = 'We talked for a long time about the future and the house. '.repeat(40);
        docs.set(entryPath('u1', 'names'), {
            ...makeEntry(300, 'father'),
            transcription: `${filler}We called the baby Chance.`,
        });
        for (let i = 0; i < 4; i++) {
            docs.set(entryPath('u1', `long-${i}`), {
                ...makeEntry(310 + i, 'father'),
                summary: 'Father and work.', // a weaker match than the entry above
                transcription: `${'x'.repeat(5000)} THE END`,
            });
        }
        await syncAll('u1');

        await turn('I keep thinking about my father');

        const prompt = lastSystemInstruction();
        expect(listedTitles()).toHaveLength(5);
        expect(prompt).toContain('We called the baby Chance.'); // past the first 2,000 characters
        expect(prompt).not.toContain('THE END'); // long entries are cut short
        const words = prompt.split('\n').filter((l) => l.startsWith('  Their words: '));
        expect(words).toHaveLength(5);
        const lengths = words.map((l) => l.length - '  Their words: '.length);
        expect(Math.max(...lengths)).toBeLessThanOrEqual(RELATED_TEXT_CHARS[0] + 1);
        expect(lengths.filter((n) => n <= RELATED_TEXT_CHARS[4] + 1)).toHaveLength(2);
    });

    it('adds nothing when no entry is close enough (small talk)', async () => {
        addEntries('u1', 40, 'garden');
        await syncAll('u1');
        await turn('hello there, how are you?');
        expect(lastSystemInstruction()).toBe('BASE CONTEXT');
    });

    it('uses the last Mentor reply when the message is short', async () => {
        addEntries('u1', 35, 'work');
        addEntries('u1', 3, 'sailing', 50);
        await syncAll('u1');
        await handleMentorChat(
            {
                history: [
                    { role: 'user', text: 'I miss the lake' },
                    { role: 'model', text: 'You mentioned sailing as a teenager.' },
                ],
                message: 'Yes, tell me more',
            },
            { auth: { uid: 'u1' } } as any
        );
        expect(listedTitles()).toHaveLength(3);
        expect(listedTitles()[0]).toMatch(/^sailing entry/);
    });

    it('replies normally when the search fails', async () => {
        addEntries('u1', 40, 'father');
        await syncAll('u1');
        embedText.mockRejectedValue(new Error('quota exceeded'));
        await expect(turn('my father')).resolves.toEqual({ success: true, data: 'mentor reply' });
        expect(lastSystemInstruction()).toBe('BASE CONTEXT');

        countMode = 'fail';
        await expect(turn('my father')).resolves.toEqual({ success: true, data: 'mentor reply' });
        expect(lastSystemInstruction()).toBe('BASE CONTEXT');
    });

    it('replies without related entries when the search is too slow', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        countMode = 'hang';
        const reply = turn('my father');
        await vi.advanceTimersByTimeAsync(8000);
        await expect(reply).resolves.toEqual({ success: true, data: 'mentor reply' });
        expect(lastSystemInstruction()).toBe('BASE CONTEXT');
    });

    it('reads only the journal of the uid in the auth token', async () => {
        addEntries('u1', 40, 'father', 0, 'mine');
        addEntries('intruder', 40, 'father', 0, 'theirs');
        await syncAll('u1');
        await syncAll('intruder');
        accessed.length = 0;

        await turn('my father', 'u1', { userId: 'intruder', uid: 'intruder' });

        expect(accessed.length).toBeGreaterThan(0);
        for (const a of accessed) expect(a).toMatch(/ users\/u1\//);
        expect(listedTitles()).toHaveLength(5);

        accessed.length = 0;
        await turn('my father', null, { userId: 'u1' });
        expect(accessed).toEqual([]); // no token uid: no lookup at all
        expect(lastSystemInstruction()).toBeUndefined(); // and no context built
    });
});

// ---- Stored embeddings ---------------------------------------------------------------
describe('syncEntryMemory (called by onEntryChange)', () => {
    it('writes an embedding when an entry is analyzed, and only re-embeds on a change', async () => {
        const entry = makeEntry(1, 'garden');
        await expect(syncEntryMemory('u1', 'e1', entry, NOW)).resolves.toBe('written');
        const stored = docs.get(memoryPath('u1', 'e1'));
        expect(stored).toMatchObject({ model: DEFAULT_EMBEDDING_MODEL, dims: 256, updatedAt: NOW });
        expect(stored.embedding).toHaveLength(256);
        expect(embedText).toHaveBeenCalledWith(
            expect.objectContaining({
                taskType: 'RETRIEVAL_DOCUMENT',
                outputDimensionality: 256,
                text: expect.stringContaining('garden entry 1'),
            })
        );

        await expect(syncEntryMemory('u1', 'e1', entry, NOW)).resolves.toBe('unchanged');
        expect(embedText).toHaveBeenCalledTimes(1);

        await expect(
            syncEntryMemory('u1', 'e1', { ...entry, summary: 'New summary.' }, NOW)
        ).resolves.toBe('written');
        expect(embedText).toHaveBeenCalledTimes(2);
    });

    it('removes the memory of a deleted, failed or unreadable entry', async () => {
        await syncEntryMemory('u1', 'e1', makeEntry(1, 'garden'), NOW);
        await expect(
            syncEntryMemory('u1', 'e1', { ...makeEntry(1, 'garden'), processingStatus: 'failed' })
        ).resolves.toBe('deleted');
        expect(docs.has(memoryPath('u1', 'e1'))).toBe(false);

        await syncEntryMemory('u1', 'e2', makeEntry(2, 'garden'), NOW);
        await expect(syncEntryMemory('u1', 'e2', undefined)).resolves.toBe('deleted');
        await syncEntryMemory('u1', 'e3', makeEntry(3, 'garden'), NOW);
        await syncEntryMemory('u1', 'e3', { createdAt: 3, isEncrypted: true, cipherText: 'x' });
        expect(memoryIds('u1')).toEqual([]);
    });

    it('writes nothing for an account deleted meanwhile', async () => {
        accountExists.mockResolvedValue(false);
        await expect(syncEntryMemory('u1', 'e1', makeEntry(1, 'garden'), NOW)).resolves.toBe(
            'account-gone'
        );
        expect(docs.size).toBe(0);
    });
});

describe('backfill of existing entries during Mentor turns', () => {
    it('embeds old entries a batch per turn, skips unusable ones, then marks the check done', async () => {
        addEntries('u1', 50, 'work');
        addEntries('u1', 5, 'father', 500);
        docs.set(entryPath('u1', 'failed'), {
            ...makeEntry(900, 'father'),
            processingStatus: 'failed',
        });
        docs.set(memoryPath('u1', 'gone'), { model: DEFAULT_EMBEDDING_MODEL, textHash: 'x' });

        // Turn 1: nothing stored yet, so no related entries; 50 embeddings written.
        await turn('my father');
        expect(lastSystemInstruction()).toBe('BASE CONTEXT');
        const afterFirst = memoryIds('u1');
        expect(afterFirst).toHaveLength(50);
        expect(afterFirst).not.toContain('gone'); // memory of a missing entry removed
        expect(afterFirst).not.toContain(STATE_DOC_ID);

        // Turn 2: the remaining 5, and the state doc.
        await turn('my father');
        const afterSecond = memoryIds('u1');
        expect(afterSecond).toHaveLength(56); // 55 entries + _state
        expect(afterSecond).not.toContain('failed');
        expect(docs.get(memoryPath('u1', STATE_DOC_ID))).toMatchObject({
            model: DEFAULT_EMBEDDING_MODEL,
        });

        // Turn 3: no full read of the journal, and the old entries are found.
        accessed.length = 0;
        embedText.mockClear();
        await turn('my father');
        expect(accessed).not.toContain('list users/u1/entries');
        expect(embedText).toHaveBeenCalledTimes(1);
        expect(listedTitles()).toHaveLength(5);
        for (const t of listedTitles()) expect(t).toMatch(/^father entry 50\d$/);
    });

    it('stops a batch on embedding errors and does not mark the check done', async () => {
        addEntries('u1', 40, 'work');
        embedText.mockRejectedValue(new Error('429'));
        await expect(turn('work')).resolves.toEqual({ success: true, data: 'mentor reply' });
        expect(embedText.mock.calls.length).toBeLessThanOrEqual(10); // one concurrent group
        expect(memoryIds('u1')).toEqual([]);
    });

    it('writes nothing for an account deleted meanwhile', async () => {
        addEntries('u1', 40, 'work');
        accountExists.mockResolvedValue(false);
        await turn('work');
        expect(memoryIds('u1')).toEqual([]);
    });
});

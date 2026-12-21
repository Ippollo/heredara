/**
 * onEntryDeleted: removes a deleted entry's files from Storage. The firebase packages are
 * mocked by their resolved paths, as in accountDeletion.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const files = new Set<string>();
const existingDocs = new Set<string>();
let failPath: string | null = null;
let failRead = false;
const logError = vi.fn();

const deleteFile = vi.fn(async (path: string, options?: { ignoreNotFound?: boolean }) => {
    if (path === failPath) throw Object.assign(new Error('unavailable'), { code: 503 });
    if (!files.delete(path) && !options?.ignoreNotFound) {
        throw Object.assign(new Error('not found'), { code: 404 });
    }
});

vi.mock('../../functions/node_modules/firebase-admin/lib/esm/app/index.js', () => ({
    getApps: () => [{}],
    initializeApp: vi.fn(),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/firestore/index.js', () => ({
    getFirestore: () => ({
        doc: (path: string) => ({
            get: async () => {
                if (failRead) throw new Error('unavailable');
                return { exists: existingDocs.has(path) };
            },
        }),
    }),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/storage/index.js', () => ({
    getStorage: () => ({
        bucket: () => ({
            file: (path: string) => ({
                delete: (options?: { ignoreNotFound?: boolean }) => deleteFile(path, options),
            }),
        }),
    }),
}));
vi.mock(
    '../../functions/node_modules/firebase-functions/lib/esm/v2/providers/firestore.mjs',
    () => ({ onDocumentDeleted: (_opts: unknown, handler: unknown) => handler })
);
vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: (...args: unknown[]) => logError(...args),
    info: vi.fn(),
}));

const { onEntryDeleted, entryFilePaths } = await import('../../functions/entryFileCleanup');
const trigger = onEntryDeleted as unknown as (event: {
    params: { userId: string; entryId: string };
}) => Promise<void>;
const deleted = (userId: string, entryId: string) => trigger({ params: { userId, entryId } });

beforeEach(() => {
    files.clear();
    existingDocs.clear();
    failPath = null;
    failRead = false;
    vi.clearAllMocks();
});

describe('onEntryDeleted', () => {
    it('deletes every file of the entry and nothing else', async () => {
        const others = [
            ...entryFilePaths('u1', 'e10'), // an id that starts with the deleted one
            ...entryFilePaths('u2', 'e1'),
            'users/u1/identity/p.jpg',
            'users/u1/legacy/dedication.webm',
        ];
        for (const path of [...entryFilePaths('u1', 'e1'), ...others]) files.add(path);

        await deleted('u1', 'e1');

        expect([...files].sort()).toEqual([...others].sort());
    });

    it('is quiet about files that are not there', async () => {
        files.add('users/u1/audio/e1');
        await deleted('u1', 'e1');
        await deleted('u1', 'e1'); // the same event delivered twice

        expect(files.size).toBe(0);
        expect(logError).not.toHaveBeenCalled();
    });

    it('keeps the files when the entry exists again', async () => {
        files.add('users/u1/audio/e1');
        existingDocs.add('users/u1/entries/e1');

        await deleted('u1', 'e1');

        expect(deleteFile).not.toHaveBeenCalled();
        expect(files.size).toBe(1);
    });

    it('keeps the files when it cannot check the entry', async () => {
        failRead = true;
        await expect(deleted('u1', 'e1')).rejects.toThrow('unavailable');
        expect(deleteFile).not.toHaveBeenCalled();
    });

    it('deletes the other files and logs when one fails', async () => {
        for (const path of entryFilePaths('u1', 'e1')) files.add(path);
        failPath = 'users/u1/audio/e1';

        await deleted('u1', 'e1');

        expect([...files]).toEqual(['users/u1/audio/e1']);
        expect(logError).toHaveBeenCalledWith(expect.any(String), {
            uid: 'u1',
            entryId: 'e1',
            failed: 1,
            codes: [503],
        });
    });
});

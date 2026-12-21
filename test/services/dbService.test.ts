import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock Firebase modules BEFORE any imports
vi.mock('firebase/firestore', () => ({
    collection: vi.fn(),
    doc: vi.fn(),
    setDoc: vi.fn(),
    getDoc: vi.fn(),
    getDocFromCache: vi.fn(),
    getDocs: vi.fn(),
    deleteDoc: vi.fn(),
    updateDoc: vi.fn(),
    query: vi.fn(),
    orderBy: vi.fn(),
    onSnapshot: vi.fn(),
    deleteField: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
    ref: vi.fn(),
    uploadBytes: vi.fn(),
    getDownloadURL: vi.fn(),
    deleteObject: vi.fn(),
    getMetadata: vi.fn(),
}));

vi.mock('../../services/firebaseConfig', () => ({
    auth: {
        currentUser: { uid: 'test-user-123' },
        authStateReady: vi.fn().mockResolvedValue(undefined),
    },
    db: {},
    storage: {},
}));

vi.mock('../../services/utils/thumbnail', () => ({
    makeThumbnail: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../services/loggingService', () => ({
    logWarning: vi.fn(),
    logError: vi.fn(),
}));

import { setDoc, getDoc, getDocs, deleteDoc, doc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { logError, logWarning } from '../../services/loggingService';
import { isActivityInProgress } from '../../services/activityTracker';
import { makeThumbnail } from '../../services/utils/thumbnail';

// Import only functions that exist
import {
    saveUserProfile,
    getUserProfile,
    getCoreProfile,
    saveEntry,
    getAllEntries,
    getEntryAudio,
    getEntryImage,
    getEntryImageThumb,
    deleteEntry,
    DELETE_ACK_WAIT_MS,
    deleteEntryImage,
    saveEntryImageThumb,
    saveSecuritySettings,
    selectProfilePhoto,
    removeProfilePhoto,
    UNREADABLE_ENTRY_MESSAGE,
} from '../../services/dbService';
import { UserProfile, CoreProfile, JournalEntry, IdentityImage } from '../../types';

describe('dbService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('User Profile Operations', () => {
        describe('saveUserProfile', () => {
            it('rejects when the save fails, reporting field names only', async () => {
                vi.mocked(setDoc).mockRejectedValue(new Error('permission-denied'));
                vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);

                await expect(
                    saveUserProfile({ voiceSettings: { authorName: 'Private Name' } })
                ).rejects.toThrow('permission-denied');
                const context = vi.mocked(logError).mock.calls.at(-1)?.[1];
                expect(context).toMatchObject({ fields: ['voiceSettings'] });
                expect(JSON.stringify(context)).not.toContain('Private Name');
            });

            it('saves user profile data to Firestore', async () => {
                const mockSetDoc = vi.mocked(setDoc);
                mockSetDoc.mockResolvedValue(undefined);
                vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);

                const profileData: Partial<UserProfile> = {
                    onboardingCompleted: true,
                };

                await saveUserProfile(profileData);

                expect(doc).toHaveBeenCalled();
                expect(setDoc).toHaveBeenCalledWith(
                    expect.anything(),
                    expect.objectContaining({
                        onboardingCompleted: true,
                    }),
                    { merge: true }
                );
            });

            it('handles voice settings updates', async () => {
                const mockSetDoc = vi.mocked(setDoc);
                mockSetDoc.mockResolvedValue(undefined);
                vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);

                const profileData: Partial<UserProfile> = {
                    voiceSettings: {
                        authorName: 'Test User',
                    },
                };

                await saveUserProfile(profileData);

                expect(setDoc).toHaveBeenCalledWith(
                    expect.anything(),
                    expect.objectContaining({
                        voiceSettings: {
                            authorName: 'Test User',
                        },
                    }),
                    { merge: true }
                );
            });
        });

        describe('getUserProfile', () => {
            it('retrieves user profile from Firestore', async () => {
                const mockProfile: UserProfile = {
                    onboardingCompleted: true,
                    voiceSettings: {
                        authorName: 'Test User',
                    },
                };

                vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
                vi.mocked(getDoc).mockResolvedValue({
                    exists: () => true,
                    data: () => mockProfile,
                } as ReturnType<typeof getDoc> extends Promise<infer T> ? T : never);

                const result = await getUserProfile();

                expect(doc).toHaveBeenCalled();
                expect(getDoc).toHaveBeenCalled();
                expect(result).toEqual(mockProfile);
            });

            it('tolerates voice fields left on stored profiles by removed voice features', async () => {
                const storedProfile = {
                    onboardingCompleted: true,
                    voiceSettings: {
                        authorName: 'Test User',
                        isClonedVoiceEnabled: true,
                        useClonedVoiceForMentor: true,
                        useClonedVoiceForLegacy: true,
                        matchedVoiceName: 'Aoede',
                        elevenLabsVoiceId: 'old-voice-id',
                    },
                };

                vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
                vi.mocked(getDoc).mockResolvedValue({
                    exists: () => true,
                    data: () => storedProfile,
                } as ReturnType<typeof getDoc> extends Promise<infer T> ? T : never);

                const result = await getUserProfile();

                expect(result?.voiceSettings?.authorName).toBe('Test User');
            });

            it('returns null when profile does not exist', async () => {
                vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
                vi.mocked(getDoc).mockResolvedValue({
                    exists: () => false,
                    data: () => null,
                } as ReturnType<typeof getDoc> extends Promise<infer T> ? T : never);

                const result = await getUserProfile();

                expect(result).toBeNull();
            });

            it('returns null when Firestore error occurs', async () => {
                vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
                vi.mocked(getDoc).mockRejectedValue(new Error('Firestore error'));

                // getUserProfile catches errors and returns null
                const result = await getUserProfile();
                expect(result).toBeNull();
            });
        });
    });

    describe('Core Profile Operations', () => {
        describe('getCoreProfile', () => {
            it('retrieves core profile from Firestore', async () => {
                const mockCoreProfile: CoreProfile = {
                    lifeThemes: [{ topic: 'Family', context: 'Strong family values' }],
                    coreValues: ['honesty', 'growth'],
                    keyPeople: ['Mom', 'Dad'],
                    writingStyle: 'Thoughtful and reflective',
                    emotionalBaseline: 'Optimistic',
                    pillars: [],
                    suggestedPrompts: [],
                    connections: [],
                    values: [],
                    sentimentTrend: 'positive',
                    entryCount: 10,
                    lastAnalyzedAt: Date.now(),
                    version: 1,
                };

                vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
                vi.mocked(getDoc).mockResolvedValue({
                    exists: () => true,
                    data: () => ({ coreProfile: mockCoreProfile }),
                } as ReturnType<typeof getDoc> extends Promise<infer T> ? T : never);

                const result = await getCoreProfile();

                expect(doc).toHaveBeenCalled();
                expect(getDoc).toHaveBeenCalled();
                expect(result).toEqual(mockCoreProfile);
            });

            it('returns null when core profile does not exist', async () => {
                vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
                vi.mocked(getDoc).mockResolvedValue({
                    exists: () => false,
                    data: () => null,
                } as ReturnType<typeof getDoc> extends Promise<infer T> ? T : never);

                const result = await getCoreProfile();

                expect(result).toBeNull();
            });
        });
    });
});

describe('dbService - entry image flags', () => {
    // getEntryImage only loads an image whose hasSnapshot / hasGeneratedImage flag is
    // true, so a save that does not upload an image must not write those flags.
    const baseEntry: JournalEntry = {
        id: 'entry-1',
        createdAt: 1700000000000,
        transcription: 'text',
        title: 'Title',
        mood: 'Calm',
        tags: [],
        insights: [],
        isProcessing: false,
    };

    const savedPayload = () => {
        expect(setDoc).toHaveBeenCalledTimes(1);
        expect(vi.mocked(setDoc).mock.calls[0][2]).toEqual({ merge: true });
        return vi.mocked(setDoc).mock.calls[0][1] as Record<string, unknown>;
    };

    const imageBlob = () => new Blob(['image-bytes'], { type: 'image/jpeg' });

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
        vi.mocked(setDoc).mockResolvedValue(undefined);
        vi.mocked(uploadBytes).mockResolvedValue({} as Awaited<ReturnType<typeof uploadBytes>>);
    });

    describe('saveEntry', () => {
        it('leaves both flags out of the write when no image is uploaded', async () => {
            await saveEntry({ ...baseEntry, title: 'Edited title' });

            const payload = savedPayload();
            expect(payload).not.toHaveProperty('hasSnapshot');
            expect(payload).not.toHaveProperty('hasGeneratedImage');
            expect(payload.isEncrypted).toBe(false);
        });

        it('ignores flags held on the in-memory entry when no image is uploaded', async () => {
            await saveEntry({
                ...baseEntry,
                hasSnapshot: true,
                hasGeneratedImage: false,
                snapshotBlob: undefined,
                generatedImageBlob: undefined,
            });

            const payload = savedPayload();
            expect(payload).not.toHaveProperty('hasSnapshot');
            expect(payload).not.toHaveProperty('hasGeneratedImage');
        });

        it('never writes refinedTranscription, so a stored one is kept by the merge', async () => {
            await saveEntry({
                ...baseEntry,
                refinedTranscription: 'old stored refined text',
            } as JournalEntry);

            const payload = savedPayload();
            expect(payload).not.toHaveProperty('refinedTranscription');
            expect(vi.mocked(setDoc).mock.calls[0][2]).toEqual({ merge: true });
        });

        it('sets hasGeneratedImage and clears hasSnapshot when new art is saved', async () => {
            await saveEntry({ ...baseEntry, generatedImageBlob: imageBlob() });

            const payload = savedPayload();
            expect(payload.hasGeneratedImage).toBe(true);
            expect(payload.hasSnapshot).toBe(false);
            expect(uploadBytes).toHaveBeenCalledTimes(1);
        });

        it('sets hasSnapshot and clears hasGeneratedImage when a photo is saved', async () => {
            await saveEntry({ ...baseEntry, snapshotBlob: imageBlob() });

            const payload = savedPayload();
            expect(payload.hasSnapshot).toBe(true);
            expect(payload.hasGeneratedImage).toBe(false);
        });

        describe('thumbnails', () => {
            const thumbBlob = new Blob(['thumb'], { type: 'image/jpeg' });
            const uploadedPaths = () => vi.mocked(ref).mock.calls.map((c) => c[1]);

            beforeEach(() => {
                vi.mocked(ref).mockImplementation(
                    (_s, path) => ({ path }) as unknown as ReturnType<typeof ref>
                );
                vi.mocked(makeThumbnail).mockReset();
                vi.mocked(makeThumbnail).mockResolvedValue(thumbBlob);
            });

            afterEach(() => {
                vi.mocked(makeThumbnail).mockReset();
                vi.mocked(makeThumbnail).mockResolvedValue(null);
            });

            it('uploads the image and its thumbnail, and sets the thumb flag', async () => {
                await saveEntry({ ...baseEntry, snapshotBlob: imageBlob() });

                expect(uploadedPaths()).toContain('users/test-user-123/images/entry-1_snapshot');
                expect(uploadedPaths()).toContain(
                    'users/test-user-123/images/entry-1_snapshot_thumb'
                );
                const payload = savedPayload();
                expect(payload.thumbSnapshot).toBe(true);
                expect(payload.thumbArt).toBe(false);
            });

            it('sets thumbArt and clears thumbSnapshot when new art is saved', async () => {
                await saveEntry({ ...baseEntry, generatedImageBlob: imageBlob() });

                const payload = savedPayload();
                expect(payload.thumbArt).toBe(true);
                expect(payload.thumbSnapshot).toBe(false);
            });

            it('still saves the image, without the thumb flag, when the thumbnail fails', async () => {
                vi.mocked(makeThumbnail).mockResolvedValue(null);
                await saveEntry({ ...baseEntry, snapshotBlob: imageBlob() });

                expect(uploadedPaths()).toContain('users/test-user-123/images/entry-1_snapshot');
                expect(uploadedPaths()).not.toContain(
                    'users/test-user-123/images/entry-1_snapshot_thumb'
                );
                const payload = savedPayload();
                expect(payload.hasSnapshot).toBe(true);
                expect(payload.thumbSnapshot).toBe(false);
            });

            it('still saves the image when the thumbnail upload fails', async () => {
                vi.mocked(uploadBytes).mockImplementation(async (r) => {
                    if ((r as unknown as { path: string }).path.endsWith('_thumb')) {
                        throw new Error('quota');
                    }
                    return {} as Awaited<ReturnType<typeof uploadBytes>>;
                });
                await saveEntry({ ...baseEntry, snapshotBlob: imageBlob() });

                const payload = savedPayload();
                expect(payload.hasSnapshot).toBe(true);
                expect(payload.thumbSnapshot).toBe(false);
            });

            it('leaves the thumb flags alone on a text-only save', async () => {
                await saveEntry({ ...baseEntry, thumbSnapshot: true, thumbArt: true });

                const payload = savedPayload();
                expect(payload).not.toHaveProperty('thumbSnapshot');
                expect(payload).not.toHaveProperty('thumbArt');
                expect(uploadBytes).not.toHaveBeenCalled();
            });
        });
    });

    describe('getAllEntries', () => {
        it('rejects when the load fails, so a failure is not an empty journal', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            vi.mocked(getDocs).mockRejectedValue(
                Object.assign(new Error('unavailable'), { code: 'unavailable' })
            );
            await expect(getAllEntries()).rejects.toThrow('unavailable');
            expect(logError).toHaveBeenCalled();
            // Reported with a place and a code only, never entry content.
            expect(JSON.stringify(vi.mocked(logError).mock.calls[0][1])).not.toContain('secret');
        });

        it('returns an empty list for a journal that really is empty', async () => {
            vi.mocked(getDocs).mockResolvedValue({ docs: [] } as unknown as Awaited<
                ReturnType<typeof getDocs>
            >);
            expect(await getAllEntries()).toEqual([]);
        });

        it('keeps the image flags of a plain entry', async () => {
            vi.mocked(getDocs).mockResolvedValue({
                docs: [{ id: 'entry-1', data: () => ({ ...baseEntry, hasSnapshot: true }) }],
            } as unknown as Awaited<ReturnType<typeof getDocs>>);

            const [entry] = await getAllEntries();

            expect(entry.hasSnapshot).toBe(true);
            expect(entry.unreadable).toBeUndefined();
        });
    });
});

describe('dbService - Entry Operations (TODO)', () => {
    // These tests require more complex blob and entry mocking
    // Documented for future implementation

    it.todo('saveEntry - creates new entry with all required fields');
    it.todo('saveEntry - updates existing entry');
    it.todo('saveEntry - handles audio blob upload');

    it.todo('getAllEntries - retrieves all entries for user');
    it.todo('getAllEntries - returns empty array for new user');
    it.todo('getAllEntries - sorts entries newest first');

    it.todo('deleteEntry - removes entry document');
    it.todo('deleteEntry - removes associated audio');
    it.todo('deleteEntry - removes associated images');

    it.todo('getEntryAudio - retrieves the audio blob');
    it.todo('getEntryImage - retrieves the image blob');
});

describe('dbService - entries left encrypted by an older app version', () => {
    const entry: JournalEntry = {
        id: 'entry-9',
        createdAt: 1700000000000,
        transcription: 'secret words',
        title: 'Title',
        mood: 'Calm',
        tags: ['a'],
        insights: [],
        isProcessing: false,
    };
    const snap = (data: Record<string, unknown> | undefined) =>
        ({
            exists: () => data !== undefined,
            data: () => data,
        }) as unknown as Awaited<ReturnType<typeof getDoc>>;
    const encryptedDoc = {
        id: 'enc-1',
        createdAt: 1600000000000,
        duration: 12,
        isProcessing: false,
        isEncrypted: true,
        iv: 'meta-iv',
        cipherText: 'cipher',
        hasGeneratedImage: true,
        artIv: 'blob-iv',
        audioIv: 'audio-iv',
    };
    const mockDocs = (docs: Record<string, unknown>[]) =>
        vi.mocked(getDocs).mockResolvedValue({
            docs: docs.map((data) => ({ id: data.id, data: () => data })),
        } as unknown as Awaited<ReturnType<typeof getDocs>>);

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
        vi.mocked(setDoc).mockResolvedValue(undefined);
        vi.mocked(uploadBytes).mockResolvedValue({} as Awaited<ReturnType<typeof uploadBytes>>);
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.mocked(console.error).mockRestore();
    });

    // Runs first: the report is once per module load.
    it('reports encrypted documents once per session, with a count and no content', async () => {
        mockDocs([encryptedDoc, { ...encryptedDoc, id: 'enc-2' }]);
        await getAllEntries();
        await getAllEntries();

        expect(logWarning).toHaveBeenCalledTimes(1);
        expect(vi.mocked(logWarning).mock.calls[0][1]).toEqual({ unreadableCount: 2 });
    });

    it('shows an encrypted document as an unreadable placeholder, never its ciphertext', async () => {
        mockDocs([{ ...entry, id: 'plain-1', createdAt: 1700000000000 }, encryptedDoc]);

        const entries = await getAllEntries();

        expect(entries.map((e) => e.id)).toEqual(['plain-1', 'enc-1']);
        const unreadable = entries[1];
        expect(unreadable.unreadable).toBe(true);
        expect(unreadable.summary).toBe(UNREADABLE_ENTRY_MESSAGE);
        expect(unreadable.createdAt).toBe(1600000000000);
        expect(unreadable.transcription).toBe('');
        // No image flag, so the card never asks Storage for the encrypted file.
        expect(unreadable.hasGeneratedImage).toBeUndefined();
        expect(JSON.stringify(unreadable)).not.toContain('cipher');
        expect(entries[0].unreadable).toBeUndefined();
    });

    it('treats leftover cipherText as encrypted even if isEncrypted is false', async () => {
        mockDocs([{ ...encryptedDoc, isEncrypted: false }]);
        const [e] = await getAllEntries();
        expect(e.unreadable).toBe(true);
    });

    it('refuses to save an unreadable entry, before any upload or write', async () => {
        mockDocs([encryptedDoc]);
        const [unreadable] = await getAllEntries();

        await expect(
            saveEntry({ ...unreadable, audioBlob: new Blob(['a'], { type: 'audio/webm' }) })
        ).rejects.toThrow(/passcode encryption/);
        expect(uploadBytes).not.toHaveBeenCalled();
        expect(setDoc).not.toHaveBeenCalled();
    });

    it('never writes or clears encryption fields on a normal save, with no extra read', async () => {
        const audio = new Blob(['audio-bytes'], { type: 'audio/webm' });
        await saveEntry({
            ...entry,
            audioBlob: audio,
            duration: 3,
            // Fields an older document could carry onto the in-memory entry.
            ...({ iv: null, cipherText: null, audioIv: null, artIv: 'x' } as object),
        } as JournalEntry);

        // The original blob is uploaded as is.
        expect(vi.mocked(uploadBytes).mock.calls[0][1]).toBe(audio);
        const payload = vi.mocked(setDoc).mock.calls[0][1] as Record<string, unknown>;
        expect(payload.transcription).toBe('secret words');
        expect(payload.isEncrypted).toBe(false);
        for (const field of ['iv', 'cipherText', 'audioIv', 'snapshotIv', 'artIv', 'unreadable']) {
            expect(payload).not.toHaveProperty(field);
        }
        expect(getDoc).not.toHaveBeenCalled();
    });

    it('counts as activity for the auto-lock while the save runs', async () => {
        let finishWrite: () => void = () => {};
        vi.mocked(setDoc).mockReturnValue(
            new Promise<void>((resolve) => (finishWrite = resolve)) as never
        );
        const saving = saveEntry(entry);
        await vi.waitFor(() => expect(setDoc).toHaveBeenCalled());
        expect(isActivityInProgress()).toBe(true);
        finishWrite();
        await saving;
        expect(isActivityInProgress()).toBe(false);
    });

    describe('media of an encrypted document is not served', () => {
        beforeEach(() => {
            vi.mocked(getDownloadURL).mockResolvedValue('https://example.test/file');
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['bytes']) })
            );
        });
        afterEach(() => {
            vi.unstubAllGlobals();
        });

        it('plays the audio of a plain entry', async () => {
            vi.mocked(getDoc).mockResolvedValue(snap({ isEncrypted: false, duration: 3 }));
            expect(await getEntryAudio('entry-9')).toBeDefined();
        });

        it.each([
            ['an encrypted document', { isEncrypted: true, audioIv: 'aa' }],
            ['a leftover audio IV', { isEncrypted: false, audioIv: 'aa' }],
        ])('returns no audio (not ciphertext) for %s', async (_label, data) => {
            vi.mocked(getDoc).mockResolvedValue(snap(data));
            expect(await getEntryAudio('entry-9')).toBeUndefined();
            expect(fetch).not.toHaveBeenCalled();
        });

        it('rejects (not "no audio") when the audio download answers with an error', async () => {
            vi.mocked(getDoc).mockResolvedValue(snap({ isEncrypted: false, duration: 3 }));
            vi.mocked(fetch).mockResolvedValue({ ok: false, status: 503 } as Response);
            await expect(getEntryAudio('entry-9')).rejects.toThrow(/HTTP 503/);
        });

        it('rejects when the image download answers with an error page', async () => {
            vi.mocked(getDoc).mockResolvedValue(snap({ hasGeneratedImage: true }));
            vi.mocked(fetch).mockResolvedValue({ ok: false, status: 403 } as Response);
            await expect(getEntryImage('entry-9', 'art')).rejects.toThrow(/HTTP 403/);
        });

        it('still returns no image for a file that does not exist', async () => {
            vi.mocked(getDoc).mockResolvedValue(snap({ hasGeneratedImage: true }));
            vi.mocked(getDownloadURL).mockRejectedValue({ code: 'storage/object-not-found' });
            expect(await getEntryImage('entry-9', 'art')).toBeUndefined();
        });

        it('returns no image for a leftover image IV', async () => {
            vi.mocked(getDoc).mockResolvedValue(snap({ hasGeneratedImage: true, artIv: 'aa' }));
            expect(await getEntryImage('entry-9', 'art')).toBeUndefined();
            expect(fetch).not.toHaveBeenCalled();
        });
    });
});

describe('dbService - saveSecuritySettings', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
    });

    it('merges the salt and validator into the user document', async () => {
        vi.mocked(setDoc).mockResolvedValue(undefined);
        await saveSecuritySettings({ salt: 's', validator: 'v' });
        expect(setDoc).toHaveBeenCalledWith(
            expect.anything(),
            { security: { salt: 's', validator: 'v' } },
            { merge: true }
        );
    });

    it('throws when the write fails (unlike saveUserProfile)', async () => {
        vi.mocked(setDoc).mockRejectedValue(new Error('permission-denied'));
        await expect(saveSecuritySettings({ salt: 's', validator: 'v' })).rejects.toThrow(
            'permission-denied'
        );
    });
});

describe('dbService - the one profile photo', () => {
    const photo = (
        id: string,
        expression: IdentityImage['expression'],
        createdAt: number
    ): IdentityImage => ({ id, expression, storagePath: `users/u/identity/${id}.jpg`, createdAt });

    describe('selectProfilePhoto', () => {
        it('returns nothing when there are no photos', () => {
            expect(selectProfilePhoto([])).toBeUndefined();
        });

        it('prefers the neutral photo over newer photos of other expressions', () => {
            const images = [
                photo('a-joyful', 'joyful', 300),
                photo('b-neutral', 'neutral', 100),
                photo('c-serious', 'serious', 400),
                photo('d-thoughtful', 'thoughtful', 200),
            ];
            expect(selectProfilePhoto(images)?.id).toBe('b-neutral');
        });

        it('takes the newest neutral photo when there are several', () => {
            const images = [photo('old', 'neutral', 100), photo('new', 'neutral', 500)];
            expect(selectProfilePhoto(images)?.id).toBe('new');
        });

        it('takes the most recently added photo when none is neutral', () => {
            const images = [
                photo('a', 'joyful', 100),
                photo('b', 'serious', 300),
                photo('c', 'thoughtful', 200),
            ];
            expect(selectProfilePhoto(images)?.id).toBe('b');
        });

        it('does not depend on the order the photos come back in', () => {
            const images = [
                photo('a', 'joyful', 100),
                photo('b', 'serious', 300),
                photo('c', 'thoughtful', 200),
            ];
            expect(selectProfilePhoto([...images].reverse())?.id).toBe('b');
        });

        it('breaks a timestamp tie on the id', () => {
            const images = [photo('a', 'joyful', 100), photo('b', 'serious', 100)];
            expect(selectProfilePhoto(images)?.id).toBe('b');
            expect(selectProfilePhoto([...images].reverse())?.id).toBe('b');
        });

        it('ignores photos from before the photo was removed', () => {
            const images = [photo('a', 'neutral', 100), photo('b', 'joyful', 200)];
            expect(selectProfilePhoto(images, 200)).toBeUndefined();
            expect(selectProfilePhoto([...images, photo('c', 'joyful', 300)], 200)?.id).toBe('c');
        });
    });

    describe('removeProfilePhoto', () => {
        it('deletes only the photo in use and records the removal time', async () => {
            const images = [
                photo('a-joyful', 'joyful', 100),
                photo('b-neutral', 'neutral', 200),
                photo('c-serious', 'serious', 300),
            ];
            vi.mocked(doc).mockImplementation(
                (_db: unknown, ...path: string[]) => ({ path: path.join('/') }) as never
            );
            vi.mocked(getDocs).mockResolvedValue({
                docs: images.map((img) => ({ data: () => img })),
            } as unknown as Awaited<ReturnType<typeof getDocs>>);
            // First the profile document (no removal yet), then the photo's own document
            vi.mocked(getDoc)
                .mockResolvedValueOnce({ exists: () => false } as never)
                .mockResolvedValueOnce({ exists: () => true, data: () => images[1] } as never);
            vi.mocked(setDoc).mockResolvedValue(undefined);
            vi.mocked(deleteDoc).mockResolvedValue(undefined);
            vi.mocked(deleteObject).mockResolvedValue(undefined);

            await removeProfilePhoto();

            expect(setDoc).toHaveBeenCalledWith(
                { path: 'users/test-user-123' },
                { profilePhotoRemovedAt: expect.any(Number) },
                { merge: true }
            );
            expect(deleteDoc).toHaveBeenCalledTimes(1);
            expect(deleteDoc).toHaveBeenCalledWith({
                path: 'users/test-user-123/identityImages/b-neutral',
            });
            expect(deleteObject).toHaveBeenCalledTimes(1);
        });
    });
});

describe('dbService - deleteEntry', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
        vi.mocked(deleteDoc).mockResolvedValue(undefined);
        vi.mocked(deleteObject).mockResolvedValue(undefined);
        vi.mocked(getDocs).mockResolvedValue({ empty: false } as unknown as Awaited<
            ReturnType<typeof getDocs>
        >);
    });

    it('deletes the audio file even when the entry has no duration or audio input type', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => true,
            data: () => ({ id: 'e1', inputType: 'text' }),
        } as unknown as Awaited<ReturnType<typeof getDoc>>);

        await deleteEntry('e1');

        const paths = vi.mocked(ref).mock.calls.map((c) => c[1]);
        expect(paths).toContain('users/test-user-123/audio/e1');
    });

    it('does not wait for the media files to be removed', async () => {
        vi.mocked(deleteObject).mockReturnValue(new Promise(() => {}));

        await expect(deleteEntry('e1')).resolves.toBeUndefined();
        expect(deleteDoc).toHaveBeenCalledTimes(1);
    });

    it('stops waiting when the server does not confirm, and keeps the media until it does', async () => {
        vi.useFakeTimers();
        try {
            let confirm = () => {};
            vi.mocked(deleteDoc).mockReturnValue(
                new Promise<void>((resolve) => {
                    confirm = resolve;
                })
            );
            let done = false;
            const result = deleteEntry('e1').then(() => {
                done = true;
            });

            await vi.advanceTimersByTimeAsync(DELETE_ACK_WAIT_MS - 1);
            expect(done).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            await result;
            expect(deleteObject).not.toHaveBeenCalled();

            confirm();
            await vi.advanceTimersByTimeAsync(0);
            expect(deleteObject).toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('throws and keeps the media when the server refuses the delete', async () => {
        vi.mocked(deleteDoc).mockRejectedValue(new Error('permission-denied'));

        await expect(deleteEntry('e1')).rejects.toThrow('permission-denied');
        expect(deleteObject).not.toHaveBeenCalled();
    });

    it('ignores a missing audio file', async () => {
        vi.mocked(getDoc).mockResolvedValue({
            exists: () => true,
            data: () => ({ id: 'e1' }),
        } as unknown as Awaited<ReturnType<typeof getDoc>>);
        vi.mocked(deleteObject).mockRejectedValue({ code: 'storage/object-not-found' });

        await expect(deleteEntry('e1')).resolves.toBeUndefined();
    });
});

describe('dbService - thumbnails', () => {
    const entryDoc = (data: Record<string, unknown>) =>
        ({ exists: () => true, data: () => data }) as unknown as Awaited<ReturnType<typeof getDoc>>;
    const paths = () => vi.mocked(ref).mock.calls.map((c) => c[1]);

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(doc).mockReturnValue({} as ReturnType<typeof doc>);
        vi.mocked(setDoc).mockResolvedValue(undefined);
        vi.mocked(deleteDoc).mockResolvedValue(undefined);
        vi.mocked(deleteObject).mockResolvedValue(undefined);
        vi.mocked(uploadBytes).mockResolvedValue({} as Awaited<ReturnType<typeof uploadBytes>>);
        vi.mocked(getDocs).mockResolvedValue({ empty: false } as unknown as Awaited<
            ReturnType<typeof getDocs>
        >);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('deleteEntry deletes the thumbnails and ignores a missing one', async () => {
        vi.mocked(getDoc).mockResolvedValue(entryDoc({ id: 'e1', hasSnapshot: true }));
        vi.mocked(deleteObject).mockRejectedValue({ code: 'storage/object-not-found' });

        await expect(deleteEntry('e1')).resolves.toBeUndefined();
        expect(paths()).toContain('users/test-user-123/images/e1_snapshot_thumb');
        expect(paths()).toContain('users/test-user-123/images/e1_art_thumb');
    });

    it('deleteEntryImage deletes that thumbnail and clears both flags', async () => {
        await deleteEntryImage('e1', 'art');

        expect(paths()).toContain('users/test-user-123/images/e1_art');
        expect(paths()).toContain('users/test-user-123/images/e1_art_thumb');
        expect(vi.mocked(setDoc).mock.calls[0][1]).toEqual({
            hasGeneratedImage: false,
            thumbArt: false,
        });
    });

    it('getEntryImageThumb loads the thumbnail only when its flag is true', async () => {
        vi.mocked(getDownloadURL).mockResolvedValue('https://example.test/t');
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['t']) })
        );
        vi.mocked(getDoc).mockResolvedValue(entryDoc({ hasSnapshot: true, thumbSnapshot: false }));
        expect(await getEntryImageThumb('e1', 'snapshot')).toBeUndefined();
        expect(getDownloadURL).not.toHaveBeenCalled();

        vi.mocked(getDoc).mockResolvedValue(entryDoc({ hasSnapshot: true, thumbSnapshot: true }));
        expect(await getEntryImageThumb('e1', 'snapshot')).toBeInstanceOf(Blob);
        expect(paths()).toContain('users/test-user-123/images/e1_snapshot_thumb');

        vi.mocked(getDoc).mockResolvedValue(
            entryDoc({ hasSnapshot: true, thumbSnapshot: true, snapshotIv: 'x' })
        );
        vi.mocked(getDownloadURL).mockClear();
        expect(await getEntryImageThumb('e1', 'snapshot')).toBeUndefined();
        expect(getDownloadURL).not.toHaveBeenCalled();
    });

    it('saveEntryImageThumb uploads and sets the flag, only for an image without a thumb', async () => {
        const thumb = new Blob(['t']);
        vi.mocked(getDoc).mockResolvedValue(entryDoc({ hasSnapshot: true }));
        expect(await saveEntryImageThumb('e1', 'snapshot', thumb)).toBe(true);
        expect(uploadBytes).toHaveBeenCalledTimes(1);
        expect(vi.mocked(setDoc).mock.calls[0][1]).toEqual({ thumbSnapshot: true });

        vi.clearAllMocks();
        vi.mocked(getDoc).mockResolvedValue(entryDoc({ hasSnapshot: true, thumbSnapshot: true }));
        expect(await saveEntryImageThumb('e1', 'snapshot', thumb)).toBe(false);
        vi.mocked(getDoc).mockResolvedValue(entryDoc({ hasSnapshot: false }));
        expect(await saveEntryImageThumb('e1', 'snapshot', thumb)).toBe(false);
        expect(uploadBytes).not.toHaveBeenCalled();
        expect(setDoc).not.toHaveBeenCalled();
    });
});

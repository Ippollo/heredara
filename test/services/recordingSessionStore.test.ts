import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// dbService is used to check that a successful save clears the backup.
vi.mock('firebase/firestore', () => ({
    collection: vi.fn(),
    doc: vi.fn(),
    setDoc: vi.fn(),
    getDoc: vi.fn(),
    getDocs: vi.fn(),
    deleteDoc: vi.fn(),
    query: vi.fn(),
    orderBy: vi.fn(),
    onSnapshot: vi.fn(),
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
        currentUser: { uid: 'user-a' },
        authStateReady: vi.fn().mockResolvedValue(undefined),
    },
    db: {},
    storage: {},
}));
vi.mock('../../services/loggingService', () => ({ logWarning: vi.fn() }));

import { setDoc } from 'firebase/firestore';
import { uploadBytes } from 'firebase/storage';
import { saveEntry } from '../../services/dbService';
import {
    appendSessionChunk,
    beginSession,
    createMemoryBackend,
    deleteAllSessionsForUser,
    deleteRecordingSession,
    expectEntrySave,
    findRecoverableSessions,
    getTabId,
    handleAudioSaved,
    loadSessionRecording,
    markSessionAbandoned,
    onRecoverableChange,
    recordEntryIdForBlob,
    resetTabIdCache,
    setRecordingSessionBackend,
    touchSession,
    HEARTBEAT_FRESH_MS,
    RECORDING_BACKUP_MAX_AGE_MS,
    markSessionOffered,
    updateSessionDuration,
    type RecordingSessionBackend,
} from '../../services/recordingSessionStore';
import type { JournalEntry } from '../../types';

const chunk = (text: string) => new Blob([text], { type: 'audio/webm' });

const blobText = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer());

/** A session recorded and then left behind (as after a reload). */
async function leftOverSession(id: string, uid: string, parts: string[], startedAt = 1000) {
    await beginSession({ id, uid, mimeType: 'audio/webm;codecs=opus', startedAt });
    for (let i = 0; i < parts.length; i++) {
        await appendSessionChunk(id, i, chunk(parts[i]), (i + 1) * 1000);
    }
    markSessionAbandoned(id);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('recordingSessionStore', () => {
    let backend: RecordingSessionBackend;

    beforeEach(() => {
        backend = createMemoryBackend();
        setRecordingSessionBackend(backend);
    });

    afterEach(() => {
        setRecordingSessionBackend(undefined);
        vi.clearAllMocks();
    });

    it('stores chunks with the session metadata and reassembles them in order', async () => {
        await beginSession({
            id: 's1',
            uid: 'user-a',
            mimeType: 'audio/mp4',
            startedAt: 1234,
            promptText: 'Your first home',
        });
        // Out-of-order arrival still reassembles by sequence number.
        await appendSessionChunk('s1', 1, chunk('BBB'), 2000);
        await appendSessionChunk('s1', 0, chunk('AA'), 1000);
        await appendSessionChunk('s1', 2, chunk('C'), 3000);

        const loaded = await loadSessionRecording('s1');
        expect(loaded).not.toBeNull();
        expect(loaded!.blob.type).toBe('audio/mp4');
        expect(await blobText(loaded!.blob)).toBe('AABBBC');
        expect(loaded!.session).toMatchObject({
            uid: 'user-a',
            startedAt: 1234,
            durationMs: 3000,
            chunkCount: 3,
            bytes: 6,
            promptText: 'Your first home',
        });
    });

    it("deleteAllSessionsForUser removes that user's sessions, live or not, and no others", async () => {
        await leftOverSession('old', 'user-a', ['a']);
        await beginSession({ id: 'live', uid: 'user-a', mimeType: 'audio/webm', startedAt: 2 });
        await appendSessionChunk('live', 0, chunk('b'), 1000);
        await leftOverSession('theirs', 'user-b', ['c']);

        await deleteAllSessionsForUser('user-a');

        expect(await backend.getSession('old')).toBeNull();
        expect(await backend.getSession('live')).toBeNull();
        expect(await backend.getSession('theirs')).not.toBeNull();
    });

    it('keeps the longest duration and accepts a duration update on pause', async () => {
        await beginSession({ id: 's1', uid: 'user-a', mimeType: 'audio/webm', startedAt: 1 });
        await appendSessionChunk('s1', 0, chunk('a'), 5000);
        await appendSessionChunk('s1', 1, chunk('b'), 4000);
        expect((await backend.getSession('s1'))!.durationMs).toBe(5000);
        await updateSessionDuration('s1', 5600);
        expect((await backend.getSession('s1'))!.durationMs).toBe(5600);
    });

    it('offers a left-over session only to the user who recorded it', async () => {
        await leftOverSession('s1', 'user-a', ['a']);
        await leftOverSession('s2', 'user-b', ['b']);

        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['s1']);
        expect((await findRecoverableSessions('user-b')).map((s) => s.id)).toEqual(['s2']);
        expect(await findRecoverableSessions('user-c')).toEqual([]);
        expect(await findRecoverableSessions('')).toEqual([]);
    });

    it('does not offer a session this tab is still recording', async () => {
        await beginSession({ id: 'live', uid: 'user-a', mimeType: 'audio/webm', startedAt: 1 });
        await appendSessionChunk('live', 0, chunk('a'), 1000);
        expect(await findRecoverableSessions('user-a')).toEqual([]);

        markSessionAbandoned('live');
        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['live']);
    });

    it('lists newest first and removes sessions that never got a chunk', async () => {
        await leftOverSession('old', 'user-a', ['a'], 1000);
        await leftOverSession('new', 'user-a', ['b'], 5000);
        await leftOverSession('empty', 'user-a', [], 9000);

        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['new', 'old']);
        expect(await backend.getSession('empty')).toBeNull();
    });

    it('ignores chunks that arrive after the session was deleted', async () => {
        await beginSession({ id: 's1', uid: 'user-a', mimeType: 'audio/webm', startedAt: 1 });
        await deleteRecordingSession('s1');
        expect(await appendSessionChunk('s1', 0, chunk('late'), 1000)).toBe(false);
        expect(await backend.getChunks('s1')).toEqual([]);
        expect(await loadSessionRecording('s1')).toBeNull();
    });

    it('clears the session once its blob is saved, and only that one', async () => {
        await leftOverSession('s1', 'user-a', ['a']);
        await leftOverSession('s2', 'user-a', ['b']);
        const blob = (await loadSessionRecording('s1'))!.blob;
        expectEntrySave(blob, 's1');

        // Pending save: not offered again in this tab.
        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['s2']);

        handleAudioSaved(new Blob(['other'])); // unrelated audio: no effect
        handleAudioSaved(blob);
        await flush();
        expect(await backend.getSession('s1')).toBeNull();
        expect(await backend.getSession('s2')).not.toBeNull();
    });

    it('notifies listeners when a session is abandoned', async () => {
        const listener = vi.fn();
        const unsubscribe = onRecoverableChange(listener);
        markSessionAbandoned('x');
        expect(listener).toHaveBeenCalledTimes(1);
        unsubscribe();
        markSessionAbandoned('x');
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it('does nothing, without throwing, when no storage is available', async () => {
        setRecordingSessionBackend(null);
        expect(
            await beginSession({ id: 's', uid: 'user-a', mimeType: 'audio/webm', startedAt: 1 })
        ).toBe(false);
        expect(await appendSessionChunk('s', 0, chunk('a'), 1)).toBe(false);
        expect(await findRecoverableSessions('user-a')).toEqual([]);
        expect(await loadSessionRecording('s')).toBeNull();
        await expect(deleteRecordingSession('s')).resolves.toBeUndefined();
    });

    describe('recordEntryIdForBlob', () => {
        it('stores the entry id on the session linked to the blob', async () => {
            await leftOverSession('s1', 'user-a', ['a']);
            const blob = (await loadSessionRecording('s1'))!.blob;
            expectEntrySave(blob, 's1');

            await recordEntryIdForBlob(blob, 'entry-9');
            expect((await backend.getSession('s1'))?.entryId).toBe('entry-9');
        });

        it('does nothing for a blob with no session', async () => {
            await expect(recordEntryIdForBlob(chunk('x'), 'entry-9')).resolves.toBeUndefined();
        });

        it('does not throw when the backend fails', async () => {
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            await leftOverSession('s1', 'user-a', ['a']);
            const blob = (await loadSessionRecording('s1'))!.blob;
            expectEntrySave(blob, 's1');
            vi.spyOn(backend, 'updateSession').mockRejectedValue(new Error('idb down'));

            await expect(recordEntryIdForBlob(blob, 'entry-9')).resolves.toBeUndefined();
        });
    });

    describe('with dbService.saveEntry', () => {
        const entryFor = (audioBlob: Blob): JournalEntry => ({
            id: 'entry-1',
            createdAt: Date.now(),
            duration: 42,
            transcription: 'Transcribing...',
            title: 'Analyzing...',
            mood: '...',
            tags: [],
            insights: [],
            isProcessing: true,
            inputType: 'audio',
            audioBlob,
        });

        it('clears the backup after the entry is saved', async () => {
            vi.mocked(uploadBytes).mockResolvedValue({} as never);
            vi.mocked(setDoc).mockResolvedValue(undefined);
            await leftOverSession('s1', 'user-a', ['a', 'b']);
            const blob = (await loadSessionRecording('s1'))!.blob;
            expectEntrySave(blob, 's1');

            await saveEntry(entryFor(blob));
            await flush();
            expect(await backend.getSession('s1')).toBeNull();
        });

        it('keeps the backup when the save fails', async () => {
            vi.mocked(uploadBytes).mockRejectedValue(new Error('network down'));
            vi.spyOn(console, 'error').mockImplementation(() => {});
            await leftOverSession('s1', 'user-a', ['a', 'b']);
            const blob = (await loadSessionRecording('s1'))!.blob;
            expectEntrySave(blob, 's1');

            await expect(saveEntry(entryFor(blob))).rejects.toThrow('network down');
            await flush();
            expect(await backend.getSession('s1')).not.toBeNull();
            // Offered again on the next open (new page load: nothing is live).
            setRecordingSessionBackend(backend);
            expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['s1']);
        });

        it('keeps the backup when only the Firestore write fails', async () => {
            vi.mocked(uploadBytes).mockResolvedValue({} as never);
            vi.mocked(setDoc).mockRejectedValue(new Error('permission denied'));
            vi.spyOn(console, 'error').mockImplementation(() => {});
            await leftOverSession('s1', 'user-a', ['a']);
            const blob = (await loadSessionRecording('s1'))!.blob;
            expectEntrySave(blob, 's1');

            await expect(saveEntry(entryFor(blob))).rejects.toThrow();
            await flush();
            expect(await backend.getSession('s1')).not.toBeNull();
        });
    });
});

describe('recordingSessionStore heartbeat', () => {
    let backend: RecordingSessionBackend;

    beforeEach(() => {
        backend = createMemoryBackend();
        setRecordingSessionBackend(backend);
    });

    afterEach(() => {
        setRecordingSessionBackend(undefined);
        vi.useRealTimers();
    });

    const otherTabSession = async (id: string) => {
        // Created by another tab: not in this tab's live set.
        await beginSession({ id, uid: 'user-a', mimeType: 'audio/webm', startedAt: 1 });
        await appendSessionChunk(id, 0, chunk('x'), 1000);
        markSessionAbandoned(id); // forget it locally, as a different tab would never have it
        await flush();
    };

    it('does not offer a session another tab is still recording', async () => {
        await otherTabSession('live');
        await touchSession('live');
        await backend.updateSession('live', { ownerTabId: 'other-tab' });

        expect(await findRecoverableSessions('user-a')).toEqual([]);
    });

    it('offers it once the heartbeat is stale', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        await otherTabSession('stale');
        await touchSession('stale');
        await backend.updateSession('stale', { ownerTabId: 'other-tab' });

        vi.setSystemTime(Date.now() + HEARTBEAT_FRESH_MS + 1000);
        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['stale']);
    });

    it('offers an abandoned session at once, whatever its last heartbeat', async () => {
        await beginSession({ id: 'gone', uid: 'user-a', mimeType: 'audio/webm', startedAt: 1 });
        await appendSessionChunk('gone', 0, chunk('x'), 1000);
        await touchSession('gone');
        markSessionAbandoned('gone');
        await flush();

        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['gone']);
    });

    it('offers at once a session this tab owned, after a reload', async () => {
        await otherTabSession('mine');
        await touchSession('mine');
        const id = getTabId();
        expect((await backend.getSession('mine'))?.ownerTabId).toBe(id);

        resetTabIdCache(); // a reload: fresh module state, same sessionStorage
        expect(getTabId()).toBe(id);
        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['mine']);
    });

    it('does not offer a fresh session owned by another tab', async () => {
        await otherTabSession('theirs');
        await touchSession('theirs');
        await backend.updateSession('theirs', { ownerTabId: 'someone-else' });

        expect(await findRecoverableSessions('user-a')).toEqual([]);
    });

    it('never offers a session that is live in this page', async () => {
        await beginSession({
            id: 'recording',
            uid: 'user-a',
            mimeType: 'audio/webm',
            startedAt: 1,
        });
        await appendSessionChunk('recording', 0, chunk('x'), 1000);
        await touchSession('recording');

        expect(await findRecoverableSessions('user-a')).toEqual([]);
    });

    it('treats a session without an owner id by its heartbeat alone', async () => {
        await otherTabSession('old');
        await backend.updateSession('old', { heartbeatAt: Date.now() });

        expect(await findRecoverableSessions('user-a')).toEqual([]);
    });

    it('keeps recording when sessionStorage throws', async () => {
        const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        try {
            resetTabIdCache();
            await beginSession({ id: 'ss', uid: 'user-a', mimeType: 'audio/webm', startedAt: 1 });
            await appendSessionChunk('ss', 0, chunk('x'), 1000);
            await expect(touchSession('ss')).resolves.toBeUndefined();
            expect((await backend.getSession('ss'))?.ownerTabId).toBeTruthy();
        } finally {
            getItem.mockRestore();
            setItem.mockRestore();
            resetTabIdCache();
        }
    });
});

describe('recordingSessionStore expiry', () => {
    let backend: RecordingSessionBackend;
    const DAY = 24 * 60 * 60 * 1000;

    beforeEach(() => {
        backend = createMemoryBackend();
        setRecordingSessionBackend(backend);
    });

    afterEach(() => {
        setRecordingSessionBackend(undefined);
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    /** A stored session with chunks, left behind (not live in this page). */
    const stored = async (id: string, patch = {}) => {
        await leftOverSession(id, 'user-a', ['x']);
        await flush();
        await backend.updateSession(id, patch);
    };

    it('deletes a session offered 8 days ago, with its chunks, and does not offer it', async () => {
        await stored('old', { offeredAt: Date.now() - 8 * DAY });
        expect(await findRecoverableSessions('user-a')).toEqual([]);
        expect(await backend.getSession('old')).toBeNull();
        expect(await backend.getChunks('old')).toEqual([]);
    });

    it('offers a session offered 6 days ago', async () => {
        await stored('recent', { offeredAt: Date.now() - 6 * DAY });
        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['recent']);
        expect(await backend.getSession('recent')).not.toBeNull();
    });

    it('offers a 30-day-old session that was never offered, then marks it offered', async () => {
        await stored('unseen', {
            updatedAt: Date.now() - 30 * DAY,
            startedAt: Date.now() - 30 * DAY,
        });
        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['unseen']);
        expect((await backend.getSession('unseen'))?.offeredAt).toBeUndefined();
        await markSessionOffered('unseen');
        expect((await backend.getSession('unseen'))?.offeredAt).toBeGreaterThan(0);
    });

    it('sets offeredAt once; a second offer does not move it', async () => {
        await stored('once');
        await markSessionOffered('once');
        const first = (await backend.getSession('once'))?.offeredAt;
        expect(first).toBeGreaterThan(0);
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(Date.now() + DAY);
        await markSessionOffered('once');
        expect((await backend.getSession('once'))?.offeredAt).toBe(first);
    });

    it('does not throw from markSessionOffered when the backend fails', async () => {
        await stored('x');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(backend, 'updateSession').mockRejectedValue(new Error('idb down'));
        await expect(markSessionOffered('x')).resolves.toBeUndefined();
    });

    it('does not delete an old offered session that is live in this page', async () => {
        await beginSession({ id: 'live', uid: 'user-a', mimeType: 'audio/webm', startedAt: 1 });
        await appendSessionChunk('live', 0, chunk('x'), 1000);
        await backend.updateSession('live', { offeredAt: Date.now() - 8 * DAY });
        expect(await findRecoverableSessions('user-a')).toEqual([]);
        expect(await backend.getSession('live')).not.toBeNull();
    });

    it('does not delete an old offered session with a fresh heartbeat from another tab', async () => {
        await stored('theirs', {
            offeredAt: Date.now() - 8 * DAY,
            heartbeatAt: Date.now(),
            ownerTabId: 'other-tab',
        });
        expect(await findRecoverableSessions('user-a')).toEqual([]);
        expect(await backend.getSession('theirs')).not.toBeNull();
    });

    it('still offers other sessions when cleanup fails', async () => {
        await stored('old', { offeredAt: Date.now() - (RECORDING_BACKUP_MAX_AGE_MS + DAY) });
        await stored('recent');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(backend, 'deleteSession').mockRejectedValue(new Error('idb down'));
        expect((await findRecoverableSessions('user-a')).map((s) => s.id)).toEqual(['recent']);
        expect(warn).toHaveBeenCalled();
    });
});

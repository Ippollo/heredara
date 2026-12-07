/**
 * recordingSessionStore - Keeps a recording in progress safe in IndexedDB.
 *
 * The main recorder appends each MediaRecorder timeslice chunk here as it arrives,
 * so a tab close, refresh or browser crash loses at most the last chunk. A session
 * is deleted once the entry made from it is saved (see handleAudioSaved, called by
 * dbService.saveEntry) or when the user discards it. Anything left over is offered
 * back to the same user on the next open (useRecordingRecovery).
 *
 * Chunks are stored as ArrayBuffers, not Blobs: older Safari versions could not
 * store Blobs in IndexedDB reliably, and ArrayBuffers work everywhere.
 *
 * The storage layer is injectable (setRecordingSessionBackend) so the logic can be
 * tested without IndexedDB.
 */

export interface RecordingSession {
    id: string;
    /** Firebase uid of the user who recorded it. Sessions are only offered to that user. */
    uid: string;
    mimeType: string;
    startedAt: number;
    /** Recorded time excluding pauses, in milliseconds. */
    durationMs: number;
    updatedAt: number;
    chunkCount: number;
    bytes: number;
    promptText?: string;
    /**
     * Id of the entry the save of this session created (see recordEntryIdForBlob).
     * Recovery uses it to tell whether that entry already reached the database.
     * Missing on sessions that were never saved, and on sessions stored by older versions.
     */
    entryId?: string;
    /**
     * Last time a tab that is recording this session said so (see touchSession).
     * Recovery skips a session whose heartbeat is fresh: another tab is still recording it.
     */
    heartbeatAt?: number;
    /**
     * Id of the tab that wrote the heartbeat (see getTabId). Recovery in that same tab
     * ignores the heartbeat: after a reload the tab cannot still be recording. Missing on
     * sessions stored by older versions, which are judged by the heartbeat alone.
     */
    ownerTabId?: string;
    /**
     * When recovery first offered this session to the user (see markSessionOffered). Only an
     * offered session can expire; one never offered is kept however old. Missing on sessions
     * stored by older versions, which count as never offered.
     */
    offeredAt?: number;
}

/** A session whose heartbeat is newer than this belongs to a tab that is still recording. */
export const HEARTBEAT_FRESH_MS = 30_000;
/** How often a recording tab refreshes the heartbeat. */
export const HEARTBEAT_INTERVAL_MS = 5_000;
/** A backup is deleted 7 days after it was first offered: long enough to come back to it, short enough that declined ones do not pile up. */
export const RECORDING_BACKUP_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface RecordingSessionBackend {
    putSession(session: RecordingSession): Promise<void>;
    /** Merges fields into an existing session; does nothing if it is gone. */
    updateSession(id: string, patch: Partial<RecordingSession>): Promise<void>;
    /**
     * Stores one chunk and updates the session counters atomically. Returns false,
     * storing nothing, if the session no longer exists (it was saved or discarded).
     */
    appendChunk(id: string, seq: number, data: ArrayBuffer, durationMs: number): Promise<boolean>;
    listSessions(uid: string): Promise<RecordingSession[]>;
    getSession(id: string): Promise<RecordingSession | null>;
    /** The session's chunks in recording order. */
    getChunks(id: string): Promise<ArrayBuffer[]>;
    deleteSession(id: string): Promise<void>;
}

// --- IndexedDB backend ---

const DB_NAME = 'heredara-recordings';
const DB_VERSION = 1;
const SESSIONS = 'sessions';
const CHUNKS = 'chunks';

const requestToPromise = <T>(request: IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });

const transactionDone = (tx: IDBTransaction): Promise<void> =>
    new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });

const chunkRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

export function createIndexedDbBackend(factory: IDBFactory): RecordingSessionBackend {
    let dbPromise: Promise<IDBDatabase> | null = null;

    const getDb = (): Promise<IDBDatabase> => {
        if (!dbPromise) {
            dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
                const request = factory.open(DB_NAME, DB_VERSION);
                request.onupgradeneeded = () => {
                    const db = request.result;
                    if (!db.objectStoreNames.contains(SESSIONS)) {
                        const sessions = db.createObjectStore(SESSIONS, { keyPath: 'id' });
                        sessions.createIndex('uid', 'uid', { unique: false });
                    }
                    if (!db.objectStoreNames.contains(CHUNKS)) {
                        db.createObjectStore(CHUNKS, { keyPath: ['sessionId', 'seq'] });
                    }
                };
                request.onsuccess = () => {
                    const db = request.result;
                    // Another tab upgrading the schema: let it, reopen on next use.
                    db.onversionchange = () => {
                        db.close();
                        dbPromise = null;
                    };
                    resolve(db);
                };
                request.onerror = () => reject(request.error);
                request.onblocked = () => reject(new Error('IndexedDB open blocked'));
            }).catch((err) => {
                dbPromise = null;
                throw err;
            });
        }
        return dbPromise;
    };

    return {
        async putSession(session) {
            const db = await getDb();
            const tx = db.transaction(SESSIONS, 'readwrite');
            tx.objectStore(SESSIONS).put(session);
            await transactionDone(tx);
        },

        async updateSession(id, patch) {
            const db = await getDb();
            const tx = db.transaction(SESSIONS, 'readwrite');
            const store = tx.objectStore(SESSIONS);
            const get = store.get(id);
            get.onsuccess = () => {
                if (get.result) store.put({ ...get.result, ...patch, id });
            };
            await transactionDone(tx);
        },

        async appendChunk(id, seq, data, durationMs) {
            const db = await getDb();
            const tx = db.transaction([SESSIONS, CHUNKS], 'readwrite');
            const sessions = tx.objectStore(SESSIONS);
            let stored = false;
            const get = sessions.get(id);
            get.onsuccess = () => {
                const session = get.result as RecordingSession | undefined;
                if (!session) return;
                tx.objectStore(CHUNKS).put({ sessionId: id, seq, data });
                sessions.put({
                    ...session,
                    chunkCount: session.chunkCount + 1,
                    bytes: session.bytes + data.byteLength,
                    durationMs: Math.max(session.durationMs, durationMs),
                    updatedAt: Date.now(),
                });
                stored = true;
            };
            await transactionDone(tx);
            return stored;
        },

        async listSessions(uid) {
            const db = await getDb();
            const tx = db.transaction(SESSIONS, 'readonly');
            const result = await requestToPromise(
                tx.objectStore(SESSIONS).index('uid').getAll(uid)
            );
            return result as RecordingSession[];
        },

        async getSession(id) {
            const db = await getDb();
            const tx = db.transaction(SESSIONS, 'readonly');
            const result = await requestToPromise(tx.objectStore(SESSIONS).get(id));
            return (result as RecordingSession | undefined) ?? null;
        },

        async getChunks(id) {
            const db = await getDb();
            const tx = db.transaction(CHUNKS, 'readonly');
            // Keys are [sessionId, seq], so getAll over the range returns them in order.
            const rows = await requestToPromise(tx.objectStore(CHUNKS).getAll(chunkRange(id)));
            return (rows as { data: ArrayBuffer }[]).map((row) => row.data);
        },

        async deleteSession(id) {
            const db = await getDb();
            const tx = db.transaction([SESSIONS, CHUNKS], 'readwrite');
            tx.objectStore(SESSIONS).delete(id);
            tx.objectStore(CHUNKS).delete(chunkRange(id));
            await transactionDone(tx);
        },
    };
}

/** In-memory backend with the same behaviour, for tests. */
export function createMemoryBackend(): RecordingSessionBackend {
    const sessions = new Map<string, RecordingSession>();
    const chunks = new Map<string, Map<number, ArrayBuffer>>();
    return {
        async putSession(session) {
            sessions.set(session.id, { ...session });
        },
        async updateSession(id, patch) {
            const s = sessions.get(id);
            if (s) sessions.set(id, { ...s, ...patch, id });
        },
        async appendChunk(id, seq, data, durationMs) {
            const s = sessions.get(id);
            if (!s) return false;
            if (!chunks.has(id)) chunks.set(id, new Map());
            chunks.get(id)!.set(seq, data);
            sessions.set(id, {
                ...s,
                chunkCount: s.chunkCount + 1,
                bytes: s.bytes + data.byteLength,
                durationMs: Math.max(s.durationMs, durationMs),
                updatedAt: Date.now(),
            });
            return true;
        },
        async listSessions(uid) {
            return [...sessions.values()].filter((s) => s.uid === uid).map((s) => ({ ...s }));
        },
        async getSession(id) {
            const s = sessions.get(id);
            return s ? { ...s } : null;
        },
        async getChunks(id) {
            const map = chunks.get(id);
            if (!map) return [];
            return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([, data]) => data);
        },
        async deleteSession(id) {
            sessions.delete(id);
            chunks.delete(id);
        },
    };
}

// --- Backend selection ---

let backend: RecordingSessionBackend | null | undefined;

const getBackend = (): RecordingSessionBackend | null => {
    if (backend === undefined) {
        backend =
            typeof indexedDB !== 'undefined' && indexedDB
                ? createIndexedDbBackend(indexedDB)
                : null;
    }
    return backend;
};

/** Replace the storage layer (tests). Pass undefined to go back to IndexedDB detection. */
export const setRecordingSessionBackend = (next: RecordingSessionBackend | null | undefined) => {
    backend = next;
    liveSessionIds.clear();
    pendingSaves = new WeakMap();
};

// --- Tab identity ---

const TAB_ID_KEY = 'heredara-recording-tab-id';
let tabId: string | undefined;

const makeId = (): string => {
    try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID();
        }
    } catch {
        // fall through
    }
    return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
};

/**
 * An id for this browser tab. It is kept in sessionStorage, so it survives a reload of
 * the tab but is not shared with other tabs. If sessionStorage is unavailable the id
 * lasts only for this page load, which makes recovery behave as it did before.
 */
export const getTabId = (): string => {
    if (tabId) return tabId;
    try {
        const stored = sessionStorage.getItem(TAB_ID_KEY);
        if (stored) {
            tabId = stored;
            return stored;
        }
    } catch {
        // unavailable: use an id for this page load only
    }
    const created = makeId();
    tabId = created;
    try {
        sessionStorage.setItem(TAB_ID_KEY, created);
    } catch {
        // unavailable: the in-memory id is enough
    }
    return created;
};

/** Forget the cached tab id so the next getTabId reads sessionStorage again (tests: a reload). */
export const resetTabIdCache = () => {
    tabId = undefined;
};

// --- Sessions owned by this tab ---

/**
 * Sessions this tab is still recording or waiting to save. They are never offered
 * for recovery here, and a later save in this tab is what clears them.
 */
const liveSessionIds = new Set<string>();

export const markSessionLive = (id: string) => liveSessionIds.add(id);
export const markSessionAbandoned = (id: string) => {
    liveSessionIds.delete(id);
    // No tab is recording it any more: clear the heartbeat so recovery offers it at once.
    const store = getBackend();
    const cleared = store ? store.updateSession(id, { heartbeatAt: 0 }) : Promise.resolve();
    notifyRecoverableChange();
    cleared.catch(() => {}).then(notifyRecoverableChange);
};

// --- Session API ---

export async function beginSession(meta: {
    id: string;
    uid: string;
    mimeType: string;
    startedAt: number;
    promptText?: string;
}): Promise<boolean> {
    const store = getBackend();
    if (!store) return false;
    liveSessionIds.add(meta.id);
    await store.putSession({
        ...meta,
        durationMs: 0,
        updatedAt: Date.now(),
        chunkCount: 0,
        bytes: 0,
    });
    return true;
}

export async function appendSessionChunk(
    id: string,
    seq: number,
    chunk: Blob,
    durationMs: number
): Promise<boolean> {
    const store = getBackend();
    if (!store) return false;
    const data = await chunk.arrayBuffer();
    return store.appendChunk(id, seq, data, durationMs);
}

/** Says a tab is still recording this session, so other tabs do not offer it for recovery. */
export async function touchSession(id: string): Promise<void> {
    const store = getBackend();
    if (!store) return;
    await store.updateSession(id, { heartbeatAt: Date.now(), ownerTabId: getTabId() });
}

export async function updateSessionDuration(id: string, durationMs: number): Promise<void> {
    const store = getBackend();
    if (!store) return;
    await store.updateSession(id, { durationMs, updatedAt: Date.now() });
}

export async function deleteRecordingSession(id: string): Promise<void> {
    liveSessionIds.delete(id);
    const store = getBackend();
    if (!store) return;
    await store.deleteSession(id);
}

/** Deletes every stored session of this user, live or not (account deletion). */
export async function deleteAllSessionsForUser(uid: string): Promise<void> {
    const store = getBackend();
    if (!store || !uid) return;
    const sessions = await store.listSessions(uid);
    for (const session of sessions) {
        if (session.uid !== uid) continue;
        liveSessionIds.delete(session.id);
        await store.deleteSession(session.id);
    }
    notifyRecoverableChange();
}

/**
 * Unfinished sessions of this user that this tab is not recording or saving
 * and no other tab is recording (fresh heartbeat), newest first. Sessions that never got a chunk, and sessions first offered more than RECORDING_BACKUP_MAX_AGE_MS ago, are removed on the way.
 */
export async function findRecoverableSessions(uid: string): Promise<RecordingSession[]> {
    const store = getBackend();
    if (!store || !uid) return [];
    const sessions = await store.listSessions(uid);
    const recoverable: RecordingSession[] = [];
    for (const session of sessions) {
        if (session.uid !== uid || liveSessionIds.has(session.id)) continue;
        // Another tab is recording it right now. A heartbeat written by this tab is from
        // before a reload (live sessions were skipped above), so it does not count.
        const ownedByThisTab = !!session.ownerTabId && session.ownerTabId === getTabId();
        if (
            !ownedByThisTab &&
            session.heartbeatAt &&
            Date.now() - session.heartbeatAt < HEARTBEAT_FRESH_MS
        )
            continue;
        // Expired: first offered more than 7 days ago. A session never offered is kept however
        // old, so a recording is never deleted unseen. Cleanup is best effort: a failure is logged
        // and recovery goes on. The live and heartbeat checks above already protect active sessions.
        if (session.offeredAt && Date.now() - session.offeredAt > RECORDING_BACKUP_MAX_AGE_MS) {
            await store
                .deleteSession(session.id)
                .catch((err) => console.warn('Could not delete an expired recording backup', err));
            continue;
        }
        if (session.chunkCount === 0) {
            await store.deleteSession(session.id).catch(() => {});
            continue;
        }
        recoverable.push(session);
    }
    return recoverable.sort((a, b) => b.startedAt - a.startedAt);
}

/**
 * Notes that recovery is offering this session to the user. Sets offeredAt only the first
 * time, so the expiry clock does not restart. Best effort: errors are logged, never thrown.
 */
export async function markSessionOffered(id: string): Promise<void> {
    const store = getBackend();
    if (!store) return;
    try {
        const session = await store.getSession(id);
        if (!session || session.offeredAt) return;
        await store.updateSession(id, { offeredAt: Date.now() });
    } catch (err) {
        console.warn('Could not note that a recording backup was offered', err);
    }
}

/** Reassembles a stored session into one audio Blob. Null if it is gone or empty. */
export async function loadSessionRecording(
    id: string
): Promise<{ session: RecordingSession; blob: Blob } | null> {
    const store = getBackend();
    if (!store) return null;
    const session = await store.getSession(id);
    if (!session) return null;
    const chunks = await store.getChunks(id);
    if (chunks.length === 0) return null;
    // Timeslice chunks of one MediaRecorder session, in order, form one valid file.
    return { session, blob: new Blob(chunks, { type: session.mimeType }) };
}

// --- Clearing a session once its entry is saved ---

let pendingSaves = new WeakMap<Blob, string>();

/**
 * Remember that this blob, when saved as an entry, completes the given session.
 * The session stays stored (and live in this tab) until then.
 */
export const expectEntrySave = (blob: Blob, sessionId: string) => {
    liveSessionIds.add(sessionId);
    pendingSaves.set(blob, sessionId);
};

/**
 * Stores the id of the entry being created from this blob on its backup session,
 * before the first save. If the save then times out and the page is reloaded, recovery
 * can look the entry up instead of offering the recording again. Does nothing when the
 * blob has no session; never throws, because a failed backup note must not stop the save.
 */
export const recordEntryIdForBlob = async (blob: Blob, entryId: string): Promise<void> => {
    const sessionId = pendingSaves.get(blob);
    const store = getBackend();
    if (!sessionId || !store) return;
    try {
        await store.updateSession(sessionId, { entryId });
    } catch (err) {
        console.warn('Could not note the entry id on the recording backup', err);
    }
};

/**
 * Called by dbService.saveEntry after an entry with audio has been saved. If the
 * audio came from a stored session, that session is deleted. The pipeline passes the
 * recorder's Blob object through unchanged, so identity is enough to match it.
 */
export const handleAudioSaved = (blob: Blob): void => {
    const sessionId = pendingSaves.get(blob);
    if (!sessionId) return;
    pendingSaves.delete(blob);
    deleteRecordingSession(sessionId).catch((err) =>
        console.warn('Could not clear the saved recording backup', err)
    );
};

// --- Change notification for the recovery offer ---

const listeners = new Set<() => void>();

export const onRecoverableChange = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export const notifyRecoverableChange = () => {
    listeners.forEach((listener) => listener());
};

import { JournalEntry, UserProfile, LifeThemes, CoreProfile } from '../types';
import { beginActivity } from './activityTracker';
import { handleAudioSaved } from './recordingSessionStore';
import { logError, logWarning } from './loggingService';
import { db, storage, auth } from './firebaseConfig';
import { makeThumbnail } from './utils/thumbnail';
import {
    collection,
    doc,
    setDoc,
    getDocs,
    deleteDoc,
    query,
    orderBy,
    getDoc,
    onSnapshot,
} from 'firebase/firestore';
import { uploadContentType } from './utils/uploadLimits';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';

// Helper: Wrap any promise with a timeout
const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/**
 * Whether a stored entry document was saved by an older app version with passcode
 * encryption. Decryption has been removed, so such a document cannot be read.
 * Production held none after the 2026-11 decrypt run; this only guards against an
 * old cached copy of the app saving one later.
 */
export const isStoredEncrypted = (data: Record<string, unknown> | undefined | null): boolean =>
    !!data && (data.isEncrypted === true || !!data.cipherText);

/** Fields of the old encryption scheme. A save never writes them, so it can't erase them. */
const ENCRYPTION_FIELDS = ['iv', 'cipherText', 'audioIv', 'snapshotIv', 'artIv'] as const;

export const UNREADABLE_ENTRY_MESSAGE =
    'This entry was saved by an older version of the app that used passcode encryption, ' +
    'and this version cannot open it. It has been left untouched, but it cannot be opened in the app.';

let unreadableReported = false;

/** The in-memory stand-in for an encrypted document (see JournalEntry.unreadable). */
const toUnreadableEntry = (id: string, data: Record<string, unknown>): JournalEntry => ({
    id,
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : 0,
    duration: typeof data.duration === 'number' ? data.duration : undefined,
    title: 'Unreadable entry',
    summary: UNREADABLE_ENTRY_MESSAGE,
    transcription: '',
    mood: 'Unknown',
    tags: [],
    insights: [],
    isProcessing: false,
    unreadable: true,
});

// Helper: Ensure User is Authenticated
const ensureAuth = async () => {
    // Wait for Firebase Auth to finish restoring persisted session
    await auth.authStateReady();

    if (!auth.currentUser) {
        // Guest accounts removed - user must be authenticated
        throw new Error('User is not authenticated. Please sign in.');
    }
    return auth.currentUser;
};

// --- FIREBASE IMPLEMENTATION ---

/**
 * Calculate audio duration from a Blob using Web Audio API.
 * Falls back to 0 if calculation fails (non-blocking).
 */
const calculateAudioDuration = async (audioBlob: Blob): Promise<number> => {
    try {
        const arrayBuffer = await audioBlob.arrayBuffer();
        // Use OfflineAudioContext instead of AudioContext for decoding without playing
        const OfflineContext =
            window.OfflineAudioContext ||
            (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
                .webkitOfflineAudioContext;
        const audioContext = new OfflineContext(1, 1, 44100);
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
        return audioBuffer.duration;
    } catch (e) {
        console.warn('Failed to calculate audio duration:', e);
        return 0;
    }
};

export const saveEntry = async (entry: JournalEntry): Promise<void> => {
    // Keeps the idle auto-lock from locking the app mid-save.
    const endActivity = beginActivity();
    try {
        const user = await ensureAuth();
        if (!user) throw new Error('Authentication failed');
        const uid = user.uid;

        // An entry loaded from an encrypted document has no real content in memory;
        // saving it would put that placeholder over the stored ciphertext.
        if (entry.unreadable) {
            throw new Error('This entry was saved with passcode encryption and cannot be changed.');
        }

        // 1. Handle Blobs (Upload)
        const processBlob = async (
            blob: Blob | undefined,
            storagePath: string,
            keyName: string
        ) => {
            if (!blob) return;
            const storageRef = ref(storage, storagePath);
            const contentType = uploadContentType(blob, keyName === 'audio' ? 'audio' : 'image');
            await withTimeout(
                uploadBytes(storageRef, blob, { contentType }),
                300000,
                `Upload ${keyName}`
            ); // 5 min for large files
        };

        // A thumbnail for the Gallery. Best effort: any failure leaves the thumb flag unset
        // and the image is still saved.
        const uploadThumb = async (blob: Blob | undefined, type: 'snapshot' | 'art') => {
            if (!blob) return false;
            try {
                const thumb = await makeThumbnail(blob);
                if (!thumb) return false;
                await withTimeout(
                    uploadBytes(ref(storage, imageThumbPath(uid, entry.id, type)), thumb, {
                        contentType: uploadContentType(thumb, 'image'),
                    }),
                    120000,
                    `Upload ${type} thumbnail`
                );
                return true;
            } catch (e) {
                console.warn(`Thumbnail upload failed (${type})`, e);
                return false;
            }
        };

        // Parallel Uploads
        const [, , , thumbSnapshotOk, thumbArtOk] = await Promise.all([
            processBlob(entry.audioBlob, `users/${uid}/audio/${entry.id}`, 'audio'),
            processBlob(entry.snapshotBlob, `users/${uid}/images/${entry.id}_snapshot`, 'snapshot'),
            processBlob(entry.generatedImageBlob, `users/${uid}/images/${entry.id}_art`, 'art'),
            uploadThumb(entry.snapshotBlob, 'snapshot'),
            uploadThumb(entry.generatedImageBlob, 'art'),
        ]);

        // Calculate audio duration if audioBlob provided and no duration exists
        let calculatedDuration = entry.duration;
        if (entry.audioBlob && !entry.duration) {
            calculatedDuration = await calculateAudioDuration(entry.audioBlob);
        }

        // 2. Prepare Metadata
        const { audioBlob, snapshotBlob, generatedImageBlob, ...metaData } = entry;
        // Include calculated duration in metadata
        const entryMetaWithDuration = {
            ...metaData,
            duration: calculatedDuration || metaData.duration || null,
        };

        // Helper to replace undefined with null (Firestore doesn't like undefined)
        const sanitize = (val: unknown) => (val === undefined ? null : val);

        // Image flags are written only when this save uploads an image. Any other save
        // (a text edit) leaves them out, so the merge keeps what the document has:
        // getEntryImage only loads an image whose flag is true, and the in-memory entry
        // is not a reliable source for the flags. A new image of one kind replaces the
        // other kind, so that flag is cleared.
        // The thumbnail flags follow the same rule: set only when this save uploaded that
        // kind's thumbnail, cleared when the kind is replaced or its thumbnail failed.
        const imageFlags: {
            hasSnapshot?: boolean;
            hasGeneratedImage?: boolean;
            thumbSnapshot?: boolean;
            thumbArt?: boolean;
        } = {};
        if (snapshotBlob || generatedImageBlob) {
            imageFlags.hasSnapshot = !!snapshotBlob;
            imageFlags.hasGeneratedImage = !!generatedImageBlob;
            imageFlags.thumbSnapshot = !!snapshotBlob && thumbSnapshotOk;
            imageFlags.thumbArt = !!generatedImageBlob && thumbArtOk;
        }

        const {
            hasSnapshot: _staleHasSnapshot,
            hasGeneratedImage: _staleHasGeneratedImage,
            thumbSnapshot: _staleThumbSnapshot,
            thumbArt: _staleThumbArt,
            unreadable: _unreadable,
            ...plainMeta
        } = entryMetaWithDuration;
        const storedMeta: Record<string, unknown> = { ...plainMeta };
        for (const field of ENCRYPTION_FIELDS) delete storedMeta[field];
        // Old entries may still hold a refined transcript in Firestore. It is no longer used,
        // but it must not be erased: a save never writes it, so the merge keeps it.
        delete storedMeta.refinedTranscription;
        const dataToSave: Record<string, unknown> = {
            ...storedMeta,
            prompt: sanitize(entryMetaWithDuration.prompt),
            inputType: sanitize(entryMetaWithDuration.inputType),
            processingStatus: sanitize(entryMetaWithDuration.processingStatus),
            processingError: sanitize(entryMetaWithDuration.processingError),
            isEncrypted: false,
            ...imageFlags,
        };

        // 3. Save to Firestore with timeout (merge: true keeps fields this save leaves out)
        await withTimeout(
            setDoc(doc(db, 'users', uid, 'entries', entry.id), dataToSave, { merge: true }),
            15000,
            'Firestore save'
        );

        // The audio is stored: drop the IndexedDB backup of the recording it came from.
        if (audioBlob) handleAudioSaved(audioBlob);
    } catch (error: unknown) {
        // CRITICAL: Distinguish between auth errors and network errors
        const message = error instanceof Error ? error.message : 'Unknown error';
        const isAuthError =
            message.includes('not authenticated') ||
            message.includes('sign in') ||
            message.includes('Authentication failed');

        if (isAuthError) {
            console.error('Authentication required to save entries', error);
            throw new Error('You must be signed in to save entries.', { cause: error });
        }

        // For other errors (network, etc.), let Firebase SDK handle offline persistence
        console.error('Firebase save error', error);
        throw error;
    } finally {
        endActivity();
    }
};

/**
 * Loads every entry. Throws when the load fails, so the caller can tell a failed
 * load from an empty journal.
 */
export const getAllEntries = async (): Promise<JournalEntry[]> => {
    const user = await ensureAuth();
    if (!user) return [];

    try {
        const q = query(collection(db, 'users', user.uid, 'entries'), orderBy('createdAt', 'desc'));
        const querySnapshot = await getDocs(q);

        let unreadableCount = 0;
        const entries = querySnapshot.docs.map((docSnap) => {
            const data = docSnap.data();
            if (isStoredEncrypted(data)) {
                unreadableCount++;
                return toUnreadableEntry((data.id as string) || docSnap.id, data);
            }
            return data as JournalEntry;
        });
        if (unreadableCount > 0 && !unreadableReported) {
            unreadableReported = true;
            // A count only: no ids or content.
            logWarning('Entries stored with passcode encryption found', { unreadableCount });
        }

        return entries.sort((a, b) => b.createdAt - a.createdAt);
    } catch (e) {
        // Reported without entry content; Firestore errors carry a code and a message only.
        logError(e instanceof Error ? e : new Error('Loading entries failed'), {
            where: 'getAllEntries',
            code: (e as { code?: string })?.code,
        });
        throw e;
    }
};

/** A media download that came back with an error status (not a missing file). */
class MediaDownloadError extends Error {
    constructor(status: number) {
        super(`Media download failed (HTTP ${status})`);
        this.name = 'MediaDownloadError';
    }
}

/** Fetches a download URL and returns the blob; throws if the server answered with an error. */
const fetchMediaBlob = async (url: string): Promise<Blob> => {
    const response = await fetch(url);
    if (!response.ok) throw new MediaDownloadError(response.status);
    return response.blob();
};

export const getEntryAudio = async (id: string): Promise<Blob | undefined> => {
    try {
        const user = await ensureAuth();
        if (!user) return undefined;

        // 1. Get Metadata to find IV
        const docRef = doc(db, 'users', user.uid, 'entries', id);
        const snap = await getDoc(docRef);
        if (!snap.exists()) return undefined;
        const data = snap.data();

        // A leftover IV means the stored file is still ciphertext, which can't be played.
        if (isStoredEncrypted(data) || data.audioIv) return undefined;

        // 2. Download Blob
        const storageRef = ref(storage, `users/${user.uid}/audio/${id}`);
        const url = await getDownloadURL(storageRef);
        return await fetchMediaBlob(url);
    } catch (e) {
        // A bad response is a failure the caller should see, not "no audio".
        if (e instanceof MediaDownloadError) {
            logWarning('Audio download failed', { message: e.message });
            throw e;
        }
        console.error('Failed to load audio:', e);
        return undefined;
    }
};

/**
 * Whether the entry exists for this user, for recovery of a backed-up recording.
 * A write still waiting to sync (Firestore offline cache) counts as existing. Throws
 * when the read fails (for example offline with nothing cached): the caller decides.
 */
export const entryExists = async (uid: string, id: string): Promise<boolean> => {
    await auth.authStateReady();
    const snap = await getDoc(doc(db, 'users', uid, 'entries', id));
    return snap.exists();
};

/** Whether an entry's image file is still ciphertext (a leftover IV or an encrypted doc). */
const isStoredCiphertext = (data: Record<string, unknown>, type: 'snapshot' | 'art'): boolean =>
    isStoredEncrypted(data) || !!data[type === 'snapshot' ? 'snapshotIv' : 'artIv'];

const imageThumbPath = (uid: string, id: string, type: 'snapshot' | 'art'): string =>
    `users/${uid}/images/${id}_${type}_thumb`;

export const getEntryImage = (id: string, type: 'snapshot' | 'art'): Promise<Blob | undefined> =>
    loadEntryImage(id, type, false);

/**
 * The Gallery thumbnail of an entry's image. Only loaded when the entry's thumb flag is
 * true; returns undefined otherwise (the caller falls back to the full image).
 */
export const getEntryImageThumb = (
    id: string,
    type: 'snapshot' | 'art'
): Promise<Blob | undefined> => loadEntryImage(id, type, true);

const loadEntryImage = async (
    id: string,
    type: 'snapshot' | 'art',
    thumb: boolean
): Promise<Blob | undefined> => {
    try {
        const user = await ensureAuth();
        if (!user) return undefined;

        const docRef = doc(db, 'users', user.uid, 'entries', id);
        const snap = await getDoc(docRef);
        if (!snap.exists()) return undefined;
        const data = snap.data();

        // Only attempt to load if metadata confirms image exists
        // This prevents browser-level 404 errors for missing images
        const hasField = type === 'snapshot' ? 'hasSnapshot' : 'hasGeneratedImage';
        if (data[hasField] !== true) return undefined;
        if (thumb && data[type === 'snapshot' ? 'thumbSnapshot' : 'thumbArt'] !== true) {
            return undefined;
        }

        if (isStoredCiphertext(data, type)) return undefined;

        const path = thumb
            ? imageThumbPath(user.uid, id, type)
            : `users/${user.uid}/images/${id}_${type}`;
        const storageRef = ref(storage, path);
        const url = await getDownloadURL(storageRef);
        return await fetchMediaBlob(url);
    } catch (e: unknown) {
        if (e instanceof MediaDownloadError) {
            logWarning(thumb ? 'Thumbnail download failed' : 'Image download failed', {
                message: e.message,
            });
            throw e;
        }
        // Silently return undefined for 404s (expected when entry has no image)
        // Only log unexpected errors
        const is404 =
            (e as { code?: string })?.code === 'storage/object-not-found' ||
            (e instanceof Error && e.message.includes('404'));
        if (!is404) {
            console.error('Failed to load image:', e);
        }
        return undefined;
    }
};

/**
 * Export-friendly version of getEntryImage that doesn't check metadata flags.
 * Tries to fetch the image directly.
 * Returns undefined silently if image doesn't exist.
 */
export const getEntryImageForExport = async (
    id: string,
    type: 'snapshot' | 'art'
): Promise<Blob | undefined> => {
    try {
        const user = await ensureAuth();
        if (!user) return undefined;

        const docRef = doc(db, 'users', user.uid, 'entries', id);
        const snap = await getDoc(docRef);
        if (!snap.exists()) return undefined;
        const data = snap.data();

        // Try to fetch without checking flags
        if (isStoredCiphertext(data, type)) return undefined;

        const storageRef = ref(storage, `users/${user.uid}/images/${id}_${type}`);
        const url = await getDownloadURL(storageRef);
        return await fetchMediaBlob(url);
    } catch {
        // Silently return undefined for any error (404 expected for non-existent images)
        return undefined;
    }
};

/** How long a delete waits for the server before it counts as queued. */
export const DELETE_ACK_WAIT_MS = 5000;

/**
 * Deletes an entry. Firestore removes it from the local cache at once and keeps the
 * delete queued until the server confirms it, so on a slow or stalled connection this
 * stops waiting after DELETE_ACK_WAIT_MS and the delete syncs later. Throws if the server
 * refuses the delete within that time. The media files are removed in the background,
 * once the delete is confirmed.
 */
export const deleteEntry = async (id: string): Promise<void> => {
    const user = await ensureAuth();
    if (!user) return;
    const uid = user.uid;

    const deleted = deleteDoc(doc(db, 'users', uid, 'entries', id));
    void deleted.then(
        () => cleanUpDeletedEntry(uid, id),
        (e) =>
            logError(e instanceof Error ? e : new Error('Deleting an entry failed'), {
                where: 'deleteEntry',
                code: (e as { code?: string })?.code,
            })
    );

    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, DELETE_ACK_WAIT_MS);
    });
    await Promise.race([deleted, waited]).finally(() => clearTimeout(timer));
};

/** Removes what a deleted entry leaves behind. Never rejects. */
const cleanUpDeletedEntry = async (uid: string, id: string): Promise<void> => {
    const deleteSafe = (path: string) =>
        deleteObject(ref(storage, path)).catch((e) => {
            // Most entries have only some of these files.
            if (e.code !== 'storage/object-not-found') {
                console.warn(`Failed to delete ${path}`, e);
            }
        });

    // Every possible file is tried: the entry's flags are not a reliable list of them.
    await Promise.all([
        deleteSafe(`users/${uid}/audio/${id}`),
        deleteSafe(`users/${uid}/images/${id}_snapshot`),
        deleteSafe(`users/${uid}/images/${id}_art`),
        deleteSafe(imageThumbPath(uid, id, 'snapshot')),
        deleteSafe(imageThumbPath(uid, id, 'art')),
    ]);

    // Clear coreProfile if no entries remain (prevents stale Mentor/Insights data)
    try {
        const remaining = await getDocs(collection(db, 'users', uid, 'entries'));
        if (remaining.empty) await deleteDoc(doc(db, 'user_profiles', uid));
    } catch (e) {
        console.error('[DeleteEntry] Error cleaning up coreProfile:', e);
    }
};

export const deleteEntryImage = async (id: string, type: 'snapshot' | 'art'): Promise<void> => {
    const user = await ensureAuth();
    if (!user) return;

    // Delete from Firebase Storage
    const storagePath = `users/${user.uid}/images/${id}_${type}`;
    await deleteObject(ref(storage, storagePath)).catch(() => {});
    await deleteObject(ref(storage, imageThumbPath(user.uid, id, type))).catch(() => {});

    // Clear the image flag and the thumbnail flag
    const docRef = doc(db, 'users', user.uid, 'entries', id);
    const hasField = type === 'snapshot' ? 'hasSnapshot' : 'hasGeneratedImage';
    const thumbField = type === 'snapshot' ? 'thumbSnapshot' : 'thumbArt';
    await setDoc(docRef, { [hasField]: false, [thumbField]: false }, { merge: true });
};

/**
 * Backfill: stores a thumbnail made from an image the Gallery already downloaded, and sets
 * the thumb flag. Does nothing if the entry is gone, no longer has that image, or already
 * has a thumbnail (so it can't recreate a deleted entry or race a newer image). Throws on
 * failure; the caller logs it.
 */
export const saveEntryImageThumb = async (
    id: string,
    type: 'snapshot' | 'art',
    thumb: Blob
): Promise<boolean> => {
    const user = await ensureAuth();
    if (!user) return false;

    const docRef = doc(db, 'users', user.uid, 'entries', id);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return false;
    const data = snap.data();
    const hasField = type === 'snapshot' ? 'hasSnapshot' : 'hasGeneratedImage';
    const thumbField = type === 'snapshot' ? 'thumbSnapshot' : 'thumbArt';
    if (data[hasField] !== true || data[thumbField] === true) return false;
    if (isStoredCiphertext(data, type)) return false;

    await withTimeout(
        uploadBytes(ref(storage, imageThumbPath(user.uid, id, type)), thumb, {
            contentType: uploadContentType(thumb, 'image'),
        }),
        120000,
        `Upload ${type} thumbnail`
    );
    await setDoc(docRef, { [thumbField]: true }, { merge: true });
    return true;
};

// --- USER PROFILE & CLOUD SETTINGS ---

/**
 * Saves profile and settings fields. Throws when the save fails; callers must await
 * it and tell the user.
 */
export const saveUserProfile = async (data: Partial<UserProfile>): Promise<void> => {
    try {
        const user = await ensureAuth();
        if (!user) return;

        // Merge with existing data using setDoc with merge: true
        await setDoc(doc(db, 'users', user.uid), data, { merge: true });

        // The legacy portal index (legacyPortalIndex) is not written from here:
        // Firestore rules deny clients that collection. The onLegacyConfigChange
        // Cloud Function keeps it in sync from this document's legacyConfig.
    } catch (e) {
        // Field names only, never values.
        logError(e instanceof Error ? e : new Error('Saving the user profile failed'), {
            where: 'saveUserProfile',
            fields: Object.keys(data),
            code: (e as { code?: string })?.code,
        });
        throw e;
    }
};

/**
 * Save the app-lock salt and validator to the user profile. Unlike
 * saveUserProfile, this throws when the write fails or is not confirmed in time,
 * so the caller can report it: the profile is what restores the lock after a
 * sign-out or on another device. Empty strings mean "no passcode".
 */
export const saveSecuritySettings = async (security: {
    salt: string;
    validator: string;
}): Promise<void> => {
    const user = await ensureAuth();
    await withTimeout(
        setDoc(doc(db, 'users', user.uid), { security }, { merge: true }),
        15000,
        'Passcode save'
    );
};

export const getUserProfile = async (): Promise<UserProfile | null> => {
    try {
        const user = await ensureAuth();
        if (!user) return null;

        const docRef = doc(db, 'users', user.uid);
        const snap = await getDoc(docRef);

        if (snap.exists()) {
            return snap.data() as UserProfile;
        }
        return null;
    } catch (e) {
        console.error('Failed to get user profile', e);
        return null;
    }
};

// --- MULTI-IMAGE IDENTITY SUPPORT ---

import type { IdentityImage, IdentityImageExpression } from '../types';

/**
 * Save a new identity image with an expression label.
 * Returns the created IdentityImage metadata.
 */
export const saveIdentityImage = async (
    blob: Blob,
    expression: IdentityImageExpression
): Promise<IdentityImage> => {
    const user = await ensureAuth();
    if (!user) throw new Error('User must be authenticated');

    const id = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
    const storagePath = `users/${user.uid}/identity/${id}.jpg`;
    const storageRef = ref(storage, storagePath);

    await uploadBytes(storageRef, blob, { contentType: uploadContentType(blob, 'image') });

    const imageData: IdentityImage = {
        id,
        expression,
        storagePath,
        createdAt: Date.now(),
    };

    // Save metadata to Firestore
    const docRef = doc(db, 'users', user.uid, 'identityImages', id);
    await setDoc(docRef, imageData);

    return imageData;
};

/**
 * Get all identity images for the current user.
 */
export const getIdentityImages = async (): Promise<IdentityImage[]> => {
    const user = await ensureAuth();
    if (!user) return [];

    try {
        const q = query(
            collection(db, 'users', user.uid, 'identityImages'),
            orderBy('createdAt', 'asc')
        );
        const snapshot = await getDocs(q);
        return snapshot.docs.map((d) => d.data() as IdentityImage);
    } catch (e) {
        console.error('Failed to get identity images', e);
        return [];
    }
};

/**
 * Get the blob data for a specific identity image.
 */
export const getIdentityImageBlob = async (image: IdentityImage): Promise<Blob | undefined> => {
    const user = await ensureAuth();
    if (!user) return undefined;

    try {
        const storageRef = ref(storage, image.storagePath);
        const url = await getDownloadURL(storageRef);
        const response = await fetch(url);
        return await response.blob();
    } catch (e) {
        console.error('Failed to load identity image blob', e);
        return undefined;
    }
};

/**
 * Delete an identity image by ID.
 */
export const deleteIdentityImage = async (imageId: string): Promise<void> => {
    const user = await ensureAuth();
    if (!user) return;

    // Get metadata first to find storage path
    const docRef = doc(db, 'users', user.uid, 'identityImages', imageId);
    const snap = await getDoc(docRef);

    if (snap.exists()) {
        const data = snap.data() as IdentityImage;
        // Delete from storage
        await deleteObject(ref(storage, data.storagePath)).catch(() => {});
        // Delete metadata
        await deleteDoc(docRef);
    }
};

/**
 * The one photo image generation uses, picked from the stored identity photos.
 * Older versions kept several photos tagged by expression (joyful, neutral, thoughtful,
 * serious). Rule: the newest "neutral" photo if there is one, otherwise the newest photo
 * of any expression. Ties on the timestamp break on the id, so the choice never flips.
 * Photos from before `removedAt` (the last time the user removed their photo) are
 * ignored. Nothing is deleted: the other photos stay where they are.
 */
export const selectProfilePhoto = (
    images: IdentityImage[],
    removedAt = 0
): IdentityImage | undefined => {
    const newest = (list: IdentityImage[]): IdentityImage | undefined =>
        list.reduce<IdentityImage | undefined>((best, img) => {
            if (!best) return img;
            const a = img.createdAt ?? 0;
            const b = best.createdAt ?? 0;
            return a > b || (a === b && img.id > best.id) ? img : best;
        }, undefined);

    const live = images.filter((img) => (img.createdAt ?? 0) > removedAt);
    return newest(live.filter((img) => img.expression === 'neutral')) ?? newest(live);
};

const getProfilePhotoMetadata = async (): Promise<IdentityImage | undefined> => {
    const [images, profile] = await Promise.all([getIdentityImages(), getUserProfile()]);
    return selectProfilePhoto(images, profile?.profilePhotoRemovedAt ?? 0);
};

/**
 * The profile photo for image generation and the profile screen: metadata plus blob.
 * Undefined when there is none, or when its file cannot be loaded.
 */
export const getProfilePhoto = async (): Promise<
    { metadata: IdentityImage; blob: Blob } | undefined
> => {
    const metadata = await getProfilePhotoMetadata();
    if (!metadata) return undefined;

    const blob = await getIdentityImageBlob(metadata);
    if (!blob) return undefined;

    return { metadata, blob };
};

/**
 * Make `blob` the profile photo. The newest photo wins, so the upload takes over at
 * once; the photo it replaces is deleted. Other old photos are left alone.
 */
export const replaceProfilePhoto = async (blob: Blob): Promise<IdentityImage> => {
    const previous = await getProfilePhotoMetadata();
    const saved = await saveIdentityImage(blob, 'neutral');
    if (previous) await deleteIdentityImage(previous.id);
    return saved;
};

/**
 * Remove the profile photo. Deletes the photo in use, then records the time so older
 * photos from the expression era do not take its place. They are not deleted.
 */
export const removeProfilePhoto = async (): Promise<void> => {
    const user = await ensureAuth();
    if (!user) return;

    const current = await getProfilePhotoMetadata();
    if (!current) return;

    await setDoc(
        doc(db, 'users', user.uid),
        { profilePhotoRemovedAt: Date.now() },
        { merge: true }
    );
    await deleteIdentityImage(current.id);
};

export const saveLegacyDedicationAudio = async (blob: Blob) => {
    try {
        const user = await ensureAuth();
        if (!user) return;

        const storageRef = ref(storage, `users/${user.uid}/legacy/dedication.webm`);
        await uploadBytes(storageRef, blob, { contentType: uploadContentType(blob, 'audio') });
    } catch (e) {
        console.error('Failed to upload legacy audio', e);
        throw e;
    }
};

export const getLegacyDedicationAudio = async (): Promise<Blob | undefined> => {
    try {
        const user = await ensureAuth();
        if (!user) return undefined;

        const storageRef = ref(storage, `users/${user.uid}/legacy/dedication.webm`);
        const url = await getDownloadURL(storageRef);
        const response = await fetch(url);
        return await response.blob();
    } catch {
        return undefined;
    }
};

// --- LIFE THEMES (Legacy Training Optimization) ---

export const getLifeThemes = async (): Promise<LifeThemes | null> => {
    try {
        const user = await ensureAuth();
        if (!user) return null;

        const docRef = doc(db, 'users', user.uid, 'profile', 'lifeThemes');
        const snap = await getDoc(docRef);

        if (snap.exists()) {
            return snap.data() as LifeThemes;
        }
        return null;
    } catch (e) {
        console.error('Failed to get life themes', e);
        return null;
    }
};

export const saveLifeThemes = async (themes: LifeThemes): Promise<void> => {
    try {
        const user = await ensureAuth();
        if (!user) return;

        const docRef = doc(db, 'users', user.uid, 'profile', 'lifeThemes');
        await setDoc(docRef, themes);
    } catch (e) {
        console.error('Failed to save life themes', e);
    }
};

// --- CORE PROFILE (Unified Archivist) ---

/**
 * Get the Core Profile for the current user.
 * Returns null if no profile exists yet.
 */
export const getCoreProfile = async (): Promise<CoreProfile | null> => {
    try {
        const user = await ensureAuth();
        if (!user) return null;

        const docRef = doc(db, 'user_profiles', user.uid);
        const snap = await getDoc(docRef);

        if (snap.exists() && snap.data().coreProfile) {
            return snap.data().coreProfile as CoreProfile;
        }
        return null;
    } catch (e) {
        console.error('Failed to get core profile', e);
        return null;
    }
};

/**
 * Subscribe to real-time Core Profile updates.
 * Returns an unsubscribe function.
 */
export const subscribeToCoreProfile = (
    callback: (profile: CoreProfile | null) => void
): (() => void) => {
    // Get current user synchronously (caller should ensure auth)
    const user = auth.currentUser;
    if (!user) {
        console.warn('subscribeToCoreProfile: No authenticated user');
        callback(null);
        return () => {};
    }

    const docRef = doc(db, 'user_profiles', user.uid);

    return onSnapshot(
        docRef,
        (snap) => {
            if (snap.exists() && snap.data().coreProfile) {
                callback(snap.data().coreProfile as CoreProfile);
            } else {
                callback(null);
            }
        },
        (error) => {
            console.error('Core profile subscription error:', error);
            callback(null);
        }
    );
};

// migrateGuestEntries function removed - guest accounts are no longer supported

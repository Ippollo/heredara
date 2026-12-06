/**
 * useRecordingRecovery - Offers the signed-in user a recording that was left
 * unfinished in IndexedDB (tab closed, page reloaded, browser crashed, or the
 * recorder unmounted mid-recording).
 *
 * "Save as entry" reassembles the stored chunks and passes the Blob, with the
 * tracked duration, to the normal new-entry pipeline. The stored session is only
 * deleted once that entry is saved (dbService -> handleAudioSaved); if the save
 * fails it stays for the next open. A session that spans a reload cannot be resumed,
 * so recovery saves what was captured.
 *
 * A session that knows its entry id (see recordEntryIdForBlob) is checked first: if
 * that entry exists, or is queued in the local Firestore cache to sync, the earlier
 * save went through and the backup is deleted instead of offered. If the check fails
 * the backup is offered as before; it is never dropped on an error.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
    findRecoverableSessions,
    loadSessionRecording,
    deleteRecordingSession,
    expectEntrySave,
    markSessionOffered,
    onRecoverableChange,
    HEARTBEAT_FRESH_MS,
    type RecordingSession,
} from '../services/recordingSessionStore';
import { entryExists } from '../services/dbService';

/**
 * True, after deleting the backup, if the session's entry is already in the database
 * (or queued locally). A getDoc that is answered from the offline cache with a pending
 * write returns exists() true, which counts. Any error returns false: offer it.
 */
async function alreadySaved(uid: string, session: RecordingSession): Promise<boolean> {
    try {
        if (!(await entryExists(uid, session.entryId!))) return false;
    } catch (err) {
        console.warn('Could not check whether a recorded entry was saved', err);
        return false;
    }
    await deleteRecordingSession(session.id).catch(() => {});
    return true;
}

export function useRecordingRecovery(
    uid: string | null | undefined,
    onSave: (blob: Blob, durationSeconds: number, promptText?: string) => Promise<void> | void
) {
    const [session, setSession] = useState<RecordingSession | null>(null);
    const [busy, setBusy] = useState(false);
    const uidRef = useRef(uid);
    uidRef.current = uid;
    const onSaveRef = useRef(onSave);
    onSaveRef.current = onSave;

    const refresh = useCallback(async () => {
        const forUid = uidRef.current;
        if (!forUid) {
            setSession(null);
            return;
        }
        try {
            const sessions = await findRecoverableSessions(forUid);
            let next: RecordingSession | null = null;
            for (const candidate of sessions) {
                if (candidate.entryId && (await alreadySaved(forUid, candidate))) continue;
                next = candidate;
                break;
            }
            // Ignore an answer for a user who has since signed out or switched.
            if (uidRef.current === forUid) {
                // Start the expiry clock the first time a session is shown (a no-op after that).
                if (next) void markSessionOffered(next.id);
                // Keep the same object when nothing changed, so the periodic check is quiet.
                setSession((prev) => (prev && next && prev.id === next.id ? prev : next));
            }
        } catch (err) {
            console.warn('Could not check for recovered recordings', err);
        }
    }, []);

    useEffect(() => {
        setSession(null);
        refresh();
        const unsubscribe = onRecoverableChange(() => {
            refresh();
        });
        // A recording in another tab is skipped while its heartbeat is fresh. Look again,
        // so one that stopped (crash, closed tab) is offered without a reload.
        const timer = setInterval(refresh, HEARTBEAT_FRESH_MS);
        return () => {
            unsubscribe();
            clearInterval(timer);
        };
    }, [uid, refresh]);

    const save = useCallback(async () => {
        if (!session) return;
        setBusy(true);
        try {
            const recording = await loadSessionRecording(session.id);
            setSession(null);
            if (!recording) {
                await deleteRecordingSession(session.id).catch(() => {});
                return;
            }
            // Kept until the entry is saved; not offered again in this tab meanwhile.
            expectEntrySave(recording.blob, session.id);
            await onSaveRef.current(
                recording.blob,
                recording.session.durationMs / 1000,
                recording.session.promptText
            );
        } catch (err) {
            console.warn('Saving the recovered recording failed', err);
        } finally {
            setBusy(false);
            refresh();
        }
    }, [session, refresh]);

    const discard = useCallback(async () => {
        if (!session) return;
        setBusy(true);
        try {
            await deleteRecordingSession(session.id);
        } catch (err) {
            console.warn('Discarding the recovered recording failed', err);
        } finally {
            setSession(null);
            setBusy(false);
            refresh();
        }
    }, [session, refresh]);

    return { session, busy, save, discard };
}

/**
 * Pinned Mentor insights, stored in Firestore under users/{uid}/pinnedInsights so they
 * follow the user to other devices. The users/{uid} rules already cover this
 * subcollection, and Delete Account's recursiveDelete of users/{uid} removes it.
 */

import { collection, deleteDoc, doc, getDocs, setDoc } from 'firebase/firestore';
import { db } from './firebaseConfig';

export interface PinnedInsight {
    id: string;
    text: string;
    pinnedAt: number;
    /** The chat message it was pinned from (absent on pins made before this field). */
    messageId?: string;
}

const toDoc = (pin: PinnedInsight) => ({
    text: pin.text,
    pinnedAt: pin.pinnedAt,
    ...(pin.messageId ? { messageId: pin.messageId } : {}),
});

export const loadPinnedInsights = async (uid: string): Promise<PinnedInsight[]> => {
    const snap = await getDocs(collection(db, 'users', uid, 'pinnedInsights'));
    return snap.docs
        .map((d) => {
            const data = d.data() as Partial<PinnedInsight>;
            return {
                id: d.id,
                text: typeof data.text === 'string' ? data.text : '',
                pinnedAt: typeof data.pinnedAt === 'number' ? data.pinnedAt : 0,
                messageId: typeof data.messageId === 'string' ? data.messageId : undefined,
            };
        })
        .filter((p) => p.text)
        .sort((a, b) => a.pinnedAt - b.pinnedAt);
};

export const savePinnedInsight = async (uid: string, pin: PinnedInsight): Promise<void> => {
    await setDoc(doc(db, 'users', uid, 'pinnedInsights', pin.id), toDoc(pin));
};

export const deletePinnedInsight = async (uid: string, pinId: string): Promise<void> => {
    await deleteDoc(doc(db, 'users', uid, 'pinnedInsights', pinId));
};

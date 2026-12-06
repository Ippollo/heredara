/**
 * Legacy Service - Client-side API for Legacy Portal operations
 *
 * Calls the public legacyPortalApi Cloud Function, which doesn't require App Check.
 * Key-based actions (verify, entries, chat) need no sign-in. Linked-account actions
 * (link, checkAccess, entriesForLinkedUser, getMedia, and chat without a key) send
 * the signed-in user's Firebase ID token; the server takes the uid from that token,
 * never from the body.
 */

import { auth } from './firebaseConfig';

export interface LegacyVerifyResponse {
    authorName: string;
    recipientName: string;
    dedicationMessage: string;
}

interface LegacyEntry {
    id: string;
    title: string;
    summary?: string;
    transcription: string;
    mood: string;
    tags: string[];
    createdAt: number;
    insights: any[];
    audioUrl?: string;
    imageUrl?: string;
    hasAudio?: boolean;
    hasImage?: boolean;
    duration?: number;
    inputType?: 'audio' | 'text';
}

interface ChatMessage {
    role: 'user' | 'model';
    text: string;
}

// The Cloud Function URL
// Uses /api/legacy which is proxied in both environments:
// - Local dev: Vite server proxy forwards to Cloud Function
// - Production: Firebase Hosting rewrite forwards to Cloud Function
const getApiUrl = (): string => {
    return '/api/legacy';
};

/**
 * Request headers for linked-account actions: JSON plus the signed-in user's
 * Firebase ID token. Throws if nobody is signed in.
 */
export async function linkedAccountHeaders(): Promise<Record<string, string>> {
    const user = auth.currentUser;
    if (!user) throw new Error('Please sign in to continue.');
    const token = await user.getIdToken();
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

/**
 * Verify accessKey + legacyKey combination
 */
export async function verifyLegacyAccess(
    accessKey: string,
    legacyKey: string
): Promise<LegacyVerifyResponse> {
    const response = await fetch(getApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action: 'verify',
            accessKey,
            legacyKey,
        }),
    });

    const data = await response.json();

    if (!data.success) {
        throw new Error(data.error || 'Verification failed');
    }

    return data.data;
}

/**
 * Fetch journal entries for a validated legacy portal
 */
export async function fetchLegacyEntries(
    accessKey: string,
    legacyKey: string
): Promise<LegacyEntry[]> {
    const response = await fetch(getApiUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action: 'entries',
            accessKey,
            legacyKey,
        }),
    });

    const data = await response.json();

    if (!data.success) {
        throw new Error(data.error || 'Failed to fetch entries');
    }

    return data.data.entries;
}

/**
 * Send a message to the Digital Clone.
 * With a legacy key, the key authorizes the request. Without one (a returning,
 * signed-in recipient), the signed-in user's ID token does, via their portal link.
 */
export async function sendLegacyChatMessage(
    accessKey: string,
    legacyKey: string,
    message: string,
    history: ChatMessage[]
): Promise<string> {
    const response = await fetch(getApiUrl(), {
        method: 'POST',
        headers: legacyKey
            ? { 'Content-Type': 'application/json' }
            : await linkedAccountHeaders(),
        body: JSON.stringify({
            action: 'chat',
            accessKey,
            legacyKey,
            message,
            history,
        }),
    });

    const data = await response.json();

    if (!data.success) {
        throw new Error(data.error || 'Chat failed');
    }

    return data.data.response;
}

/**
 * Link a recipient's Firebase account to a legacy portal
 */
export async function linkLegacyAccount(
    accessKey: string,
    legacyKey: string,
    uid: string
): Promise<LegacyVerifyResponse> {
    const response = await fetch(getApiUrl(), {
        method: 'POST',
        headers: await linkedAccountHeaders(),
        body: JSON.stringify({
            action: 'link',
            accessKey,
            legacyKey,
            uid,
        }),
    });

    const data = await response.json();

    if (!data.success) {
        throw new Error(data.error || 'Failed to link account');
    }

    return data.data;
}

export interface LegacyAccessCheckResponse {
    hasAccess: boolean;
    ownerUid?: string;
    authorName?: string;
    recipientName?: string;
    dedicationMessage?: string;
}

/**
 * Check if a user already has access to a legacy portal
 */
export async function checkLegacyAccess(
    accessKey: string,
    uid: string
): Promise<LegacyAccessCheckResponse> {
    const response = await fetch(getApiUrl(), {
        method: 'POST',
        headers: await linkedAccountHeaders(),
        body: JSON.stringify({
            action: 'checkAccess',
            accessKey,
            uid,
        }),
    });

    const data = await response.json();

    if (!data.success) {
        throw new Error(data.error || 'Failed to check access');
    }

    return data.data;
}

/**
 * Fetch media (audio or image) for a single entry on demand
 */
export async function fetchLegacyMedia(
    accessKey: string,
    uid: string,
    entryId: string,
    mediaType: 'audio' | 'image'
): Promise<string> {
    const response = await fetch(getApiUrl(), {
        method: 'POST',
        headers: await linkedAccountHeaders(),
        body: JSON.stringify({
            action: 'getMedia',
            accessKey,
            uid,
            entryId,
            mediaType,
        }),
    });

    const data = await response.json();

    if (!data.success) {
        throw new Error(data.error || `Failed to fetch ${mediaType}`);
    }

    return data.data.url;
}

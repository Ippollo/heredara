/**
 * AI invite-only allowlist (alpha). Design and rollout: docs/ai-access.md.
 *
 * Only allowlisted users get any AI: processAIRequest's metered actions, the
 * onEntryChange background work (Mentor memory and the core-profile rebuild) and the
 * legacy portal chat (checked against the portal owner). Everyone else can still sign
 * up and record; entries save, but no model runs.
 *
 * Access is the doc users/{uid}/aiAccess/status with `granted: true`, written only by
 * the operator script (functions/scripts/grant-ai-access.ts) through the Admin SDK.
 * Clients can read their own doc but never write it (firestore.rules). It sits under
 * users/{uid}, so deleteAllUserData's recursiveDelete removes it with the account.
 *
 * The Remote Config boolean `feature_ai_allowlist_enforced` switches the check. It
 * fails closed: only an explicit false ('false' or false) turns enforcement off; a
 * missing or odd value, or a Remote Config failure, means enforced.
 */

import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';
import { DEFAULT_CONFIG, getRemoteConfigValue } from './config';

export const AI_ACCESS_COLLECTION = 'aiAccess';
export const AI_ACCESS_DOC = 'status';
export const AI_ALLOWLIST_FLAG = 'feature_ai_allowlist_enforced';
export const AI_WAITLIST_MESSAGE =
    "AI features are invite-only during the alpha. You're on the waitlist.";

/** Only boolean false or the string 'false' (any case, trimmed) means off. */
function isExplicitFalse(value: unknown): boolean {
    return value === false || (typeof value === 'string' && value.trim().toLowerCase() === 'false');
}

/** Whether the allowlist is enforced. Fails closed: any doubt means enforced. */
export async function isAllowlistEnforced(): Promise<boolean> {
    try {
        const value = await getRemoteConfigValue(
            AI_ALLOWLIST_FLAG,
            DEFAULT_CONFIG[AI_ALLOWLIST_FLAG] ?? true
        );
        return !isExplicitFalse(value);
    } catch (error: any) {
        logger.warn('[AiAccess] Could not read the allowlist switch; enforcing', {
            error: error?.message,
        });
        return true;
    }
}

/** Whether the user's allowlist doc says granted. Any error means no (fail closed). */
async function isGranted(uid: string): Promise<boolean> {
    try {
        const snap = await getFirestore()
            .collection('users')
            .doc(uid)
            .collection(AI_ACCESS_COLLECTION)
            .doc(AI_ACCESS_DOC)
            .get();
        return snap.exists === true && snap.data()?.granted === true;
    } catch (error: any) {
        logger.warn('[AiAccess] Could not read the access doc; refusing', {
            uid,
            error: error?.message,
        });
        return false;
    }
}

/** Whether the user may use AI. True for everyone while the allowlist is off. */
export async function hasAiAccess(uid: string): Promise<boolean> {
    if (!uid) return false;
    if (!(await isAllowlistEnforced())) return true;
    return isGranted(uid);
}

/** Throws permission-denied (details.reason 'ai-waitlist') unless the user has access. */
export async function assertAiAccess(uid: string): Promise<void> {
    if (!(await hasAiAccess(uid))) {
        throw new HttpsError('permission-denied', AI_WAITLIST_MESSAGE, { reason: 'ai-waitlist' });
    }
}

/** For the UI: whether this user may use AI, and whether the allowlist is on at all. */
export async function getAiAccessStatus(
    uid: string
): Promise<{ allowed: boolean; enforced: boolean }> {
    const enforced = await isAllowlistEnforced();
    const allowed = enforced ? await isGranted(uid) : true;
    return { allowed, enforced };
}

/**
 * Cloud Functions for Heredara
 *
 * Main entry point for Firebase Cloud Functions.
 * Handles AI requests, Remote Config caching, and background triggers.
 */

import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import * as logger from 'firebase-functions/logger';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import * as aiService from './aiService';

// Import from lib and handlers
import {
    handleAnalyzeEntry,
    handleAnalyzeTranscript,
    handleTranscribeEntry,
} from './handlers/entryHandlers';
import { handleGenerateMemoryScape } from './handlers/imageHandlers';
import {
    handleBiographerAnalysis,
    handleExtractLifeThemes,
    handleRefreshCoreProfile,
    handleAnalyzeWritingStyle,
    buildAndSaveCoreProfile,
} from './handlers/analysisHandlers';
import {
    isUsableEntry,
    isProfileRelevantChange,
    isDebounced,
    decideProfileRefresh,
} from './handlers/profileRefreshRules';
import { handleMentorChat } from './handlers/mentorHandlers';
import { syncEntryMemory } from './handlers/mentorMemory';
import { handleSemanticSearch } from './handlers/searchHandlers';
import {
    UNCOUNTED_ACTIONS,
    consumeUsage,
    getUsageSummary,
    groupForAction,
    refundUsage,
    tryConsumeProfileRebuild,
} from './src/usageLimits';
import { runWithUsageContext } from './src/usageCost';
import { assertAiAccess, getAiAccessStatus, hasAiAccess } from './src/aiAccess';
import { userAccountExists } from './accountDeletion';

// Re-export public API functions (separate file for better organization)
export { legacyPortalApi } from './legacyPublicApi';
export { onLegacyConfigChange } from './legacyPortalIndexSync';
export { onEntryDeleted } from './entryFileCleanup';
// Account deletion: the deleteAccount callable and the cleanupUserData Auth onDelete
// trigger (still v1), both running deleteAllUserData.
export { deleteAccount, cleanupUserData } from './accountDeletion';
// Logs each new account (uid only) for the operator's sign-up alert
export { logNewSignUp } from './signUpLog';

// Initialize Firebase Admin
if (!getApps().length) {
    initializeApp();
}

const apiKeySecret = defineSecret('GEMINI_API_KEY');

/**
 * Route a metered action to its handler. Every case here must have a group in
 * ACTION_GROUPS (src/usageLimits.ts); test/functions/usageLimits.wiring.test.ts checks.
 */
async function runAction(action: string, data: any, request: CallableRequest) {
    switch (action) {
        case 'analyzeEntry':
            return await handleAnalyzeEntry(data, request);
        case 'transcribeEntry':
            return await handleTranscribeEntry(data, request);
        case 'analyzeTranscript':
            return await handleAnalyzeTranscript(data, request);
        case 'biographerAnalysis':
            return await handleBiographerAnalysis(data);
        case 'generateMemoryScape':
            return await handleGenerateMemoryScape(data);
        case 'extractLifeThemes':
            return await handleExtractLifeThemes(data);
        case 'mentorChat':
            return await handleMentorChat(data, request);
        case 'semanticSearch':
            return await handleSemanticSearch(data);
        case 'refreshCoreProfile':
            return await handleRefreshCoreProfile(data, request);
        case 'analyzeWritingStyle':
            return await handleAnalyzeWritingStyle(data);
        default:
            throw new HttpsError('invalid-argument', 'Unknown action.');
    }
}

/** Actions in UNCOUNTED_ACTIONS: no model call, no usage counted. */
async function runUncountedAction(action: string, uid: string) {
    switch (action) {
        case 'getUsage':
            return { success: true, data: await getUsageSummary(uid) };
        case 'getAiAccess':
            // { allowed, enforced } for the UI (src/aiAccess.ts).
            return { success: true, data: await getAiAccessStatus(uid) };
        default:
            throw new HttpsError('invalid-argument', 'Unknown action.');
    }
}

/**
 * Unified Cloud Function to handle all AI requests
 * This keeps the API key secure on the server side
 */
export const processAIRequest = onCall(
    {
        secrets: [apiKeySecret],
        timeoutSeconds: 540,
        memory: '4GiB',
        maxInstances: 10,
        cors: true,
        enforceAppCheck: true,
    },
    async (request: CallableRequest) => {
        // Verify App Check token
        if (!request.app) {
            logger.warn('App Check verification failed - request.app is undefined');
            throw new HttpsError(
                'unauthenticated',
                'App Check verification failed. Unauthorized request.'
            );
        }

        // App Check proves the call came from our app build, not that a user is
        // signed in — every action here calls a metered AI provider, so an
        // unauthenticated caller could still run up cost/abuse against Gemini.
        // Require a signed-in user for all of them.
        if (!request.auth) {
            logger.warn('Rejected processAIRequest call with no auth context', {
                action: request.data?.action,
            });
            throw new HttpsError('unauthenticated', 'You must be signed in to use this feature.');
        }

        // Build the shared client (cached in aiService, so this is cheap after the first call).
        try {
            // Under Vertex AI the key is unused; outside it, an empty key throws.
            aiService.getConfiguredGenAIClient(apiKeySecret.value());
        } catch (e) {
            logger.error('Failed to initialize GoogleGenAI:', e);
            throw new HttpsError(
                'internal',
                'Server configuration error: AI client could not be initialized.'
            );
        }

        try {
            const raw: unknown = request.data;
            if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
                throw new HttpsError('invalid-argument', 'The request must be an object.');
            }
            const { action, ...data } = raw as Record<string, unknown>;

            if (typeof action !== 'string' || !action.trim()) {
                throw new HttpsError('invalid-argument', 'An action is required.');
            }

            const cleanAction = action.trim();
            logger.info(`Processing AI request. Action: "${cleanAction.slice(0, 64)}"`);

            // getUsage and getAiAccess call no model, are not counted, and are open to
            // users who are not on the AI allowlist.
            if (UNCOUNTED_ACTIONS.has(cleanAction)) {
                return await runUncountedAction(cleanAction, request.auth.uid);
            }

            // Every metered action counts against its group before its handler runs
            // (src/usageLimits.ts). An action with no group is refused here, uncounted.
            const group = groupForAction(cleanAction);
            if (!group) {
                throw new HttpsError('invalid-argument', 'Unknown action.');
            }
            const uid = request.auth.uid;
            // AI is invite-only (src/aiAccess.ts). Checked before counting, so a
            // waitlisted call never uses a cap slot. Throws permission-denied with
            // details.reason 'ai-waitlist'; the catch below passes it through unchanged.
            await assertAiAccess(uid);
            const ticket = await consumeUsage(uid, group);
            try {
                return await runWithUsageContext({ uid, feature: cleanAction }, () =>
                    runAction(cleanAction, data, request)
                );
            } catch (handlerError) {
                // Our failure, not the user's: give the slot back (best effort).
                await refundUsage(ticket);
                throw handlerError;
            }
        } catch (error: any) {
            logger.error('Error processing request:', error);
            // Keep the code of errors a handler chose on purpose (e.g. failed-precondition).
            if (error instanceof HttpsError) throw error;
            // Anything else is ours: the full error is in the log above; the client gets
            // a fixed message, never internal error text.
            throw new HttpsError('internal', 'Something went wrong. Please try again.');
        }
    }
);

/**
 * Firestore trigger: the one automatic core-profile refresh. It runs after an entry is
 * finished (processing -> done), edited in a way the profile sees, or deleted. It does
 * nothing while an entry is still processing. Whether to rebuild is decided by the pure
 * rules in handlers/profileRefreshRules.ts, then capped per day (profileRebuild in
 * src/usageLimits.ts). The same relevant writes also keep the Mentor's memory of the
 * entry (its embedding) up to date.
 */
export const onEntryChange = onDocumentWritten(
    {
        document: 'users/{userId}/entries/{entryId}',
        secrets: [apiKeySecret],
        timeoutSeconds: 540,
        memory: '1GiB',
    },
    async (event) => {
        const uid = event.params.userId;
        if (!uid) {
            logger.warn('[Archivist] Entry has no userId, skipping');
            return;
        }

        const before = event.data?.before?.data();
        const after = event.data?.after?.data();

        if (after?.isProcessing === true) {
            logger.info('[Archivist] Skipping (entry still processing)', { uid });
            return;
        }
        if (!isProfileRelevantChange(before, after)) {
            logger.info('[Archivist] Skipping (no profile-relevant change)', { uid });
            return;
        }

        // AI is invite-only (src/aiAccess.ts): for a user not on the allowlist, skip both
        // the Mentor memory sync and the profile rebuild, silently.
        if (!(await hasAiAccess(uid))) {
            logger.info('[Archivist] Skipping (user not on the AI allowlist)', { uid });
            return;
        }

        // The Mentor's memory of this entry (handlers/mentorMemory.ts). Its failure is
        // logged and never stops the profile refresh below.
        try {
            aiService.getConfiguredGenAIClient(apiKeySecret.value());
            const memoryResult = await runWithUsageContext(
                { uid, feature: 'mentorMemory', shouldWrite: () => userAccountExists(uid) },
                () => syncEntryMemory(uid, event.params.entryId, after)
            );
            logger.info('[MentorMemory] Entry memory synced', { uid, result: memoryResult });
        } catch (error: any) {
            logger.warn('[MentorMemory] Could not update the entry memory', {
                uid,
                error: error.message,
            });
        }

        const profileDoc = await getFirestore().collection('user_profiles').doc(uid).get();
        const existingProfile = profileDoc.data()?.coreProfile;

        // Short debounce to absorb bursts of writes
        if (isDebounced(existingProfile, Date.now())) {
            logger.info('[Archivist] Skipping (debounced)', { uid });
            return;
        }

        const entriesSnapshot = await getFirestore()
            .collection('users')
            .doc(uid)
            .collection('entries')
            .orderBy('createdAt', 'desc')
            .limit(50)
            .get();

        // Only finished, readable entries go to the model and into the count
        const entries = entriesSnapshot.docs
            .map((doc) => ({ id: doc.id, ...doc.data() }))
            .filter((e) => isUsableEntry(e));

        const decision = decideProfileRefresh(entries.length, existingProfile, Date.now());
        if (!decision.run) {
            logger.info('[Archivist] Skipping profile rebuild', {
                uid,
                reason: decision.reason,
                usableEntries: entries.length,
            });
            return;
        }

        // The daily profileRebuild cap (src/usageLimits.ts). At the cap, or if the check
        // fails, the rebuild is skipped silently: the user never sees an error. No refund
        // when a rebuild fails, so a rebuild that keeps failing stays bounded too.
        const usage = await tryConsumeProfileRebuild(uid);
        if (!usage.allowed) {
            logger.info('[Archivist] Skipping profile rebuild (usage cap)', {
                uid,
                reason: usage.reason,
            });
            return;
        }

        try {
            // Initialize AI service (Vertex AI when enabled: keeps entries on the ZDR path)
            aiService.getConfiguredGenAIClient(apiKeySecret.value());

            const profile = await runWithUsageContext(
                { uid, feature: 'profileRebuild', shouldWrite: () => userAccountExists(uid) },
                () => buildAndSaveCoreProfile(uid, entries)
            );

            logger.info('[Archivist] Background profile update complete', {
                uid,
                reason: decision.reason,
                entryCount: entries.length,
                themes: profile.lifeThemes?.length || 0,
            });
        } catch (error: any) {
            logger.error('[Archivist] Failed to generate profile', { uid, error: error.message });
        }
    }
);

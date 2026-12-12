/**
 * Per-user AI usage limits (design: docs/ai-usage-limits.md).
 *
 * Every metered action is counted against a group with a daily cap (UTC day) and, for
 * images, a monthly cap. Counters live at users/{uid}/aiUsage/{YYYY-MM-DD} and
 * users/{uid}/aiUsage/m-{YYYY-MM}; the client can read them but not write them
 * (firestore.rules). Everything is under users/{uid}, so deleteAllUserData's
 * recursiveDelete of users/{uid} removes it with the account.
 *
 * - The defaults are below. The Remote Config parameter `ai_usage_limits` (JSON, e.g.
 *   {"image":{"day":20}}) is merged over them. Invalid JSON or a failed Remote Config
 *   read falls back to the defaults with a warning; limits never switch off.
 * - A cap of 0 turns that group off.
 * - consumeUsage checks and counts in one transaction before the model call. At the cap
 *   it throws HttpsError('resource-exhausted') with { group, cap, period, resetsAt } as
 *   details. If the check itself fails, the call is refused (fail closed).
 * - refundUsage gives the slot back (best effort) when the handler throws.
 */

import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';
import { getRemoteConfigValue } from './config';

export const USAGE_GROUPS = [
    'transcribe',
    'analyze',
    'mentor',
    'search',
    'insight',
    'image',
    'portalChat',
    'profileRebuild',
] as const;
export type UsageGroup = (typeof USAGE_GROUPS)[number];

export interface GroupLimit {
    /** Calls per UTC day. 0 turns the group off. */
    day: number;
    /** Calls per UTC month, where the group has a monthly cap. */
    month?: number;
}
export type UsageLimits = Record<UsageGroup, GroupLimit>;

/** The caps approved on 2026-12-02 (docs/ai-usage-limits.md, section 2). */
export const DEFAULT_USAGE_LIMITS: Readonly<UsageLimits> = Object.freeze({
    transcribe: { day: 10 },
    analyze: { day: 20 },
    mentor: { day: 75 },
    search: { day: 25 },
    insight: { day: 10 },
    image: { day: 5, month: 100 },
    portalChat: { day: 50 },
    profileRebuild: { day: 6 },
});

export const USAGE_LIMITS_CONFIG_KEY = 'ai_usage_limits';
export const USAGE_COLLECTION = 'aiUsage';
/** Old counter documents can be removed by a Firestore TTL policy on this field. */
export const USAGE_EXPIRE_FIELD = 'expireAt';
export const EXPIRE_AFTER_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * The group each processAIRequest action counts against. Every case in the
 * processAIRequest switch must be here (or in UNCOUNTED_ACTIONS); an action missing from
 * both is refused before any handler runs, and a unit test fails.
 */
export const ACTION_GROUPS: Readonly<Record<string, UsageGroup>> = Object.freeze({
    transcribeEntry: 'transcribe',
    analyzeTranscript: 'analyze',
    analyzeEntry: 'analyze',
    mentorChat: 'mentor',
    semanticSearch: 'search',
    biographerAnalysis: 'insight',
    extractLifeThemes: 'insight',
    refreshCoreProfile: 'insight',
    analyzeWritingStyle: 'insight',
    generateMemoryScape: 'image',
});

/** The group an action counts against, or undefined (own keys only, never the prototype). */
export function groupForAction(action: string): UsageGroup | undefined {
    return Object.prototype.hasOwnProperty.call(ACTION_GROUPS, action)
        ? ACTION_GROUPS[action]
        : undefined;
}

/**
 * Actions that call no model and are not counted. They are open to every signed-in
 * user, including those not on the AI allowlist (src/aiAccess.ts).
 */
export const UNCOUNTED_ACTIONS: ReadonlySet<string> = new Set(['getUsage', 'getAiAccess']);

/** Words for the limit message: "You've reached today's limit for {label} ({cap})." */
const GROUP_LABELS: Record<UsageGroup, string> = {
    transcribe: 'transcriptions',
    analyze: 'entry analyses',
    mentor: 'Mentor messages',
    search: 'journal searches',
    insight: 'insights',
    image: 'images',
    portalChat: 'portal chat messages',
    profileRebuild: 'profile updates',
};

export const PORTAL_CHAT_LIMIT_MESSAGE =
    "This portal has reached today's chat limit. Please try again tomorrow.";
export const USAGE_CHECK_FAILED_MESSAGE = 'Try again in a moment.';

// ---- Time keys (all UTC) ------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0');

/** The UTC day key, YYYY-MM-DD. */
export function dayKey(now: number): string {
    return new Date(now).toISOString().slice(0, 10);
}

/** The UTC month document id, m-YYYY-MM. */
export function monthKey(now: number): string {
    const d = new Date(now);
    return `m-${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** The next UTC midnight after now, as an ISO timestamp. */
export function dayResetsAt(now: number): string {
    const d = new Date(now);
    return new Date(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
    ).toISOString();
}

/** The first moment of the next UTC month, as an ISO timestamp. */
export function monthResetsAt(now: number): string {
    const d = new Date(now);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
}

// ---- Limits -------------------------------------------------------------------------

function cloneDefaults(): UsageLimits {
    const out = {} as UsageLimits;
    for (const g of USAGE_GROUPS) out[g] = { ...DEFAULT_USAGE_LIMITS[g] };
    return out;
}

const isCap = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * Merge a Remote Config override over the defaults. Groups and fields that are not
 * valid are ignored with a warning; the rest of the override still applies.
 */
export function mergeUsageLimits(raw: unknown): UsageLimits {
    const limits = cloneDefaults();
    if (raw === undefined || raw === null || raw === '') return limits;

    let parsed: unknown = raw;
    if (typeof raw === 'string') {
        try {
            parsed = JSON.parse(raw);
        } catch {
            logger.warn('[UsageLimits] ai_usage_limits is not valid JSON; using the defaults');
            return limits;
        }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        logger.warn('[UsageLimits] ai_usage_limits is not a JSON object; using the defaults');
        return limits;
    }

    for (const [group, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (!(USAGE_GROUPS as readonly string[]).includes(group)) {
            logger.warn('[UsageLimits] Ignoring an unknown group in ai_usage_limits', { group });
            continue;
        }
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            logger.warn('[UsageLimits] Ignoring a group that is not an object', { group });
            continue;
        }
        const target = limits[group as UsageGroup];
        for (const field of ['day', 'month'] as const) {
            if (!(field in value)) continue;
            const cap = (value as Record<string, unknown>)[field];
            if (isCap(cap)) {
                target[field] = Math.floor(cap);
            } else {
                logger.warn('[UsageLimits] Ignoring an invalid cap in ai_usage_limits', {
                    group,
                    field,
                });
            }
        }
    }
    return limits;
}

/** The caps in force: the defaults with the Remote Config override merged over them. */
export async function getUsageLimits(): Promise<UsageLimits> {
    try {
        const raw = await getRemoteConfigValue(USAGE_LIMITS_CONFIG_KEY, '');
        return mergeUsageLimits(raw);
    } catch (error: any) {
        logger.warn('[UsageLimits] Could not read ai_usage_limits; using the defaults', {
            error: error?.message,
        });
        return cloneDefaults();
    }
}

// ---- Check and count ----------------------------------------------------------------

/** What consumeUsage counted, so refundUsage can give back exactly that. */
export interface UsageTicket {
    uid: string;
    group: UsageGroup;
    day: string;
    month?: string;
}

export interface UsageLimitDetails {
    group: UsageGroup;
    cap: number;
    period: 'day' | 'month';
    /** When the counter resets (ISO, UTC); the client shows it in local time. */
    resetsAt: string;
}

function usageCollection(uid: string) {
    return getFirestore().collection('users').doc(uid).collection(USAGE_COLLECTION);
}

const countOf = (data: Record<string, any> | undefined, group: UsageGroup): number => {
    const n = data?.[group];
    return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};

function limitMessage(details: UsageLimitDetails, now: number): string {
    const label = GROUP_LABELS[details.group];
    if (details.cap === 0) {
        const capitalized = label.charAt(0).toUpperCase() + label.slice(1);
        return `${capitalized} are turned off for now.`;
    }
    if (details.period === 'month') {
        const resets = new Date(monthResetsAt(now)).toLocaleDateString('en-US', {
            month: 'long',
            day: 'numeric',
            timeZone: 'UTC',
        });
        return `You've reached this month's limit for ${label} (${details.cap}). It resets on ${resets}.`;
    }
    // The server can't know the user's time zone; the client rebuilds the message with
    // the local time from details.resetsAt.
    return `You've reached today's limit for ${label} (${details.cap}). It resets at midnight UTC.`;
}

/** Thrown inside the transaction when a cap is reached. */
class UsageLimitReached extends Error {
    constructor(public details: UsageLimitDetails) {
        super('usage limit reached');
    }
}

/**
 * Check the group's caps and count one call, in one transaction. Throws
 * HttpsError('resource-exhausted') at the cap, and HttpsError('unavailable') if the
 * check itself fails, so a call is never let through uncounted.
 */
export async function consumeUsage(
    uid: string,
    group: UsageGroup,
    now: number = Date.now()
): Promise<UsageTicket> {
    const limits = await getUsageLimits();
    const limit = limits[group];
    const ticket: UsageTicket = { uid, group, day: dayKey(now) };
    if (limit.month !== undefined) ticket.month = monthKey(now);

    // A cap of 0 turns the group off; no need to read the counters.
    if (limit.day === 0 || limit.month === 0) {
        const details: UsageLimitDetails = {
            group,
            cap: 0,
            period: limit.day === 0 ? 'day' : 'month',
            resetsAt: limit.day === 0 ? dayResetsAt(now) : monthResetsAt(now),
        };
        logger.info('[UsageLimits] Group is turned off', { uid, group });
        throw new HttpsError('resource-exhausted', limitMessage(details, now), details);
    }

    try {
        const db = getFirestore();
        const col = usageCollection(uid);
        const dayRef = col.doc(ticket.day);
        const monthRef = ticket.month ? col.doc(ticket.month) : null;

        await db.runTransaction(async (tx) => {
            // All reads before any write (a Firestore transaction rule).
            const daySnap = await tx.get(dayRef);
            const monthSnap = monthRef ? await tx.get(monthRef) : null;

            // The month cap first: when it is spent, waiting for tomorrow doesn't help.
            if (monthRef && countOf(monthSnap?.data(), group) >= (limit.month as number)) {
                throw new UsageLimitReached({
                    group,
                    cap: limit.month as number,
                    period: 'month',
                    resetsAt: monthResetsAt(now),
                });
            }
            if (countOf(daySnap.data(), group) >= limit.day) {
                throw new UsageLimitReached({
                    group,
                    cap: limit.day,
                    period: 'day',
                    resetsAt: dayResetsAt(now),
                });
            }

            const stamp = {
                updatedAt: FieldValue.serverTimestamp(),
                [USAGE_EXPIRE_FIELD]: new Date(Date.parse(dayResetsAt(now)) + EXPIRE_AFTER_MS),
            };
            tx.set(dayRef, { [group]: FieldValue.increment(1), ...stamp }, { merge: true });
            if (monthRef) {
                tx.set(
                    monthRef,
                    {
                        [group]: FieldValue.increment(1),
                        updatedAt: stamp.updatedAt,
                        [USAGE_EXPIRE_FIELD]: new Date(
                            Date.parse(monthResetsAt(now)) + EXPIRE_AFTER_MS
                        ),
                    },
                    { merge: true }
                );
            }
        });
    } catch (error: any) {
        if (error instanceof UsageLimitReached) {
            logger.info('[UsageLimits] Cap reached', {
                uid,
                group,
                period: error.details.period,
                cap: error.details.cap,
            });
            throw new HttpsError(
                'resource-exhausted',
                limitMessage(error.details, now),
                error.details
            );
        }
        logger.error('[UsageLimits] Usage check failed; refusing the call', {
            uid,
            group,
            error: error?.message,
        });
        throw new HttpsError('unavailable', USAGE_CHECK_FAILED_MESSAGE);
    }
    return ticket;
}

/**
 * Give back the slot a ticket counted (best effort; never throws). Uses update, so it
 * never creates a counter document (e.g. after the account was deleted).
 */
export async function refundUsage(ticket: UsageTicket): Promise<void> {
    const col = usageCollection(ticket.uid);
    const refs = [col.doc(ticket.day), ...(ticket.month ? [col.doc(ticket.month)] : [])];
    await Promise.all(
        refs.map(async (ref) => {
            try {
                await ref.update({
                    [ticket.group]: FieldValue.increment(-1),
                    updatedAt: FieldValue.serverTimestamp(),
                });
            } catch (error: any) {
                logger.warn('[UsageLimits] Could not refund a usage slot', {
                    uid: ticket.uid,
                    group: ticket.group,
                    doc: ref.id,
                    error: error?.message,
                });
            }
        })
    );
}

// ---- Portal chat (card D wires this into legacyPublicApi.ts) -----------------------

export type PortalChatUsageResult =
    | { ok: true; ticket: UsageTicket }
    | { ok: false; reason: 'limit'; message: string; details: UsageLimitDetails }
    | { ok: false; reason: 'unavailable'; message: string };

/**
 * Count one legacy portal chat message against the portal owner's `portalChat` cap
 * (all recipients together). Never throws: at the cap the endpoint should answer 429
 * with `message`; when the check fails (fail closed) it should answer 503. On a failed
 * model call, pass the ticket to refundUsage.
 */
export async function consumePortalChatUsage(
    ownerUid: string,
    now: number = Date.now()
): Promise<PortalChatUsageResult> {
    try {
        return { ok: true, ticket: await consumeUsage(ownerUid, 'portalChat', now) };
    } catch (error: any) {
        if (error instanceof HttpsError && error.code === 'resource-exhausted') {
            return {
                ok: false,
                reason: 'limit',
                message: PORTAL_CHAT_LIMIT_MESSAGE,
                details: error.details as UsageLimitDetails,
            };
        }
        return { ok: false, reason: 'unavailable', message: USAGE_CHECK_FAILED_MESSAGE };
    }
}

// ---- Background profile rebuild ---------------------------------------------------

/**
 * For the onEntryChange trigger: count one automatic profile rebuild. Returns false at
 * the cap or when the check fails (fail closed); never throws, so the trigger can skip
 * the rebuild silently.
 */
export async function tryConsumeProfileRebuild(
    uid: string,
    now: number = Date.now()
): Promise<{ allowed: boolean; reason?: 'limit' | 'unavailable' }> {
    try {
        await consumeUsage(uid, 'profileRebuild', now);
        return { allowed: true };
    } catch (error: any) {
        const limited = error instanceof HttpsError && error.code === 'resource-exhausted';
        return { allowed: false, reason: limited ? 'limit' : 'unavailable' };
    }
}

// ---- getUsage -----------------------------------------------------------------------

export interface UsageSummary {
    /** The UTC day the counts are for (YYYY-MM-DD). */
    day: string;
    /** Next UTC midnight (ISO); the client shows it in local time. */
    resetsAt: string;
    /** Today's count and cap per group. */
    groups: Record<UsageGroup, { used: number; cap: number }>;
    /** This month's count and cap for the groups with a monthly cap (images). */
    month: {
        resetsAt: string;
        groups: Partial<Record<UsageGroup, { used: number; cap: number }>>;
    };
}

/** The getUsage action: counts and caps, no model call, not counted. */
export async function getUsageSummary(
    uid: string,
    now: number = Date.now()
): Promise<UsageSummary> {
    const limits = await getUsageLimits();
    const day = dayKey(now);
    let dayData: Record<string, any> | undefined;
    let monthData: Record<string, any> | undefined;
    try {
        const col = usageCollection(uid);
        const [daySnap, monthSnap] = await Promise.all([
            col.doc(day).get(),
            col.doc(monthKey(now)).get(),
        ]);
        dayData = daySnap.data();
        monthData = monthSnap.data();
    } catch (error: any) {
        logger.error('[UsageLimits] Could not read usage', { uid, error: error?.message });
        throw new HttpsError('unavailable', USAGE_CHECK_FAILED_MESSAGE);
    }

    const groups = {} as UsageSummary['groups'];
    const monthGroups: UsageSummary['month']['groups'] = {};
    for (const g of USAGE_GROUPS) {
        groups[g] = { used: countOf(dayData, g), cap: limits[g].day };
        const monthCap = limits[g].month;
        if (monthCap !== undefined) monthGroups[g] = { used: countOf(monthData, g), cap: monthCap };
    }
    return {
        day,
        resetsAt: dayResetsAt(now),
        groups,
        month: { resetsAt: monthResetsAt(now), groups: monthGroups },
    };
}

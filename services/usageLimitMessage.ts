/**
 * usageLimitMessage - Turns the server's AI usage-limit errors into a message for the user.
 *
 * The server (functions/src/usageLimits.ts) throws `resource-exhausted` at a cap, with
 * { group, cap, period, resetsAt } in `details`, and `unavailable` when its usage check
 * itself fails. The server's own text says "midnight UTC" because it does not know the
 * user's time zone, so the message is rebuilt here with the reset time in local time.
 *
 * It also recognises the invite-only allowlist error (functions/src/aiAccess.ts):
 * `permission-denied` with details `{ reason: 'ai-waitlist' }`. Any other
 * `permission-denied` is not a waitlist error.
 *
 * Errors are looked up through `.cause` as well, because callers wrap them
 * (for example "Entry analysis failed: ..."). Wrappers must keep `cause`.
 */

export type UsageGroup =
    | 'transcribe'
    | 'analyze'
    | 'mentor'
    | 'search'
    | 'insight'
    | 'image'
    | 'portalChat'
    | 'profileRebuild';

/** Words for "You've reached today's limit for {label} ({cap})." */
export const USAGE_GROUP_LABELS: Record<UsageGroup, string> = {
    transcribe: 'transcriptions',
    analyze: 'entry analyses',
    mentor: 'Mentor messages',
    search: 'Journal searches',
    insight: 'insights',
    image: 'images',
    portalChat: 'portal chat messages',
    profileRebuild: 'profile updates',
};

export const USAGE_UNAVAILABLE_MESSAGE = 'Try again in a moment.';

/** The server's waitlist text (without the "recordings are saved" note). */
export const AI_WAITLIST_BASE_MESSAGE =
    "AI features are invite-only during the alpha. You're on the waitlist.";
export const AI_WAITLIST_MESSAGE = `${AI_WAITLIST_BASE_MESSAGE} Your recordings are saved.`;

interface LimitDetails {
    group?: string;
    cap?: number;
    period?: 'day' | 'month';
    resetsAt?: string;
}

interface CodedError {
    code?: unknown;
    message?: unknown;
    details?: unknown;
    cause?: unknown;
}

const codeIs = (error: CodedError, name: string) =>
    error.code === name || error.code === `functions/${name}`;

/** The error in the cause chain that carries the given code, if any. */
export function findByCode(error: unknown, name: string): CodedError | null {
    let current: unknown = error;
    for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
        const candidate = current as CodedError;
        if (codeIs(candidate, name)) return candidate;
        current = candidate.cause;
    }
    return null;
}

/**
 * Whether a call ended with no readable reply: the connection dropped, or the server
 * stopped. The Functions SDK then sets the message to the bare code; an error our server
 * sends always has its own message.
 */
export function isNoResponseError(error: unknown): boolean {
    const found = findByCode(error, 'internal') as { message?: unknown } | null;
    return found?.message === 'internal';
}

/** The waitlist error in the cause chain, if any (permission-denied with reason ai-waitlist). */
function findWaitlist(error: unknown): CodedError | null {
    let current: unknown = error;
    for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
        const candidate = current as CodedError;
        const details = candidate.details as { reason?: unknown } | null | undefined;
        if (
            codeIs(candidate, 'permission-denied') &&
            details &&
            typeof details === 'object' &&
            details.reason === 'ai-waitlist'
        ) {
            return candidate;
        }
        current = candidate.cause;
    }
    return null;
}

/** Whether the error is the server's "invite-only, you're on the waitlist" refusal. */
export const isAiWaitlistError = (error: unknown): boolean => findWaitlist(error) !== null;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

const timeText = (d: Date) =>
    d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dateText = (d: Date) => d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });

/** What follows "resets", in local time: "at 7:00 PM", "tomorrow at 7:00 PM", "on January 1 at 7:00 PM". */
export function formatResetTime(resetsAt: string | Date, now: Date = new Date()): string {
    const reset = resetsAt instanceof Date ? resetsAt : new Date(resetsAt);
    if (Number.isNaN(reset.getTime())) return '';
    const dayDiff = Math.round((startOfDay(reset) - startOfDay(now)) / 86400000);
    if (dayDiff <= 0) return `at ${timeText(reset)}`;
    if (dayDiff === 1) return `tomorrow at ${timeText(reset)}`;
    return `on ${dateText(reset)} at ${timeText(reset)}`;
}

/**
 * What follows "Resets" for a reset less than a day or so away: "in 20 minutes", "in 5 hours".
 * Minutes (rounded up, at least 1) under an hour, then the nearest whole hour.
 */
export function formatResetIn(resetsAt: string | Date, now: Date = new Date()): string {
    const reset = resetsAt instanceof Date ? resetsAt : new Date(resetsAt);
    if (Number.isNaN(reset.getTime())) return '';
    const msLeft = reset.getTime() - now.getTime();
    const minutes = Math.max(1, Math.ceil(msLeft / 60000));
    if (minutes < 60) return `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
    const hours = Math.max(1, Math.round(msLeft / 3600000));
    return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

/** "January 1" (local date), with the time added when it is not local midnight. */
export function formatResetDate(resetsAt: string | Date): string {
    const reset = resetsAt instanceof Date ? resetsAt : new Date(resetsAt);
    if (Number.isNaN(reset.getTime())) return '';
    const atMidnight = reset.getHours() === 0 && reset.getMinutes() === 0;
    return atMidnight ? dateText(reset) : `${dateText(reset)} at ${timeText(reset)}`;
}

/** The message for a limit, usage-check or waitlist error, or null for any other error. */
export function getUsageLimitMessage(error: unknown, now: Date = new Date()): string | null {
    if (isAiWaitlistError(error)) return AI_WAITLIST_MESSAGE;
    if (findByCode(error, 'unavailable')) return USAGE_UNAVAILABLE_MESSAGE;

    const limit = findByCode(error, 'resource-exhausted');
    if (!limit) return null;

    const serverMessage = typeof limit.message === 'string' ? limit.message : '';
    const details = (limit.details ?? {}) as LimitDetails;
    const label = USAGE_GROUP_LABELS[details.group as UsageGroup];
    if (!label || typeof details.cap !== 'number') {
        return serverMessage || 'You have reached a usage limit. Try again later.';
    }
    // A cap of 0 means the group is turned off; the server says so already.
    if (details.cap === 0) return serverMessage || `${label} are turned off for now.`;
    if (!details.resetsAt) return serverMessage;

    if (details.period === 'month') {
        const when = formatResetDate(details.resetsAt);
        return `You've reached this month's limit for ${label} (${details.cap}). It resets on ${when}.`;
    }
    const when = formatResetTime(details.resetsAt, now);
    return `You've reached today's limit for ${label} (${details.cap}). It resets ${when}.`;
}

/** Whether the error is a usage-limit, waitlist or failed usage-check error. */
export const isUsageLimitError = (error: unknown): boolean => getUsageLimitMessage(error) !== null;

/** The limit message when there is one, otherwise the fallback text. */
export const usageLimitMessageOr = (error: unknown, fallback: string): string =>
    getUsageLimitMessage(error) ?? fallback;

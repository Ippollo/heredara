/**
 * Which accounts have no AI access, for grant-ai-access.ts --waitlist. Pure: no
 * Firebase calls, so tests can import it without running the script.
 */

export interface WaitlistAccount {
    uid: string;
    email?: string;
    emailVerified: boolean;
    disabled: boolean;
    /** When the Auth user signed up (`metadata.creationTime`). */
    creationTime: string;
}

/** The fields of users/{uid}/aiAccess/status that matter here. */
export interface AccessStatus {
    granted?: unknown;
    revokedAt?: unknown;
}

const signedUpAt = (account: WaitlistAccount): number => {
    const time = Date.parse(account.creationTime);
    return Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time;
};

/** YYYY-MM-DD in UTC. */
const signUpDate = (account: WaitlistAccount): string => {
    const time = Date.parse(account.creationTime);
    return Number.isNaN(time) ? 'unknown date' : new Date(time).toISOString().slice(0, 10);
};

/**
 * A count header, then one line per account without granted: true, oldest sign-up
 * first: uid, email, sign-up date and, where they apply, (revoked, unverified, disabled).
 */
export function formatWaitlist(
    project: string,
    accounts: WaitlistAccount[],
    statuses: ReadonlyMap<string, AccessStatus>
): string[] {
    const waiting = accounts
        .filter((a) => statuses.get(a.uid)?.granted !== true)
        .sort((a, b) => signedUpAt(a) - signedUpAt(b) || a.uid.localeCompare(b.uid));

    const lines = waiting.map((account) => {
        const notes = [
            statuses.get(account.uid)?.revokedAt ? 'revoked' : '',
            account.email && !account.emailVerified ? 'unverified' : '',
            account.disabled ? 'disabled' : '',
        ].filter(Boolean);
        const suffix = notes.length ? `  (${notes.join(', ')})` : '';
        return `  ${account.uid}  ${account.email ?? 'no email'}  ${signUpDate(account)}${suffix}`;
    });

    return [`Accounts without AI access in ${project}: ${waiting.length}`, ...lines];
}

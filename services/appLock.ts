/**
 * App lock: a 4-digit PIN that hides the app behind a lock screen.
 *
 * The PIN does not encrypt anything. Only a salted SHA-256 hash of it (the
 * "validator") is kept, in the user profile (`users/{uid}.security`) and in
 * localStorage, so the lock follows the user to a new device. The format is the
 * one the app has always used, so passcodes set before this change keep working.
 */

export const PIN_LENGTH = 4;

/** Random 16-byte salt, as hex. */
export const generateSalt = (): string => {
    const array = new Uint8Array(16);
    crypto.getRandomValues(array);
    return Array.from(array)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
};

/** SHA-256 of `pin + salt`, as hex. */
export const computeValidator = async (pin: string, salt: string): Promise<string> => {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pin + salt));
    return Array.from(new Uint8Array(hash))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
};

export const isValidPin = (pin: string): boolean => new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);

/** Whether `pin` matches the stored salt and validator. */
export const checkPin = async (
    pin: string,
    salt: string | null | undefined,
    validator: string | null | undefined
): Promise<boolean> => {
    if (!salt || !validator || !isValidPin(pin)) return false;
    return (await computeValidator(pin, salt)) === validator;
};

/** localStorage keys for a user's lock settings (unchanged from earlier versions). */
export const lockStorageKeys = (uid: string) => ({
    salt: `vocal_journal_salt_${uid}`,
    validator: `vocal_journal_validator_${uid}`,
});

/**
 * The one-time "Your account was deleted" notice on the signed-out screen.
 *
 * accountService.finishAccountDeletion sets the flag in sessionStorage just before it
 * reloads the page; App reads it on the signed-out screen and clears it once shown.
 * Kept free of Firebase imports so App can use it without loading the SDK.
 */

const KEY = 'heredara_account_deleted_notice';

export const setAccountDeletedNotice = (): void => {
    try {
        sessionStorage.setItem(KEY, '1');
    } catch {
        // No notice then.
    }
};

/** Whether the notice is pending. Reading does not clear it (see clearAccountDeletedNotice). */
export const hasAccountDeletedNotice = (): boolean => {
    try {
        return sessionStorage.getItem(KEY) === '1';
    } catch {
        return false;
    }
};

export const clearAccountDeletedNotice = (): void => {
    try {
        sessionStorage.removeItem(KEY);
    } catch {
        // Nothing to clear.
    }
};

/**
 * Logs each new account, so a Google Cloud log-based alert can email the operator.
 * AI is invite-only, so someone new waits until access is granted; see
 * docs/ai-access.md for the alert setup.
 *
 * Only the uid is logged: no email, name or journal content.
 * `scripts/grant-ai-access.ts --waitlist` shows who it is.
 */
import * as functions from 'firebase-functions/v1';
import * as logger from 'firebase-functions/logger';

/** The alert's log query searches for this text. Changing it silently stops the alert. */
export const NEW_SIGN_UP_MESSAGE = '[SignUp] New account';

/** Auth trigger (v1, like cleanupUserData): runs once an account is created, by any method. */
export const logNewSignUp = functions.auth.user().onCreate((user) => {
    logger.info(NEW_SIGN_UP_MESSAGE, { uid: user.uid });
});

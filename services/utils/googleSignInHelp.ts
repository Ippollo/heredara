/**
 * What to tell the person when "Continue with Google" fails, and detection of the
 * in-app browsers (social apps, Android WebView) where Google often blocks sign-in.
 */

export const IN_APP_BROWSER_MESSAGE =
    "Google sign-in often doesn't work inside other apps. Use your email below, or open this page in Safari or Chrome.";

const POPUP_BLOCKED_MESSAGE =
    'Your browser blocked the Google window. Allow pop-ups for this site and try again, or use your email below.';
const NETWORK_MESSAGE = "Can't reach the server. Check your connection.";
const TOO_MANY_REQUESTS_MESSAGE = 'Too many attempts. Try again later.';
const UNSUPPORTED_BROWSER_MESSAGE =
    "Google sign-in doesn't work in this browser. Use your email below, or open this page in Safari or Chrome.";
const GENERIC_MESSAGE = "Google sign-in didn't work. Try again, or use your email below.";

// Only explicit markers. Guesses (e.g. an iPhone without "Safari") would also match the
// installed home-screen app.
const IN_APP_BROWSER_PATTERN = /LinkedInApp|FBAN|FBAV|FB_IAB|Instagram|; wv\)/;

export const isInAppBrowser = (userAgent: string = navigator.userAgent): boolean =>
    IN_APP_BROWSER_PATTERN.test(userAgent);

/** Returns null when there is nothing to show (the person closed the Google window). */
export const googleSignInErrorMessage = (
    error: unknown,
    inApp: boolean = isInAppBrowser()
): string | null => {
    const code = (error as { code?: unknown } | null | undefined)?.code;

    if (code === 'auth/network-request-failed') return NETWORK_MESSAGE;
    if (code === 'auth/too-many-requests') return TOO_MANY_REQUESTS_MESSAGE;
    // Includes a closed window: in these apps it often closes by itself.
    if (inApp) return IN_APP_BROWSER_MESSAGE;

    switch (code) {
        case 'auth/popup-closed-by-user':
        case 'auth/cancelled-popup-request':
        case 'auth/user-cancelled':
            return null;
        case 'auth/popup-blocked':
            return POPUP_BLOCKED_MESSAGE;
        case 'auth/operation-not-supported-in-this-environment':
        case 'auth/web-storage-unsupported':
            return UNSUPPORTED_BROWSER_MESSAGE;
        default:
            return GENERIC_MESSAGE;
    }
};

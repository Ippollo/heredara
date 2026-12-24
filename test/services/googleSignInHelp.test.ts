import { describe, it, expect, vi, afterEach } from 'vitest';
import {
    googleSignInErrorMessage,
    isInAppBrowser,
    IN_APP_BROWSER_MESSAGE,
} from '../../services/utils/googleSignInHelp';

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15';
const ANDROID_WEBKIT = 'AppleWebKit/537.36 (KHTML, like Gecko)';

const IN_APP: [string, string][] = [
    ['LinkedIn on iOS', `${IOS} (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29.8875`],
    [
        'LinkedIn on Android',
        `Mozilla/5.0 (Linux; Android 14; Pixel 8) ${ANDROID_WEBKIT} Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 [LinkedInApp]/4.1.960`,
    ],
    [
        'Facebook on iOS',
        `${IOS} (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.35.108;FBBV/600000000;FBDV/iPhone15,2]`,
    ],
    [
        'Facebook on Android',
        `Mozilla/5.0 (Linux; Android 14; SM-S918B) ${ANDROID_WEBKIT} Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/470.0.0.35.108;]`,
    ],
    [
        'Instagram on iOS',
        `${IOS} (KHTML, like Gecko) Mobile/15E148 Instagram 339.0.3.12.91 (iPhone15,2; iOS 17_5; en_US)`,
    ],
    [
        'Android WebView',
        `Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) ${ANDROID_WEBKIT} Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36`,
    ],
];

const NORMAL: [string, string][] = [
    ['Safari on iPhone', `${IOS} (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1`],
    [
        'Safari on Mac',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    ],
    [
        'Chrome desktop',
        `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${ANDROID_WEBKIT} Chrome/126.0.0.0 Safari/537.36`,
    ],
    [
        'Chrome on Android',
        `Mozilla/5.0 (Linux; Android 10; K) ${ANDROID_WEBKIT} Chrome/126.0.0.0 Mobile Safari/537.36`,
    ],
    ['Chrome on iOS', `${IOS} (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1`],
    [
        'Firefox desktop',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
    ],
    ['Firefox on Android', 'Mozilla/5.0 (Android 14; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0'],
    ['Firefox on iOS', `${IOS} (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15`],
    [
        'Edge desktop',
        `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${ANDROID_WEBKIT} Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0`,
    ],
    ['Installed home-screen app on iPhone', `${IOS} (KHTML, like Gecko) Mobile/15E148`],
];

describe('isInAppBrowser', () => {
    afterEach(() => vi.restoreAllMocks());

    it.each(IN_APP)('is true for %s', (_name, ua) => {
        expect(isInAppBrowser(ua)).toBe(true);
    });

    it.each(NORMAL)('is false for %s', (_name, ua) => {
        expect(isInAppBrowser(ua)).toBe(false);
    });

    it('reads navigator.userAgent by default', () => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IN_APP[0][1]);
        expect(isInAppBrowser()).toBe(true);
    });
});

const CLOSED = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'];
const UNSUPPORTED =
    "Google sign-in doesn't work in this browser. Use your email below, or open this page in Safari or Chrome.";
const GENERIC = "Google sign-in didn't work. Try again, or use your email below.";
const NETWORK = "Can't reach the server. Check your connection.";
const TOO_MANY = 'Too many attempts. Try again later.';

describe('googleSignInErrorMessage in a normal browser', () => {
    it.each(CLOSED)('shows nothing for %s', (code) => {
        expect(googleSignInErrorMessage({ code }, false)).toBeNull();
    });

    it.each([
        [
            'auth/popup-blocked',
            'Your browser blocked the Google window. Allow pop-ups for this site and try again, or use your email below.',
        ],
        ['auth/network-request-failed', NETWORK],
        ['auth/too-many-requests', TOO_MANY],
        ['auth/operation-not-supported-in-this-environment', UNSUPPORTED],
        ['auth/web-storage-unsupported', UNSUPPORTED],
        ['auth/internal-error', GENERIC],
    ])('explains %s', (code, message) => {
        expect(googleSignInErrorMessage({ code }, false)).toBe(message);
    });

    it.each([new Error('boom'), undefined, null, 'oops'])(
        'uses the general message for %s',
        (error) => {
            expect(googleSignInErrorMessage(error, false)).toBe(GENERIC);
        }
    );
});

describe('googleSignInErrorMessage in an in-app browser', () => {
    it.each([
        ...CLOSED,
        'auth/popup-blocked',
        'auth/operation-not-supported-in-this-environment',
        'auth/web-storage-unsupported',
        'auth/internal-error',
        undefined,
    ])('points to another browser for %s', (code) => {
        expect(googleSignInErrorMessage({ code }, true)).toBe(IN_APP_BROWSER_MESSAGE);
    });

    it.each([
        ['auth/network-request-failed', NETWORK],
        ['auth/too-many-requests', TOO_MANY],
    ])('keeps the specific message for %s', (code, message) => {
        expect(googleSignInErrorMessage({ code }, true)).toBe(message);
    });
});

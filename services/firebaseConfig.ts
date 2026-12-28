import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getFunctions, httpsCallable } from 'firebase/functions';
import {
    initializeAuth,
    indexedDBLocalPersistence,
    browserLocalPersistence,
    browserPopupRedirectResolver,
} from 'firebase/auth';
import {
    initializeFirestore,
    persistentLocalCache,
    persistentMultipleTabManager,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage'; // Added
import { getRemoteConfig, fetchAndActivate, getValue, RemoteConfig } from 'firebase/remote-config';
// getMessaging, getToken, onMessage imports removed

// Firebase configuration, read from VITE_-prefixed variables (see .env.example).
// Note: These values are safe to expose in frontend code. Access is enforced by
// security rules and App Check, not by keeping them private.
const env = import.meta.env;

const requiredEnv = {
    VITE_FIREBASE_API_KEY: env.VITE_FIREBASE_API_KEY,
    VITE_FIREBASE_PROJECT_ID: env.VITE_FIREBASE_PROJECT_ID,
    VITE_FIREBASE_STORAGE_BUCKET: env.VITE_FIREBASE_STORAGE_BUCKET,
    VITE_FIREBASE_APP_ID: env.VITE_FIREBASE_APP_ID,
    VITE_RECAPTCHA_SITE_KEY: env.VITE_RECAPTCHA_SITE_KEY,
};
const missingEnv = Object.entries(requiredEnv)
    .filter(([, value]) => !value)
    .map(([name]) => name);
if (missingEnv.length > 0) {
    throw new Error(
        `Missing Firebase configuration: ${missingEnv.join(', ')}. ` +
            'Copy .env.example to .env.local and fill in your Firebase project values ' +
            '(see docs/SETUP.md).'
    );
}

const projectId = requiredEnv.VITE_FIREBASE_PROJECT_ID as string;

const firebaseConfig = {
    apiKey: requiredEnv.VITE_FIREBASE_API_KEY as string,
    // Use the Firebase default authDomain in dev to avoid COOP cross-origin popup issues.
    // In production use a subdomain of its own (auth.example.com), not the app's domain:
    // Android can open an address on the app's domain in the installed app, which strands
    // a Google sign-in started in another window. vite-plugins/authDomainCsp.ts allows the
    // domain in the CSP. Unset in production means the Firebase default.
    authDomain: env.DEV
        ? `${projectId}.firebaseapp.com`
        : env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: requiredEnv.VITE_FIREBASE_STORAGE_BUCKET as string,
    appId: requiredEnv.VITE_FIREBASE_APP_ID as string,
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize Firebase App Check with reCAPTCHA Enterprise provider
// This helps protect your backend resources from abuse
export const appCheck = initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(requiredEnv.VITE_RECAPTCHA_SITE_KEY as string),
    isTokenAutoRefreshEnabled: true, // Automatically refresh App Check tokens
});
const functions = getFunctions(app);
export const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
});
// Initialize Firestore with persistent cache (modern replacement for enableIndexedDbPersistence)
export const db = initializeFirestore(app, {
    localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
    }),
});
export const storage = getStorage(app);

// Export callable function with extended timeout for long audio processing
export const processAIRequest = httpsCallable(functions, 'processAIRequest', {
    timeout: 540000, // 540 seconds (9 minutes) to match server-side timeout
});

// Deletes the signed-in user's account and all their data (functions/accountDeletion.ts).
export const deleteAccountCallable = httpsCallable<void, { ok: boolean }>(
    functions,
    'deleteAccount',
    { timeout: 540000 }
);

// --- Remote Config ---

// Initialize Remote Config
export const remoteConfig: RemoteConfig = getRemoteConfig(app);

// Set minimum fetch interval (default is 12 hours, use 0 for development)
remoteConfig.settings.minimumFetchIntervalMillis =
    process.env.NODE_ENV === 'development' ? 0 : 3600000; // 0 in dev, 1 hour in prod

// Default values (used before first fetch or if fetch fails)
remoteConfig.defaultConfig = {
    ai_model_transcription: 'gemini-3.8-flash',
    ai_model_single_entry: 'gemini-3.8-flash',
    ai_model_multi_entry: 'gemini-4-argon',
    ai_model_chat: 'gemini-3.8-flash',
    ai_model_image_generation: 'gemini-3.1-flash-lite-image',
    ai_model_image_edit: 'gemini-3.1-flash-lite-image',
    ai_timeout_seconds: 540,
    feature_memory_scape_enabled: false,
};

/**
 * Fetch and activate Remote Config values.
 * Call this once when the app starts (e.g., in App.tsx useEffect).
 * @returns Promise<boolean> - true if new values were fetched
 */
export const fetchRemoteConfig = async (): Promise<boolean> => {
    try {
        const activated = await fetchAndActivate(remoteConfig);
        if (import.meta.env.DEV) console.log('[RemoteConfig] Fetched and activated:', activated);
        return activated;
    } catch (error) {
        console.warn('[RemoteConfig] Fetch failed, using defaults:', error);
        return false;
    }
};

/**
 * Get a Remote Config value by key.
 * @param key - The config key name
 * @returns The config value as a string
 */
export const getConfigValue = (key: string): string => {
    return getValue(remoteConfig, key).asString();
};

/**
 * Get a Remote Config value as a boolean.
 * @param key - The config key name
 * @returns The config value as a boolean
 */
export const getConfigBoolean = (key: string): boolean => {
    return getValue(remoteConfig, key).asBoolean();
};

/**
 * Get a Remote Config value as a number.
 * @param key - The config key name
 * @returns The config value as a number
 */
export const getConfigNumber = (key: string): number => {
    return getValue(remoteConfig, key).asNumber();
};

// Notification services removed

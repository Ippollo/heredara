/**
 * loadView - Loads a lazily imported view, and recovers when its file is gone.
 *
 * Build files have a hash in their name, and a deploy replaces them. A tab opened before
 * the deploy still asks for the old name the first time it opens a view, and that import
 * fails. A reload brings in the new version, so this reloads the page: once, and never
 * while a recording, a save or an entry being processed would be cut off.
 */

import { isActivityInProgress } from './activityTracker';

const RELOADED_AT_KEY = 'heredara_viewReloadAt';

/** A second failure within this time is not a stale tab, so it goes to the error screen. */
export const RELOAD_GUARD_MS = 5 * 60 * 1000;
export const IDLE_CHECK_MS = 500;

/** What Chrome, Firefox, Safari (missing file, then wrong file type) and Vite (CSS) report. */
const CHUNK_LOAD_ERROR =
    /dynamically imported module|Importing a module script failed|is not a valid JavaScript MIME type|Unable to preload CSS/i;

/** True when an error means a build file could not be loaded (a deploy, or no connection). */
export const isChunkLoadError = (error: unknown): boolean =>
    CHUNK_LOAD_ERROR.test((error as { message?: unknown } | null)?.message?.toString() ?? '');

/** In an object so that tests can replace it. */
export const page = { reload: () => window.location.reload() };

const isOffline = () => navigator.onLine === false;

/** Notes the reload and returns true, or returns false if one was just done or can't be noted. */
const claimReload = (): boolean => {
    try {
        const last = Number(sessionStorage.getItem(RELOADED_AT_KEY));
        if (last && Date.now() - last < RELOAD_GUARD_MS) return false;
        sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
        return true;
    } catch {
        // Without the note a reload could repeat for ever.
        return false;
    }
};

const untilIdle = async () => {
    while (isActivityInProgress()) {
        await new Promise((resolve) => setTimeout(resolve, IDLE_CHECK_MS));
    }
};

let reloading = false;

/**
 * Wraps the import of a lazy view: `lazy(() => loadView(() => import('./View')))`.
 * While the page is about to reload the promise stays pending, so the loading state shows
 * instead of the error screen. Any other failure is thrown as usual.
 */
export async function loadView<T>(load: () => Promise<T>): Promise<T> {
    try {
        return await load();
    } catch (error) {
        if (!isChunkLoadError(error)) throw error;
        await untilIdle();
        if (!reloading) {
            // Offline, a reload can't fetch the new version either.
            if (isOffline() || !claimReload()) throw error;
            reloading = true;
            page.reload();
        }
        return new Promise<T>(() => {});
    }
}

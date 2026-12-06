/**
 * Registers /sw.js in production builds only, after the page has loaded.
 * Failures are swallowed: the app works the same without a service worker.
 */
export function registerServiceWorker(): void {
    if (!import.meta.env.PROD) return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    const register = () => {
        try {
            navigator.serviceWorker.register('/sw.js').catch(() => {});
        } catch {
            // ignore
        }
    };

    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
}

/* Heredara service worker. Hand-written, no build step.
 * Deploys must show up immediately, so HTML is always network-first and only
 * hashed /assets/ files (immutable names) are served cache-first.
 * Everything else (Firebase, Google APIs, fonts, /api/*, non-GET) is not intercepted.
 */
const CACHE_VERSION = 'v1';
const CACHE_NAME = 'heredara-' + CACHE_VERSION;
const SHELL_URL = '/index.html';

/** Pure routing decision, also unit tested: 'network-first' | 'cache-first' | 'passthrough'. */
function routeFor(requestUrl, mode, method, origin) {
    if (method !== 'GET') return 'passthrough';
    let url;
    try {
        url = new URL(requestUrl, origin);
    } catch {
        return 'passthrough';
    }
    if (origin && url.origin !== origin) return 'passthrough';
    if (url.pathname.startsWith('/api/')) return 'passthrough';
    // Firebase reserved URLs (/__/auth/handler and /__/auth/iframe for sign-in, since
    // authDomain is this site): never intercept, and never store them as the app shell.
    if (url.pathname.startsWith('/__/')) return 'passthrough';
    // Static pages such as /privacy.html are not the app: never store them as the shell.
    if (/\.html$/i.test(url.pathname) && url.pathname !== SHELL_URL) return 'passthrough';
    if (mode === 'navigate') return 'network-first';
    if (url.pathname.startsWith('/assets/')) return 'cache-first';
    return 'passthrough';
}

/**
 * Whether a response is really a build file. A file that a deploy removed could come back
 * as the app's HTML page, which must never be stored or served under the file's name.
 */
function isBuildFile(response) {
    const type = response.headers.get('content-type') || '';
    return response.ok && response.type === 'basic' && !/text\/html/i.test(type);
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { routeFor, isBuildFile, CACHE_NAME, SHELL_URL };
}

if (
    typeof self !== 'undefined' &&
    typeof self.addEventListener === 'function' &&
    self.registration
) {
    self.addEventListener('install', () => {
        self.skipWaiting();
    });

    self.addEventListener('activate', (event) => {
        event.waitUntil(
            caches
                .keys()
                .then((keys) =>
                    Promise.all(
                        keys
                            .filter((k) => k.startsWith('heredara-') && k !== CACHE_NAME)
                            .map((k) => caches.delete(k))
                    )
                )
                .then(() => self.clients.claim())
        );
    });

    self.addEventListener('fetch', (event) => {
        const { request } = event;
        const route = routeFor(request.url, request.mode, request.method, self.location.origin);
        if (route === 'passthrough') return; // browser handles it

        if (route === 'network-first') {
            event.respondWith(
                // cache: 'no-cache' revalidates with the server every time, so a deploy is
                // picked up at once whatever Cache-Control the page itself was served with.
                fetch(new Request(request, { cache: 'no-cache' }))
                    .then((response) => {
                        if (response.ok && !response.redirected) {
                            const copy = response.clone();
                            caches.open(CACHE_NAME).then((cache) => cache.put(SHELL_URL, copy));
                        }
                        return response;
                    })
                    .catch(() =>
                        caches.match(SHELL_URL).then((cached) => cached || Response.error())
                    )
            );
            return;
        }

        // cache-first for hashed build assets
        event.respondWith(
            caches.match(request).then((cached) => {
                if (cached && isBuildFile(cached)) return cached;
                // no-cache: a "not found" for this name may be in the browser's own cache, where
                // /assets/ replies are kept for a year. A rollback can bring the file back.
                return fetch(new Request(request, { cache: 'no-cache' })).then((response) => {
                    if (isBuildFile(response)) {
                        const copy = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
                    }
                    return response;
                });
            })
        );
    });
}

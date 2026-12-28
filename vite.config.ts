import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { sentryVitePlugin } from '@sentry/bundler-plugins/vite';
import fs from 'fs';
import { authDomainCsp } from './vite-plugins/authDomainCsp';
import { secretGuard } from './vite-plugins/secretGuard';

// Sentry source maps: only for a build that can upload them. The plugin reads
// SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT from the environment or from
// .env.sentry-build-plugin (git-ignored). The token stays in this Node process;
// it never reaches the client bundle. When it can upload, the plugin turns on
// hidden source maps, uploads them with a release named after the git commit,
// injects that release for the SDK, and deletes the maps from dist/, so none are
// deployed. Without credentials (CI, self-hosters) the build skips it.
const SENTRY_ENV_FILE = '.env.sentry-build-plugin';
const canUploadSourceMaps = () => !!process.env.SENTRY_AUTH_TOKEN || fs.existsSync(SENTRY_ENV_FILE);

// The Firebase browser key is public by design (access is enforced by security
// rules and App Check). It differs per deployment, so it is allowlisted by exact
// value, taken from VITE_FIREBASE_API_KEY in the resolved env. Any other
// secret-looking value still fails the build.
const SECRET_GUARD_OPTIONS = {
    allowedEnvValueNames: ['VITE_FIREBASE_API_KEY'],
    // Key-named but public: Firebase browser keys and reCAPTCHA site keys are meant
    // to ship to the browser.
    allowedEnvNames: ['VITE_FIREBASE_API_KEY', 'VITE_RECAPTCHA_SITE_KEY'],
};

// Dev-only: the target of the /api/legacy proxy depends on the Firebase project.
// Vite's resolved config already holds the VITE_ variables (loaded from .env files
// and the environment), so read it from there; no loadEnv, and nothing goes in
// `define`.
function legacyDevProxy(): Plugin {
    let projectId: string | undefined;
    return {
        name: 'heredara-legacy-dev-proxy',
        configResolved(resolved) {
            projectId = resolved.env.VITE_FIREBASE_PROJECT_ID;
            // A production build without the Firebase config would deploy an app that
            // can't start. CI builds with placeholders, so only enforce it outside CI.
            if (resolved.command === 'build' && !projectId && !process.env.CI) {
                throw new Error(
                    'VITE_FIREBASE_PROJECT_ID is not set. Copy .env.example to .env.local and fill it in (see docs/SETUP.md).'
                );
            }
        },
        config: () => ({
            server: {
                proxy: {
                    // Proxy /api/legacy to the project's deployed Cloud Function.
                    // This avoids CORS issues during local development.
                    '/api/legacy': {
                        target: 'https://us-central1.cloudfunctions.net',
                        // The real target is built per request from the project id.
                        router: () => {
                            if (!projectId) {
                                throw new Error(
                                    'VITE_FIREBASE_PROJECT_ID is not set (see .env.example)'
                                );
                            }
                            return `https://us-central1-${projectId}.cloudfunctions.net`;
                        },
                        changeOrigin: true,
                        secure: false,
                        rewrite: () => '/legacyPortalApi',
                        // In production this call is same-origin. The function only
                        // accepts the app's deployed origins, so don't forward the dev
                        // server's Origin (http://localhost:...) to it.
                        configure: (proxy) => {
                            proxy.on('proxyReq', (proxyReq) => proxyReq.removeHeader('origin'));
                        },
                    },
                },
            },
        }),
    };
}

// https://vitejs.dev/config/
export default defineConfig(({ command, mode }) => {
    // No loadEnv here on purpose. It was previously called with '' as the third
    // argument, which loads every variable regardless of the VITE_ prefix — making
    // it trivially easy to inline a secret. Client-visible config belongs in
    // VITE_-prefixed vars read through import.meta.env; secrets belong server-side.

    return {
        plugins: [
            react(),
            tailwindcss(),
            // Fails `vite build`, warns in `vite` dev, on any secret reaching the client.
            secretGuard(SECRET_GUARD_OPTIONS),
            legacyDevProxy(),
            authDomainCsp(),
            // Must stay last (Sentry's docs).
            ...(command === 'build' && canUploadSourceMaps()
                ? sentryVitePlugin({ telemetry: false })
                : []),
        ],
        // Web workers are bundled separately and don't inherit `plugins`.
        worker: {
            plugins: () => [secretGuard(SECRET_GUARD_OPTIONS)],
        },
        define: {
            // NEVER add a secret here. `define` inlines the literal value into the
            // client bundle, where any visitor can read it — this is what caused the
            // 2026-07-20 key exposure (docs/incident-2026-07-20-key-exposure.md).
            // API keys belong in Cloud Function secrets (GEMINI_API_KEY);
            // reach them through processAIRequest.
            'process.env.NODE_ENV': JSON.stringify(mode),
        },
        build: {
            outDir: 'dist',
            // Leave build.sourcemap unset: the Sentry plugin turns on hidden maps
            // and deletes them after upload only when it is unset. Setting it would
            // keep public .map files in dist/. Vite's default is no source maps.
            rolldownOptions: {
                output: {
                    // Vite 8 (Rolldown) removed the object form of manualChunks;
                    // these groups keep the same vendor chunks.
                    codeSplitting: {
                        groups: [
                            {
                                name: 'firebase',
                                test: /node_modules[\\/](?:firebase|@firebase)[\\/]/,
                            },
                            { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/ },
                        ],
                    },
                },
            },
        },
    };
});

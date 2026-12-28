import type { Plugin } from 'vite';

/** Stands in index.html's frame-src for the sign-in domain. */
export const AUTH_DOMAIN_TOKEN = '%AUTH_DOMAIN_SOURCE%';

/**
 * Fills the sign-in domain into the page's CSP. Firebase Auth loads a hidden frame from
 * that domain, so a domain other than the app's own has to be allowed. Empty means the
 * Firebase default, which `https://*.firebaseapp.com` in the CSP already covers.
 */
export const fillAuthDomain = (html: string, authDomain: string | undefined): string => {
    const domain = (authDomain ?? '').trim();
    if (domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain)) {
        throw new Error(
            'VITE_FIREBASE_AUTH_DOMAIN must be a bare domain such as auth.example.com, without https:// or a path.'
        );
    }
    if (!html.includes(AUTH_DOMAIN_TOKEN)) {
        throw new Error(
            `index.html is missing ${AUTH_DOMAIN_TOKEN} in its Content-Security-Policy.`
        );
    }
    return html.replace(` ${AUTH_DOMAIN_TOKEN}`, domain ? ` https://${domain}` : '');
};

export function authDomainCsp(): Plugin {
    let authDomain: string | undefined;
    return {
        name: 'heredara-auth-domain-csp',
        configResolved(resolved) {
            authDomain = resolved.env.VITE_FIREBASE_AUTH_DOMAIN;
        },
        transformIndexHtml: {
            order: 'pre',
            handler: (html) => fillAuthDomain(html, authDomain),
        },
    };
}

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTH_DOMAIN_TOKEN, fillAuthDomain } from '../../vite-plugins/authDomainCsp';

const html = readFileSync('index.html', 'utf8');
const frameSrc = (page: string) => /frame-src ([^;]*);/.exec(page)?.[1].split(' ') ?? [];

describe('sign-in domain in the CSP', () => {
    it('has its place in frame-src, once', () => {
        expect(html.split(AUTH_DOMAIN_TOKEN)).toHaveLength(2);
        expect(frameSrc(html)).toContain(AUTH_DOMAIN_TOKEN);
    });

    it('allows a separate sign-in domain', () => {
        const page = fillAuthDomain(html, 'auth.example.com');
        expect(frameSrc(page)).toContain('https://auth.example.com');
        expect(page).not.toContain(AUTH_DOMAIN_TOKEN);
    });

    it.each([undefined, '', ' '])('adds nothing for %j and keeps the Firebase default', (value) => {
        const page = fillAuthDomain(html, value);
        expect(page).not.toContain(AUTH_DOMAIN_TOKEN);
        expect(frameSrc(page)).toContain('https://*.firebaseapp.com');
        expect(frameSrc(page)).not.toContain('https://');
    });

    it.each(['https://auth.example.com', 'auth.example.com/', "a.com; script-src 'unsafe-eval'"])(
        'refuses %j',
        (value) => {
            expect(() => fillAuthDomain(html, value)).toThrow(/bare domain/);
        }
    );

    it('fails if the place in index.html is lost', () => {
        expect(() => fillAuthDomain('<html></html>', 'auth.example.com')).toThrow(/missing/);
    });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync('index.html', 'utf8');

describe('index.html leftovers from the AI Studio starter', () => {
    it('has no import map', () => {
        expect(html).not.toMatch(/importmap/i);
    });

    it('does not trust or load aistudiocdn.com or firestudioscdn.com', () => {
        expect(html).not.toContain('aistudiocdn.com');
        expect(html).not.toContain('firestudioscdn.com');
    });

    it('does not trust the removed Analytics hosts', () => {
        expect(html).not.toContain('googletagmanager.com');
        expect(html).not.toContain('google-analytics.com');
    });

    it('does not mention the disabled Gemini Developer API host', () => {
        expect(html).not.toContain('generativelanguage.googleapis.com');
    });
});

describe('index.html connect-src', () => {
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html)?.[1] ?? '';
    const directive = (name: string) =>
        csp
            .split(';')
            .map((part) => part.trim())
            .find((part) => part.startsWith(`${name} `))
            ?.split(/\s+/)
            .slice(1) ?? [];
    const connectSrc = directive('connect-src');

    it('is present', () => {
        expect(connectSrc.length).toBeGreaterThan(0);
    });

    it('has no googleapis.com wildcard and no Gemini Developer API host in any directive', () => {
        expect(connectSrc.filter((s) => /\*\.googleapis\.com/.test(s))).toEqual([]);
        expect(csp).not.toContain('generativelanguage');
    });

    it.each([
        'https://firestore.googleapis.com',
        'https://firebasestorage.googleapis.com',
        'https://firebaseremoteconfig.googleapis.com',
        'https://firebaseinstallations.googleapis.com',
        'https://content-firebaseappcheck.googleapis.com',
        'https://identitytoolkit.googleapis.com',
        'https://securetoken.googleapis.com',
        'https://www.google.com',
        'https://www.recaptcha.net',
    ])('allows %s', (host) => {
        expect(connectSrc).toContain(host);
    });
});

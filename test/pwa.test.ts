import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const sandbox = { module: { exports: {} as Record<string, unknown> }, URL };
vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), sandbox);
const routeFor = sandbox.module.exports.routeFor as (
    url: string,
    mode: string,
    method: string,
    origin?: string
) => string;
const O = 'https://heredara.app';

describe('service worker routing', () => {
    it('navigations are network-first (incl. the legacy portal)', () => {
        expect(routeFor(O + '/', 'navigate', 'GET', O)).toBe('network-first');
        expect(routeFor(O + '/legacy/abc', 'navigate', 'GET', O)).toBe('network-first');
    });
    it('hashed assets are cache-first', () => {
        expect(routeFor(O + '/assets/index-abc123.js', 'no-cors', 'GET', O)).toBe('cache-first');
    });
    it('cross-origin requests pass through', () => {
        expect(routeFor('https://firestore.googleapis.com/x', 'cors', 'GET', O)).toBe(
            'passthrough'
        );
        expect(routeFor('https://fonts.gstatic.com/a.woff2', 'cors', 'GET', O)).toBe('passthrough');
        expect(routeFor('https://other.com/assets/a.js', 'no-cors', 'GET', O)).toBe('passthrough');
    });
    it('/api/ and other same-origin files pass through', () => {
        expect(routeFor(O + '/api/legacy', 'cors', 'GET', O)).toBe('passthrough');
        expect(routeFor(O + '/api/legacy', 'navigate', 'GET', O)).toBe('passthrough');
        // Firebase sign-in pages on this domain (authDomain) must not become the shell.
        expect(routeFor(O + '/__/auth/handler?x=1', 'navigate', 'GET', O)).toBe('passthrough');
        expect(routeFor(O + '/__/auth/iframe', 'navigate', 'GET', O)).toBe('passthrough');
        expect(routeFor(O + '/manifest.webmanifest', 'cors', 'GET', O)).toBe('passthrough');
        expect(routeFor(O + '/privacy.html', 'navigate', 'GET', O)).toBe('passthrough');
        expect(routeFor(O + '/terms.html', 'navigate', 'GET', O)).toBe('passthrough');
    });
    it('non-GET passes through', () => {
        expect(routeFor(O + '/assets/a.js', 'cors', 'POST', O)).toBe('passthrough');
        expect(routeFor(O + '/', 'navigate', 'POST', O)).toBe('passthrough');
    });
});

describe('manifest and index.html', () => {
    const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
    it('has the required fields', () => {
        expect(manifest.name).toBe('Heredara');
        expect(manifest.short_name).toBe('Heredara');
        expect(manifest.start_url).toBe('/');
        expect(manifest.scope).toBe('/');
        expect(manifest.display).toBe('standalone');
        expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
        expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
        expect(manifest.shortcuts[0].name).toBe('Record');
        const sizes = manifest.icons.map(
            (i: { sizes: string; purpose?: string }) => `${i.sizes}${i.purpose ?? ''}`
        );
        expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512', '512x512maskable']));
    });
    it('icon files exist', () => {
        for (const i of manifest.icons) expect(existsSync('public' + i.src)).toBe(true);
        expect(existsSync('public/icons/apple-touch-icon.png')).toBe(true);
        expect(existsSync('public/favicon.svg')).toBe(true);
    });
    it('index.html links the manifest and keeps the CSP', () => {
        const html = readFileSync('index.html', 'utf8');
        expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
        expect(html).toContain('name="theme-color"');
        expect(html).toContain('rel="apple-touch-icon"');
        expect(html).toContain('http-equiv="Content-Security-Policy"');
    });
});

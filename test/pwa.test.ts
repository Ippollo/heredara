import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const sandbox = { module: { exports: {} as Record<string, unknown> }, URL };
vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), sandbox);
const routeFor = sandbox.module.exports.routeFor as (
    url: string,
    mode: string,
    method: string,
    origin?: string
) => string;
const isBuildFile = sandbox.module.exports.isBuildFile as (response: {
    ok: boolean;
    type: string;
    headers: Headers;
}) => boolean;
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

describe('service worker asset cache', () => {
    const response = (contentType: string, ok = true) => ({
        ok,
        type: 'basic',
        headers: new Headers({ 'content-type': contentType }),
    });
    it('keeps build files', () => {
        expect(isBuildFile(response('text/javascript; charset=utf-8'))).toBe(true);
        expect(isBuildFile(response('text/css'))).toBe(true);
    });
    it('never keeps the HTML page or an error under the name of a build file', () => {
        expect(isBuildFile(response('text/html; charset=utf-8'))).toBe(false);
        expect(isBuildFile(response('text/javascript', false))).toBe(false);
    });
});

describe('service worker asset requests', () => {
    const URL_A = O + '/assets/View-abc.js';
    const js = () => ({ kind: 'js', type: 'text/javascript' });
    const html = () => ({ kind: 'html', type: 'text/html' });

    /** Runs the worker's own fetch handler over a fake cache and network. */
    const run = async (
        stored: { kind: string; type: string } | undefined,
        network: { kind: string; type: string; ok?: boolean }
    ) => {
        const asResponse = (r: { kind: string; type: string; ok?: boolean }) => ({
            kind: r.kind,
            ok: r.ok ?? true,
            type: 'basic',
            headers: new Headers({ 'content-type': r.type }),
            clone() {
                return this;
            },
        });
        const put = vi.fn();
        const fetchMock = vi.fn(async () => asResponse(network));
        const handlers: Record<string, (event: unknown) => void> = {};
        vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), {
            URL,
            fetch: fetchMock,
            Request: class {
                constructor(
                    public original: unknown,
                    public init: { cache: string }
                ) {}
            },
            caches: {
                match: async () => stored && asResponse(stored),
                open: async () => ({ put }),
            },
            self: {
                registration: {},
                location: { origin: O },
                addEventListener: (name: string, fn: (event: unknown) => void) => {
                    handlers[name] = fn;
                },
            },
        });
        let reply!: Promise<{ kind: string }>;
        handlers.fetch({
            request: { url: URL_A, mode: 'cors', method: 'GET' },
            respondWith: (r: Promise<{ kind: string }>) => (reply = r),
        });
        const response = await reply;
        await Promise.resolve();
        return { kind: response.kind, fetchMock, put };
    };

    it('serves a stored build file without the network', async () => {
        const { kind, fetchMock } = await run(js(), html());
        expect(kind).toBe('js');
        expect(fetchMock).not.toHaveBeenCalled();
    });
    it('fetches past the browser cache, then stores the file', async () => {
        const { kind, fetchMock, put } = await run(undefined, js());
        expect(kind).toBe('js');
        const [request] = fetchMock.mock.calls[0] as unknown as [{ init: { cache: string } }];
        expect(request.init.cache).toBe('no-cache');
        expect(put).toHaveBeenCalledTimes(1);
    });
    it('replaces an HTML page stored under the name of a build file', async () => {
        const { kind, put } = await run(html(), js());
        expect(kind).toBe('js');
        expect(put).toHaveBeenCalledTimes(1);
    });
    it('does not store a missing file', async () => {
        const { put } = await run(undefined, { ...html(), ok: false });
        expect(put).not.toHaveBeenCalled();
    });
});

describe('hosting rewrites', () => {
    const { hosting } = JSON.parse(readFileSync('firebase.json', 'utf8'));
    it('sends every address to the app except a missing build file, which is a 404', () => {
        const toApp = hosting.rewrites.filter(
            (r: { destination?: string }) => r.destination === '/index.html'
        );
        expect(toApp.map((r: { source: string }) => r.source)).toEqual(['!/assets/**']);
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

describe('link preview card', () => {
    const html = readFileSync('index.html', 'utf8');
    const og = (name: string) =>
        new RegExp(`property="og:${name}"\\s+content="([^"]*)"`).exec(html)?.[1];

    it('has a title, a description and a full image address whose file exists', () => {
        expect(og('title')).toBe('Heredara');
        expect(og('description')).toBeTruthy();
        const image = new URL(og('image') ?? '');
        expect(image.protocol).toBe('https:');
        expect(existsSync('public' + image.pathname)).toBe(true);
    });
    it('states the real image size', () => {
        const png = readFileSync('public/og-image.png');
        expect(og('image:width')).toBe(String(png.readUInt32BE(16)));
        expect(og('image:height')).toBe(String(png.readUInt32BE(20)));
    });
    it('has no og:url, since legacy portal links serve the same page', () => {
        expect(og('url')).toBeUndefined();
    });
});

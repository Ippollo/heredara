// @vitest-environment node
/**
 * Regression guard for the 2026-07-20 key exposure (vite-plugins/secretGuard.ts).
 *
 * Builds tiny fixture projects with Vite directly: a fake key must fail
 * `vite build`, only warn under the dev server, and the exact allowlisted
 * Firebase browser key must pass. Fake keys are assembled at runtime so this
 * file never contains a credential-shaped literal.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { build, createServer, createLogger, type InlineConfig } from 'vite';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { secretGuard, isSecretEnvName, blankComments } from '../../vite-plugins/secretGuard';

const FAKE_GOOGLE_KEY = 'AIza' + 'Sy' + 'F4keF4keF4keF4keF4keF4keF4keF4keF'; // 39 chars
const ALLOWED_KEY = 'AIza' + 'Sy' + 'A11owedA11owedA11owedA11owedA11ow';
const FAKE_ELEVENLABS_KEY = 'sk_' + '0123456789abcdef'.repeat(3);
const FAKE_SENTRY_TOKEN = 'sntry' + 's_' + 'eyJpYXQiOjE3OTc4NTQ1OTQuMjUyLCJ1cmwiOiJmYWtlIn0';
const SENTRY_DSN = 'https://' + '0123456789abcdef'.repeat(2) + '@o1.ingest.us.sentry.io/1';

const dirs: string[] = [];

function fixture(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'secret-guard-'));
    dirs.push(root);
    const all = {
        'index.html':
            '<!doctype html><html><body><script type="module" src="/main.ts"></script></body></html>',
        ...files,
    };
    for (const [name, content] of Object.entries(all)) {
        const path = join(root, name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content);
    }
    return root;
}

function buildFixture(root: string, extra: Partial<InlineConfig> = {}) {
    return build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [secretGuard({ allowedValues: [ALLOWED_KEY] })],
        build: { write: false, minify: true },
        ...extra,
    });
}

afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('secretGuard — vite build', () => {
    it('passes a clean project', async () => {
        const root = fixture({ 'main.ts': 'console.log("hello");' });
        await expect(buildFixture(root)).resolves.toBeDefined();
    });

    it('fails when a Google API key is in client source', async () => {
        const root = fixture({
            'main.ts': `export const k = "${FAKE_GOOGLE_KEY}"; console.log(k);`,
        });
        await expect(buildFixture(root)).rejects.toThrow(/secret-guard.*\n.*Google API key/);
    });

    it('fails on an ElevenLabs key in a nested component', async () => {
        const root = fixture({
            'main.ts': 'import { k } from "./components/Voice"; console.log(k);',
            'components/Voice.tsx': `export const k = "${FAKE_ELEVENLABS_KEY}";`,
        });
        await expect(buildFixture(root)).rejects.toThrow(/ElevenLabs API key/);
    });

    it('fails on a Sentry auth token in client source', async () => {
        const root = fixture({
            'main.ts': `export const t = "${FAKE_SENTRY_TOKEN}"; console.log(t);`,
        });
        await expect(buildFixture(root)).rejects.toThrow(/Sentry auth token/);
    });

    it('allows a Sentry DSN, which is public', async () => {
        const root = fixture({ 'main.ts': `console.log("${SENTRY_DSN}");` });
        await expect(buildFixture(root)).resolves.toBeDefined();
    });

    it('allows the exact allowlisted Firebase browser key', async () => {
        const root = fixture({ 'main.ts': `console.log("${ALLOWED_KEY}");` });
        await expect(buildFixture(root)).resolves.toBeDefined();
    });

    it('does not allowlist a near-miss of the Firebase key', async () => {
        const nearMiss = ALLOWED_KEY.slice(0, -1) + 'X';
        const root = fixture({ 'main.ts': `console.log("${nearMiss}");` });
        await expect(buildFixture(root)).rejects.toThrow(/Google API key/);
    });

    it('fails when define inlines a secret value', async () => {
        const root = fixture({ 'main.ts': 'console.log(__CFG__);' });
        await expect(
            buildFixture(root, { define: { __CFG__: JSON.stringify(FAKE_GOOGLE_KEY) } })
        ).rejects.toThrow(/define\['__CFG__'\]/);
    });

    it('fails when a define key names a secret, whatever its value', async () => {
        const root = fixture({ 'main.ts': 'console.log(process.env.GEMINI_API_KEY);' });
        await expect(
            buildFixture(root, { define: { 'process.env.GEMINI_API_KEY': '"placeholder"' } })
        ).rejects.toThrow(/key names a secret/);
    });

    it('fails when client code references a provider key env var', async () => {
        const root = fixture({ 'main.ts': 'console.log(import.meta.env.VITE_GEMINI_API_KEY);' });
        await expect(buildFixture(root)).rejects.toThrow(/GEMINI_API_KEY/);
    });

    it('fails when client code sends a provider auth header', async () => {
        const root = fixture({
            'main.ts': 'fetch("https://api.elevenlabs.io", { headers: { "xi-api-key": "x" } });',
        });
        await expect(buildFixture(root)).rejects.toThrow(/ElevenLabs auth header/);
    });

    it('ignores a credential name that only appears in a comment', async () => {
        const root = fixture({
            'main.ts':
                '// The key lives in the GEMINI_API_KEY Cloud Function secret.\nconsole.log(1);',
        });
        await expect(buildFixture(root)).resolves.toBeDefined();
    });

    it('catches a key split across a string concatenation', async () => {
        const half = FAKE_GOOGLE_KEY.length / 2;
        const root = fixture({
            'main.ts': `console.log("${FAKE_GOOGLE_KEY.slice(0, half)}" + "${FAKE_GOOGLE_KEY.slice(half)}");`,
        });
        await expect(buildFixture(root)).rejects.toThrow(/Google API key/);
    });

    it('catches a key that arrives from a dependency', async () => {
        const root = fixture({
            'main.ts': 'import { k } from "leaky"; console.log(k);',
            'node_modules/leaky/package.json': '{"name":"leaky","main":"index.js"}',
            'node_modules/leaky/index.js': `export const k = "${FAKE_GOOGLE_KEY}";`,
        });
        await expect(buildFixture(root)).rejects.toThrow(/Google API key/);
    });

    it('catches a key in public/, which ships without being bundled', async () => {
        const root = fixture({
            'main.ts': 'console.log(1);',
            'public/config.json': `{"geminiKey":"${FAKE_GOOGLE_KEY}"}`,
        });
        await expect(buildFixture(root)).rejects.toThrow(/public\/config\.json: Google API key/);
    });

    it('catches a key in a small asset inlined as a data URI via ?url', async () => {
        const root = fixture({
            'main.ts': 'import u from "./k.txt?url"; fetch(u);',
            'k.txt': FAKE_GOOGLE_KEY,
        });
        await expect(buildFixture(root)).rejects.toThrow(/inlined data URI\): Google API key/);
    });

    it('catches a key in an asset loaded with new URL(..., import.meta.url)', async () => {
        const root = fixture({
            'main.ts': 'fetch(new URL("./k.json", import.meta.url));',
            'k.json': `{"k":"${FAKE_GOOGLE_KEY}"}`,
        });
        await expect(buildFixture(root)).rejects.toThrow(/Google API key/);
    });

    it('fails on a VITE_ env var named like a key', async () => {
        const root = fixture({ 'main.ts': 'console.log(import.meta.env.VITE_ELEVENLABS_KEY);' });
        await expect(buildFixture(root)).rejects.toThrow(/VITE_ELEVENLABS_KEY/);
    });

    it('checks web worker modules when the guard is in worker.plugins', async () => {
        const root = fixture({
            'main.ts': 'import W from "./w.ts?worker"; new W();',
            'w.ts': 'postMessage(import.meta.env.VITE_GEMINI_API_KEY);',
        });
        await expect(
            buildFixture(root, {
                worker: { plugins: () => [secretGuard({ allowedValues: [ALLOWED_KEY] })] },
            })
        ).rejects.toThrow(/VITE_GEMINI_API_KEY/);
    });

    it('scans the final index.html, after %VITE_*% replacement', async () => {
        const root = fixture({
            'index.html':
                '<!doctype html><html><head><meta name="c" content="%VITE_MAPS_CFG%"></head>' +
                '<body><script type="module" src="/main.ts"></script></body></html>',
            'main.ts': 'console.log(1);',
            '.env': `VITE_MAPS_CFG=${FAKE_GOOGLE_KEY}\n`,
        });
        await expect(buildFixture(root)).rejects.toThrow(/index\.html: Google API key/);
    });

    it('scans small assets inlined into index.html', async () => {
        const root = fixture({
            'index.html':
                '<!doctype html><html><body><img src="./k.png">' +
                '<script type="module" src="/main.ts"></script></body></html>',
            'main.ts': 'console.log(1);',
            'k.png': FAKE_GOOGLE_KEY,
        });
        await expect(buildFixture(root)).rejects.toThrow(/index\.html \(inlined data URI\)/);
    });

    it('does not flag VITE_ names that merely contain KEY or TOKEN', async () => {
        const root = fixture({
            'main.ts':
                'console.log(import.meta.env.VITE_KEYBOARD_LAYOUT, import.meta.env.VITE_MONKEY_MODE);',
        });
        await expect(buildFixture(root)).resolves.toBeDefined();
    });

    it('flags camelCase key names', async () => {
        const root = fixture({ 'main.ts': 'console.log(import.meta.env.VITE_geminiApiKey);' });
        await expect(buildFixture(root)).rejects.toThrow(/VITE_geminiApiKey/);
    });

    it('allows a key-named env var only when explicitly allowlisted by name', async () => {
        const root = fixture({
            'main.ts': 'console.log(import.meta.env.VITE_RECAPTCHA_SITE_KEY);',
        });
        await expect(buildFixture(root)).rejects.toThrow(/VITE_RECAPTCHA_SITE_KEY/);
        await expect(
            buildFixture(root, {
                plugins: [
                    secretGuard({
                        allowedValues: [ALLOWED_KEY],
                        allowedEnvNames: ['VITE_RECAPTCHA_SITE_KEY'],
                    }),
                ],
            })
        ).resolves.toBeDefined();
    });

    it('ignores a credential name in block and JSX comments', async () => {
        const root = fixture({
            'main.ts': 'import { el } from "./comp.tsx";\nconsole.log(el);',
            'comp.tsx':
                '/** Reads the ELEVENLABS_API_KEY secret server-side. */\n' +
                'export const el = <div>{/* OPENAI_API_KEY is never used here */}hi</div>;',
        });
        await expect(
            buildFixture(root, {
                plugins: [secretGuard({ allowedValues: [ALLOWED_KEY] })],
                oxc: { jsx: { runtime: 'classic' } },
            })
        ).resolves.toBeDefined();
    });

    it('still fails on a credential name in code that follows a comment', async () => {
        const root = fixture({
            'main.ts':
                '// harmless comment\nconsole.log(import.meta.env.VITE_GEMINI_API_KEY); // trailing',
        });
        await expect(buildFixture(root)).rejects.toThrow(/GEMINI_API_KEY/);
    });

    it('still fails on a credential name inside a string that looks like a comment', async () => {
        const root = fixture({
            'main.ts':
                'const a = "// GEMINI_API_KEY";\nconst b = `/* ${a} ELEVENLABS_API_KEY */`;\nconsole.log(a, b);',
        });
        await expect(buildFixture(root)).rejects.toThrow(/GEMINI_API_KEY/);
    });

    it('still fails on a key value in a doc comment, which Oxc keeps', async () => {
        const root = fixture({
            'main.ts': `/** old key: ${FAKE_GOOGLE_KEY} */\nconsole.log(1);`,
        });
        await expect(buildFixture(root)).rejects.toThrow(/Google API key/);
    });
});

describe('blankComments', () => {
    it('blanks comments and keeps every offset and line', () => {
        const code = 'a(); // GEMINI_API_KEY\n/* OPENAI_API_KEY\n x */ b();';
        const out = blankComments(code);
        expect(out).not.toMatch(/API_KEY/);
        expect(out.length).toBe(code.length);
        expect(out.split('\n').length).toBe(code.split('\n').length);
        expect(out).toContain('a();');
        expect(out).toContain('b();');
    });

    it('leaves comment-looking strings, templates and regexes alone', () => {
        const code =
            'const s = "// GEMINI_API_KEY"; const t = `/* OPENAI_API_KEY */`; const r = /\\/\\/HF_TOKEN/;';
        expect(blankComments(code)).toBe(code);
    });

    it('gets offsets right after non-ASCII text', () => {
        const code = 'const s = "😀é"; // GEMINI_API_KEY\nconst k = "ELEVENLABS_API_KEY";';
        const out = blankComments(code);
        expect(out).not.toMatch(/GEMINI_API_KEY/);
        expect(out).toContain('const s = "😀é";');
        expect(out).toContain('"ELEVENLABS_API_KEY"');
    });

    it('fails closed: returns the text untouched when it does not parse', () => {
        const code = '// GEMINI_API_KEY\nconst = ;';
        expect(blankComments(code)).toBe(code);
    });
});

describe('isSecretEnvName', () => {
    it.each([
        ['VITE_GEMINI_API_KEY', true],
        ['VITE_ELEVENLABS_KEY', true],
        ['VITE_geminiApiKey', true],
        ['VITE_GITHUB_TOKEN', true],
        ['VITE_DB_PASSWORD', true],
        ['VITE_API_KEYS', true],
        ['VITE_SECRETS', true],
        ['VITE_ACCESSTOKEN', true],
        ['VITE_HFTOKEN', true],
        ['VITE_GEMINIAPIKEY', true],
        ['VITE_OPENAIKEY', true],
        ['VITE_SENTRY_DSN', false],
        ['VITE_KEYBOARD_LAYOUT', false],
        ['VITE_MONKEY_MODE', false],
        ['VITE_TOKENIZER_URL', false],
    ])('%s → %s', (name, expected) => {
        expect(isSecretEnvName(name)).toBe(expected);
    });
});

describe('secretGuard — dev server', () => {
    it('warns instead of failing', async () => {
        const root = fixture({ 'main.ts': `console.log("${FAKE_GOOGLE_KEY}");` });
        const warnings: string[] = [];
        const logger = createLogger('silent');
        logger.warn = (msg) => void warnings.push(msg);

        const server = await createServer({
            root,
            configFile: false,
            customLogger: logger,
            plugins: [secretGuard({ allowedValues: [ALLOWED_KEY] })],
            server: { middlewareMode: true, hmr: false, ws: false },
            optimizeDeps: { noDiscovery: true, include: [] },
        });
        try {
            await expect(server.transformRequest('/main.ts')).resolves.toBeTruthy();
            expect(warnings.join('\n')).toMatch(/secret-guard[\s\S]*Google API key/);
        } finally {
            await server.close();
        }
    });
});

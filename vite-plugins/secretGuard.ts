/**
 * secretGuard — build-time regression guard for the 2026-07-20 key exposure.
 *
 * Three checks:
 *   1. `define` may not carry a secret-looking value or a secret-named key.
 *   2. Client modules may not reference provider credentials (env var names,
 *      auth headers) — those live in Cloud Function secrets.
 *   3. The emitted bundle may not contain a secret-looking value.
 *
 * `vite build` fails on any finding; `vite` (dev) only warns. The Firebase browser
 * key is public by design and is allowlisted by exact value, never by pattern.
 * See docs/incident-2026-07-20-key-exposure.md.
 */

import fs from 'fs';
import path from 'path';
import { parseSync } from 'vite';
import type { Plugin, ResolvedConfig } from 'vite';

export interface SecretGuardOptions {
    /** Exact secret-looking values that are public by design. */
    allowedValues?: string[];
    /** VITE_ env var names that look secret but hold public values (e.g. a site key). */
    allowedEnvNames?: string[];
    /**
     * Names of VITE_ env vars whose resolved value is allowlisted by exact value
     * (e.g. the Firebase browser key, which differs per deployment). The value is
     * read from Vite's resolved config, so it is the one the build will inline.
     */
    allowedEnvValueNames?: string[];
}

interface Finding {
    where: string;
    what: string;
}

// Credential shapes. Each must be specific enough not to match ordinary code.
const SECRET_VALUE_PATTERNS: Array<[string, RegExp]> = [
    ['Google API key', /AIza[0-9A-Za-z_-]{35}/g],
    ['Google OAuth access token', /ya29\.[0-9A-Za-z_-]{20,}/g],
    ['ElevenLabs API key', /\bsk_[0-9a-f]{48}\b/g],
    ['Anthropic API key', /sk-ant-[0-9A-Za-z_-]{20,}/g],
    ['OpenAI API key', /\bsk-(?:proj-)?[0-9A-Za-z_-]{32,}/g],
    ['Hugging Face token', /\bhf_[0-9A-Za-z]{30,}\b/g],
    ['GitHub token', /\bgh[pousr]_[0-9A-Za-z]{36,}\b/g],
    ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/g],
    // Org tokens (sntrys_) and user tokens (sntryu_). Only the build reads one, to
    // upload source maps; a DSN is public and is not matched.
    ['Sentry auth token', /\bsntry[su]_[0-9A-Za-z+/=_-]{30,}/g],
    ['Private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g],
];

// Server-only credential names. Seeing one in client code means someone is
// trying to read or send a provider key from the browser.
const FORBIDDEN_CLIENT_REFERENCES: Array<[string, RegExp]> = [
    [
        'provider key env var',
        /\b(?:GEMINI|GOOGLE_GENAI|GOOGLE|ELEVENLABS|ELEVEN_LABS|OPENAI|ANTHROPIC)_API_KEY\b/g,
    ],
    ['Hugging Face token env var', /\bHF_TOKEN\b/g],
    ['process.env.API_KEY', /process\.env\.API_KEY\b/g],
    ['ElevenLabs auth header', /xi-api-key/gi],
    ['Google API key header', /x-goog-api-key/gi],
];

// VITE_ env vars are inlined into the bundle, so one named like a credential is a
// leak waiting to happen. Matched on whole name segments (split on `_` and
// camelCase) so VITE_KEYBOARD_LAYOUT is fine but VITE_GEMINI_KEY and
// VITE_geminiApiKey are not.
const VITE_ENV_NAME = /\bVITE_[A-Za-z0-9_]+\b/g;
const SECRET_NAME_SEGMENTS = new Set([
    'secret',
    'secrets',
    'key',
    'keys',
    'apikey',
    'apikeys',
    'private',
    'password',
    'passwords',
    'passwd',
    'token',
    'tokens',
    'credential',
    'credentials',
]);
// Run-together forms such as VITE_ACCESSTOKEN or VITE_OPENAIKEY are caught by suffix.
// Plain "key" isn't used as a suffix: it would flag VITE_MONKEY_MODE.
const SECRET_NAME_SUFFIXES = /(?:token|tokens|secret|secrets|apikey|apikeys|aikey|password)$/;

export function isSecretEnvName(name: string): boolean {
    return name
        .replace(/^VITE_/, '')
        .split('_')
        .flatMap((part) => part.split(/(?<=[a-z0-9])(?=[A-Z])/))
        .map((segment) => segment.toLowerCase())
        .some((segment) => SECRET_NAME_SEGMENTS.has(segment) || SECRET_NAME_SUFFIXES.test(segment));
}

// `define` keys that name a secret. process.env.NODE_ENV and friends are fine.
const SECRET_DEFINE_KEY = /(?:KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PRIVATE)/i;

export function findSecretValues(
    text: string,
    where: string,
    allowedValues: ReadonlySet<string>
): Finding[] {
    const findings: Finding[] = [];
    for (const [label, pattern] of SECRET_VALUE_PATTERNS) {
        for (const match of text.matchAll(pattern)) {
            if (allowedValues.has(match[0])) continue;
            findings.push({ where, what: `${label} (${redact(match[0])})` });
        }
    }
    return findings;
}

export function findForbiddenReferences(
    code: string,
    where: string,
    allowedEnvNames: ReadonlySet<string> = new Set()
): Finding[] {
    const findings: Finding[] = [];
    for (const [label, pattern] of FORBIDDEN_CLIENT_REFERENCES) {
        for (const match of code.matchAll(pattern)) {
            findings.push({ where, what: `${label}: ${match[0]}` });
        }
    }
    for (const match of code.matchAll(VITE_ENV_NAME)) {
        if (isSecretEnvName(match[0]) && !allowedEnvNames.has(match[0])) {
            findings.push({ where, what: `secret-named VITE_ env var: ${match[0]}` });
        }
    }
    return findings;
}

export function findDefineSecrets(
    define: Record<string, unknown> | undefined,
    allowedValues: ReadonlySet<string>
): Finding[] {
    const findings: Finding[] = [];
    for (const [key, value] of Object.entries(define ?? {})) {
        const where = `define['${key}']`;
        if (SECRET_DEFINE_KEY.test(key)) {
            findings.push({ where, what: 'key names a secret; define inlines it into the bundle' });
        }
        const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
        findings.push(...findSecretValues(text, where, allowedValues));
    }
    return findings;
}

// Small assets (`?url`, `new URL(..., import.meta.url)`) are inlined as base64 data
// URIs, which hides their contents from a plain-text scan.
const BASE64_DATA_URI = /data:[^,"'`\s]*;base64,([A-Za-z0-9+/=]+)/g;

/**
 * findSecretValues, plus the decoded contents of any base64 data URIs in `text`.
 */
export function findSecretValuesDeep(
    text: string,
    where: string,
    allowedValues: ReadonlySet<string>
): Finding[] {
    const findings = findSecretValues(text, where, allowedValues);
    for (const match of text.matchAll(BASE64_DATA_URI)) {
        const decoded = Buffer.from(match[1], 'base64').toString('latin1');
        findings.push(...findSecretValues(decoded, `${where} (inlined data URI)`, allowedValues));
    }
    return findings;
}

/**
 * Every file under `dir`, recursively. Vite copies publicDir into the output
 * verbatim, outside the bundle, so it has to be scanned from disk.
 */
function listFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? listFiles(full) : [full];
    });
}

function redact(value: string): string {
    return value.length <= 8 ? '***' : `${value.slice(0, 6)}…${value.slice(-2)}`;
}

function isClientModule(id: string, root: string): boolean {
    const path = id.split('?')[0].split('\\').join('/');
    const normalizedRoot = root.split('\\').join('/');
    return (
        path.startsWith(normalizedRoot) &&
        !path.includes('/node_modules/') &&
        /\.(?:[cm]?[jt]sx?|vue|svelte|html)$/.test(path)
    );
}

/**
 * `code` with every comment blanked out (same length, newlines kept).
 *
 * Vite 7 ran esbuild before this plugin, which dropped comments. Vite 8 (Oxc)
 * keeps them until the chunk is rendered, so a comment that only *names* a
 * credential would fail the build. Comment ranges come from the real parser, not
 * a regex, so a string or template literal that looks like a comment is never
 * blanked. Fails closed: if the code doesn't parse cleanly, nothing is stripped
 * and the whole text is checked.
 */
export function blankComments(code: string): string {
    let comments: Array<{ start: number; end: number }>;
    try {
        const result = parseSync('module.jsx', code);
        if (result.errors.length > 0) return code;
        comments = result.comments;
    } catch {
        return code;
    }
    let out = code;
    for (const { start, end } of comments) {
        // Only blank a range that really is a comment in the text we were given.
        const text = code.slice(start, end);
        if (!text.startsWith('//') && !text.startsWith('/*')) return code;
        out = out.slice(0, start) + text.replace(/[^\r\n]/g, ' ') + out.slice(end);
    }
    return out;
}

export function secretGuard(options: SecretGuardOptions = {}): Plugin {
    const allowed = new Set(options.allowedValues ?? []);
    const allowedEnvNames = new Set(options.allowedEnvNames ?? []);
    let config: ResolvedConfig;
    let isBuild = false;

    const report = (
        ctx: { error: (msg: string) => never; warn: (msg: string) => void },
        findings: Finding[]
    ) => {
        if (findings.length === 0) return;
        const message =
            '[secret-guard] Possible secret exposure in client code:\n' +
            findings.map((f) => `  - ${f.where}: ${f.what}`).join('\n') +
            '\nAPI keys belong in Cloud Function secrets and are reached through processAIRequest. ' +
            'See docs/incident-2026-07-20-key-exposure.md.';
        if (isBuild) ctx.error(message);
        else ctx.warn(message);
    };

    return {
        name: 'heredara-secret-guard',

        configResolved(resolved) {
            config = resolved;
            isBuild = resolved.command === 'build';
            for (const name of options.allowedEnvValueNames ?? []) {
                const value = resolved.env[name];
                if (typeof value === 'string' && value) allowed.add(value);
            }
        },

        buildStart() {
            report(this, findDefineSecrets(config.define, allowed));
        },

        // Credential *names* are checked in real code and string literals only
        // (see blankComments). Credential *values* are checked everywhere,
        // comments included.
        transform(code, id) {
            if (!isClientModule(id, config.root)) return null;
            const where = id
                .split('?')[0]
                .replace(config.root, '')
                .replace(/^[\\/]/, '');
            report(this, [
                ...findForbiddenReferences(blankComments(code), where, allowedEnvNames),
                ...findSecretValues(code, where, allowed),
            ]);
            return null;
        },

        // Catches anything that slipped past transform — e.g. a value injected by
        // `define` or another plugin after the source was checked, or an asset
        // inlined as a data URI — plus everything in publicDir, which ships as-is.
        // `order: 'post'` so it runs after Vite's own HTML plugin has emitted the
        // final index.html (with %VITE_*% replaced and small assets inlined).
        generateBundle: {
            order: 'post',
            handler(_options, bundle) {
                const findings: Finding[] = [];
                for (const [fileName, output] of Object.entries(bundle)) {
                    const text =
                        output.type === 'chunk'
                            ? output.code
                            : typeof output.source === 'string'
                              ? output.source
                              : Buffer.from(output.source).toString('latin1');
                    findings.push(...findSecretValuesDeep(text, fileName, allowed));
                }
                if (config.publicDir && config.build.copyPublicDir !== false) {
                    for (const file of listFiles(config.publicDir)) {
                        const where = path.relative(config.root, file).split(path.sep).join('/');
                        const text = fs.readFileSync(file).toString('latin1');
                        findings.push(...findSecretValuesDeep(text, where, allowed));
                    }
                }
                report(this, findings);
            },
        },
    };
}

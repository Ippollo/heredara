/**
 * getRemoteConfigValue: concurrent callers on a cold cache share one getTemplate call, and
 * a failed fetch is not remembered. firebase-admin is mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getTemplate = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/node_modules/firebase-admin/lib/esm/remote-config/index.js', () => ({
    getRemoteConfig: () => ({ getTemplate }),
}));

const template = { parameters: { ai_model_chat: { defaultValue: { value: 'model-x' } } } };

// A fresh module per test, so the cache starts cold
async function load() {
    vi.resetModules();
    return await import('../../functions/src/config');
}

beforeEach(() => {
    getTemplate.mockReset();
});

describe('getRemoteConfigValue', () => {
    it('makes one getTemplate call for concurrent callers', async () => {
        getTemplate.mockResolvedValue(template);
        const { getRemoteConfigValue } = await load();
        const [a, b] = await Promise.all([
            getRemoteConfigValue('ai_model_chat', 'default'),
            getRemoteConfigValue('ai_model_chat', 'default'),
        ]);
        expect(a).toBe('model-x');
        expect(b).toBe('model-x');
        expect(getTemplate).toHaveBeenCalledTimes(1);
    });

    it('serves later calls from the cache', async () => {
        getTemplate.mockResolvedValue(template);
        const { getRemoteConfigValue } = await load();
        await getRemoteConfigValue('ai_model_chat', 'default');
        await getRemoteConfigValue('other', 'fallback');
        expect(getTemplate).toHaveBeenCalledTimes(1);
    });

    it('falls back for every concurrent caller when the fetch fails, then retries', async () => {
        getTemplate.mockRejectedValueOnce(new Error('boom'));
        const { getRemoteConfigValue, DEFAULT_CONFIG } = await load();
        const [a, b] = await Promise.all([
            getRemoteConfigValue('ai_model_chat', 'default'),
            getRemoteConfigValue('ai_model_chat', 'default'),
        ]);
        expect(a).toBe(DEFAULT_CONFIG.ai_model_chat);
        expect(b).toBe(DEFAULT_CONFIG.ai_model_chat);
        expect(getTemplate).toHaveBeenCalledTimes(1);

        getTemplate.mockResolvedValue(template);
        expect(await getRemoteConfigValue('ai_model_chat', 'default')).toBe('model-x');
        expect(getTemplate).toHaveBeenCalledTimes(2);
    });
});

describe('getThinkingLevel', () => {
    const withLevels = (levels: Record<string, string>) =>
        getTemplate.mockResolvedValue({
            parameters: Object.fromEntries(
                Object.entries(levels).map(([key, value]) => [key, { defaultValue: { value } }])
            ),
        });

    it('uses the task default over the global level for the slow tasks', async () => {
        withLevels({ ai_thinking_level: 'HIGH' });
        const { getThinkingLevel } = await load();
        expect(await getThinkingLevel('creative')).toBe('low');
        expect(await getThinkingLevel('archivist')).toBe('medium');
        expect(await getThinkingLevel('chat')).toBe('low');
        expect(await getThinkingLevel('singleEntry')).toBe('high');
    });

    it('lets Remote Config override a task default', async () => {
        withLevels({ ai_thinking_level_creative: 'HIGH' });
        const { getThinkingLevel } = await load();
        expect(await getThinkingLevel('creative')).toBe('high');
    });
});

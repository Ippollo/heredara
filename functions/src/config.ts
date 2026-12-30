/**
 * Remote Config and Configuration Utilities
 *
 * Provides caching and fallback for Firebase Remote Config values
 * used to dynamically configure AI models and features.
 */

import { getRemoteConfig } from 'firebase-admin/remote-config';
import * as logger from 'firebase-functions/logger';

// Remote Config caching for dynamic AI model configuration
let remoteConfigCache: Record<string, string> | null = null;
let remoteConfigCacheTime = 0;
const CACHE_DURATION_MS = 5 * 60 * 1000; // 5 minutes
let remoteConfigFetch: Promise<Record<string, string>> | null = null;

/** The default value of each template parameter. */
async function fetchRemoteConfigDefaults(): Promise<Record<string, string>> {
    const template = await getRemoteConfig().getTemplate();
    const values: Record<string, string> = {};
    if (template.parameters) {
        for (const [paramKey, paramValue] of Object.entries(template.parameters)) {
            if ((paramValue as any).defaultValue?.value) {
                values[paramKey] = (paramValue as any).defaultValue.value;
            }
        }
    }
    return values;
}

// Default model values (fallbacks if Remote Config fails)
export const DEFAULT_CONFIG: Record<string, any> = {
    ai_model_transcription: 'gemini-3.8-flash',
    ai_model_single_entry: 'gemini-3.8-flash',
    ai_model_multi_entry: 'gemini-4-argon',
    ai_model_creative: 'gemini-4-argon',
    ai_model_chat: 'gemini-3.8-flash',
    ai_model_image_generation: 'gemini-3.1-flash-lite-image',
    ai_model_image_edit: 'gemini-3.1-flash-lite-image',
    ai_timeout_seconds: 540,
    feature_memory_scape_enabled: false,
    // AI invite-only allowlist (src/aiAccess.ts). Fails closed: only an explicit false
    // turns it off.
    feature_ai_allowlist_enforced: true,
    ai_thinking_level: 'HIGH',
};

/**
 * Tasks that don't use the global thinking level unless Remote Config says so. At HIGH the
 * multi-entry and creative models take about a minute, and a phone or tablet can drop the
 * connection while it waits. A short Mentor reply took over 30 seconds.
 */
export const TASK_THINKING_LEVELS: Readonly<Record<string, string>> = Object.freeze({
    // Writes the short image description for Memory Scape.
    creative: 'low',
    // The Mentor: a conversation needs a quick reply, usually 2-4 sentences.
    chat: 'low',
    // The core profile behind Insights.
    archivist: 'medium',
});

/**
 * Get a Remote Config value by key with caching.
 */
export async function getRemoteConfigValue(key: string, defaultValue: any): Promise<any> {
    const now = Date.now();

    // Return cached value if still valid
    if (remoteConfigCache && now - remoteConfigCacheTime < CACHE_DURATION_MS) {
        const value = remoteConfigCache[key] ?? defaultValue;
        logger.info('[RemoteConfig] Using cached value', { key, value });
        return value;
    }

    try {
        // Concurrent callers share one fetch; it is cleared when it settles (also on
        // failure), so a later call tries again.
        if (!remoteConfigFetch) {
            remoteConfigFetch = fetchRemoteConfigDefaults().finally(() => {
                remoteConfigFetch = null;
            });
        }
        remoteConfigCache = await remoteConfigFetch;
        remoteConfigCacheTime = now;
        const value = remoteConfigCache[key] ?? defaultValue;
        logger.info('[RemoteConfig] Fetched fresh value', { key, value });
        return value;
    } catch (error: any) {
        logger.warn('[RemoteConfig] Failed to fetch, using default', {
            key,
            defaultValue,
            error: error.message,
        });
        return DEFAULT_CONFIG[key] ?? defaultValue;
    }
}

/**
 * Get thinking level for a specific task: its own Remote Config key, then its default in
 * TASK_THINKING_LEVELS, then the global setting.
 */
export async function getThinkingLevel(taskKey: string): Promise<string | null> {
    // First try task-specific key
    const taskSpecificKey = `ai_thinking_level_${taskKey}`;
    const taskSpecificValue = await getRemoteConfigValue(taskSpecificKey, null);

    // SDK expects lowercase values: 'minimal', 'low', 'medium', 'high'
    const validLevels = ['minimal', 'low', 'medium', 'high'];

    if (taskSpecificValue && validLevels.includes(taskSpecificValue.toLowerCase())) {
        const level = taskSpecificValue.toLowerCase();
        logger.info('[ThinkingLevel] Using task-specific level', { taskKey, level });
        return level;
    }

    if (Object.hasOwn(TASK_THINKING_LEVELS, taskKey)) {
        const level = TASK_THINKING_LEVELS[taskKey];
        logger.info('[ThinkingLevel] Using task default', { taskKey, level });
        return level;
    }

    // Fallback to global setting
    const globalValue = await getRemoteConfigValue(
        'ai_thinking_level',
        DEFAULT_CONFIG.ai_thinking_level
    );
    if (globalValue && validLevels.includes(globalValue.toLowerCase())) {
        const level = globalValue.toLowerCase();
        logger.info('[ThinkingLevel] Using global level', { taskKey, level });
        return level;
    }

    return null; // Let model use its default
}

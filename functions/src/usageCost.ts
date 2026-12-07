/**
 * What each Vertex AI call actually used, per user, per UTC day, per feature (design:
 * docs/ai-usage-limits.md, "Cost record"). Numbers only: token counts, call counts, image
 * counts. Never any content.
 *
 * - aiService.ts wraps the model methods of the one GenAI client (instrumentClient), so
 *   every successful response is passed to recordModelUsage with the request's model.
 * - Who and what come from an AsyncLocalStorage context, so no handler signature changes:
 *   runWithUsageContext({ uid, feature }, fn) collects the totals of every call made
 *   inside fn, then writes them in ONE Firestore update to users/{uid}/aiUsage/{day}:
 *
 *     cost: { [feature]: { [modelKey]: { calls, inputTokens, outputTokens, ... } } }
 *
 *   as FieldValue.increment()s, merged into the day document the limit counters use.
 *   The limit code reads only its own group fields, so the `cost` map does not affect it.
 * - Recording never makes a request fail: a flush error is logged and swallowed, and the
 *   flush runs in a finally, because a call that was billed is recorded even if the
 *   handler fails afterwards.
 * - A model call made outside any context is logged (once per model and method) and
 *   not recorded.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import { modelKey } from './aiPrices';
import {
    dayKey,
    dayResetsAt,
    EXPIRE_AFTER_MS,
    USAGE_COLLECTION,
    USAGE_EXPIRE_FIELD,
} from './usageLimits';

export type CostMetrics = Record<string, number>;
/** modelKey -> metric -> number */
export type CostTotals = Record<string, CostMetrics>;

export interface UsageContext {
    uid: string;
    feature: string;
    /**
     * Checked just before the write; false skips it. Background triggers pass the
     * account check: deleting an account deletes its entries, which fires onEntryChange,
     * and a rebuild that was running must not recreate users/{uid}/aiUsage.
     */
    shouldWrite?: () => Promise<boolean>;
}

interface ActiveContext extends UsageContext {
    totals: CostTotals;
    startedAt: number;
}

const storage = new AsyncLocalStorage<ActiveContext>();

export { modelKey };

/** A feature name safe as a map key. Actions are already checked names; this is belt and braces. */
function featureKey(feature: string): string {
    return String(feature || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_');
}

// ---- Metric extraction (field names from @google/genai types) ----------------------

const add = (out: CostMetrics, name: string, n: unknown) => {
    if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[name] = (out[name] ?? 0) + n;
};

interface ModalityCount {
    modality?: string;
    tokenCount?: number;
}

/** A successful generateContent response: calls, tokens, and the input split by modality. */
export function metricsFromGenerateContent(response: any): CostMetrics {
    const out: CostMetrics = { calls: 1 };
    const u = response?.usageMetadata;
    if (!u) return out;
    add(out, 'inputTokens', u.promptTokenCount);
    add(out, 'outputTokens', u.candidatesTokenCount);
    add(out, 'thinkingTokens', u.thoughtsTokenCount);
    add(out, 'cachedTokens', u.cachedContentTokenCount);
    const byModality: Record<string, string> = {
        AUDIO: 'inputAudioTokens',
        IMAGE: 'inputImageTokens',
        TEXT: 'inputTextTokens',
    };
    for (const d of (Array.isArray(u.promptTokensDetails)
        ? u.promptTokensDetails
        : []) as ModalityCount[]) {
        const metric = d?.modality ? byModality[String(d.modality)] : undefined;
        if (metric) add(out, metric, d.tokenCount);
    }
    // Image output is priced differently from text output (gemini-2.5-flash-image).
    for (const d of (Array.isArray(u.candidatesTokensDetails)
        ? u.candidatesTokensDetails
        : []) as ModalityCount[]) {
        if (d?.modality === 'IMAGE') add(out, 'outputImageTokens', d.tokenCount);
    }
    return out;
}

/** A successful generateImages response: one call, and the images actually generated. */
export function metricsFromGenerateImages(response: any): CostMetrics {
    const out: CostMetrics = { calls: 1 };
    const images = Array.isArray(response?.generatedImages)
        ? response.generatedImages.filter((g: any) => g?.image)
        : [];
    add(out, 'images', images.length);
    return out;
}

/** Characters of text in an embedContent `contents` argument. */
export function countChars(contents: unknown): number {
    if (typeof contents === 'string') return contents.length;
    if (Array.isArray(contents)) return contents.reduce((n, c) => n + countChars(c), 0);
    if (contents && typeof contents === 'object') {
        const c = contents as { text?: unknown; parts?: unknown };
        return countChars(c.text) + countChars(c.parts);
    }
    return 0;
}

/**
 * A successful embedContent response: one call, the embeddings returned, the characters
 * sent (Vertex's billable count when it reports one), and tokens if it reports them.
 */
export function metricsFromEmbedContent(response: any, params?: any): CostMetrics {
    const out: CostMetrics = { calls: 1 };
    const embeddings = Array.isArray(response?.embeddings) ? response.embeddings : [];
    add(out, 'embeddings', embeddings.length);
    add(
        out,
        'inputChars',
        response?.metadata?.billableCharacterCount || countChars(params?.contents)
    );
    let tokens = 0;
    for (const e of embeddings) {
        const t = e?.statistics?.tokenCount;
        if (typeof t === 'number' && Number.isFinite(t)) tokens += t;
    }
    add(out, 'inputTokens', tokens || response?.usageMetadata?.promptTokenCount);
    return out;
}

// ---- Recording ----------------------------------------------------------------------

const warnedSites = new Set<string>();

/** Add one call's metrics to the running context. Never throws. */
export function recordModelUsage(model: string, metrics: CostMetrics, site = 'model'): void {
    try {
        const ctx = storage.getStore();
        if (!ctx) {
            const key = `${site}:${modelKey(model)}`;
            if (!warnedSites.has(key)) {
                warnedSites.add(key);
                logger.warn('[UsageCost] Model call outside a usage context; not recorded', {
                    site,
                    model,
                });
            }
            return;
        }
        const target = (ctx.totals[modelKey(model)] ??= {});
        for (const [name, n] of Object.entries(metrics)) add(target, name, n);
    } catch (error: any) {
        logger.warn('[UsageCost] Could not record usage', { error: error?.message });
    }
}

/** Write the context's totals in one merged update. Never throws. */
async function flush(ctx: ActiveContext): Promise<void> {
    try {
        const byModel: Record<string, Record<string, unknown>> = {};
        for (const [mk, metrics] of Object.entries(ctx.totals)) {
            const incs: Record<string, unknown> = {};
            for (const [name, n] of Object.entries(metrics)) incs[name] = FieldValue.increment(n);
            if (Object.keys(incs).length > 0) byModel[mk] = incs;
        }
        if (Object.keys(byModel).length === 0) return;
        if (ctx.shouldWrite && !(await ctx.shouldWrite())) {
            logger.info('[UsageCost] Cost record skipped', {
                uid: ctx.uid,
                feature: ctx.feature,
            });
            return;
        }

        await getFirestore()
            .collection('users')
            .doc(ctx.uid)
            .collection(USAGE_COLLECTION)
            .doc(dayKey(ctx.startedAt))
            .set(
                {
                    cost: { [featureKey(ctx.feature)]: byModel },
                    updatedAt: FieldValue.serverTimestamp(),
                    [USAGE_EXPIRE_FIELD]: new Date(
                        Date.parse(dayResetsAt(ctx.startedAt)) + EXPIRE_AFTER_MS
                    ),
                },
                { merge: true }
            );
    } catch (error: any) {
        logger.error('[UsageCost] Could not write the cost record', {
            uid: ctx.uid,
            feature: ctx.feature,
            error: error?.message,
        });
    }
}

/**
 * Run fn with a usage context, then record what its model calls used. The record is
 * written even if fn throws; the original result or error is returned unchanged.
 */
export async function runWithUsageContext<T>(ctx: UsageContext, fn: () => Promise<T>): Promise<T> {
    const active: ActiveContext = { ...ctx, totals: {}, startedAt: Date.now() };
    try {
        return await storage.run(active, fn);
    } finally {
        await flush(active);
    }
}

// ---- Client wrapping ----------------------------------------------------------------

const instrumented = new WeakSet<object>();

type Extractor = (response: any, params: any) => CostMetrics;
const WRAPPED_METHODS: Record<string, Extractor> = {
    generateContent: (r) => metricsFromGenerateContent(r),
    generateImages: (r) => metricsFromGenerateImages(r),
    embedContent: (r, p) => metricsFromEmbedContent(r, p),
};

/**
 * Wrap the model methods of a GenAI client (on the instance) so each successful response
 * is recorded. The response is returned untouched; a failed call records nothing.
 * Safe to call twice on the same client.
 */
export function instrumentClient<T extends { models: any }>(client: T): T {
    const models = client?.models;
    if (!models || instrumented.has(models)) return client;
    instrumented.add(models);
    for (const [method, extract] of Object.entries(WRAPPED_METHODS)) {
        const original = models[method];
        if (typeof original !== 'function') continue;
        const bound = original.bind(models);
        models[method] = async (params: any) => {
            const response = await bound(params);
            try {
                recordModelUsage(params?.model, extract(response, params), method);
            } catch {
                // recording must never fail the call
            }
            return response;
        };
    }
    return client;
}

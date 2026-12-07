/**
 * The maths behind functions/scripts/ai-cost-report.ts: turn the aiUsage day documents
 * (see usageCost.ts) into estimated cost. Pure: no Firestore, no clock, so it is tested
 * directly (test/functions/costReport.test.ts).
 *
 * A metric that has usage but no confirmed price is never costed as free: the model is
 * listed in `unknown` with what is missing, and that part is left out of the totals.
 */

import { ModelPrice, PricePeriod, priceTableByKey } from './aiPrices';

type Metrics = Record<string, number>;

export interface DayUsage {
    uid: string;
    /** YYYY-MM-DD */
    day: string;
    /** The whole day document's data. */
    data: Record<string, any>;
}

export interface CostResult {
    usd: number;
    /** What had usage but no price, e.g. "inputAudioTokens". Empty when fully priced. */
    missing: string[];
    /** Set when the token count had to be estimated (embeddings with no token statistics). */
    estimated: boolean;
}

const PER_MILLION = 1_000_000;
const CHARS_PER_TOKEN = 4;

/** The price period in force on a UTC day (the latest one that has started). */
export function periodFor(price: ModelPrice, day: string): PricePeriod | undefined {
    let found: PricePeriod | undefined;
    for (const p of [...price.periods].sort((a, b) => a.from.localeCompare(b.from))) {
        if (p.from <= day) found = p;
    }
    return found;
}

/** Estimated USD for one model's metrics on one day. */
export function costForMetrics(
    price: ModelPrice | undefined,
    metrics: Metrics,
    day: string
): CostResult {
    const missing: string[] = [];
    const period = price && periodFor(price, day);
    if (!period) {
        return { usd: 0, missing: ['model not in the price table'], estimated: false };
    }
    const m = (name: string) => Math.max(0, Number(metrics[name]) || 0);
    let usd = 0;
    let estimated = false;

    const charge = (tokens: number, rate: number | null | undefined, label: string) => {
        if (tokens <= 0) return;
        if (rate === null || rate === undefined) {
            missing.push(label);
            return;
        }
        usd += (tokens * rate) / PER_MILLION;
    };

    // Input. Tokens with no modality split are counted as text.
    let inputTokens = m('inputTokens');
    const audio = m('inputAudioTokens');
    const image = m('inputImageTokens');
    const text = m('inputTextTokens');
    const isEmbedding = m('embeddings') > 0;
    if (isEmbedding && inputTokens === 0 && m('inputChars') > 0) {
        inputTokens = Math.ceil(m('inputChars') / CHARS_PER_TOKEN);
        estimated = true;
    }
    const textTokens = text + Math.max(0, inputTokens - audio - image - text);
    charge(textTokens, period.inputText, 'inputTextTokens');
    charge(audio, period.inputAudio, 'inputAudioTokens');
    charge(image, period.inputImage, 'inputImageTokens');

    // Cached input is part of inputTokens (billed above at the text rate, assumed):
    // swap the cached share to the cached rate.
    const cached = m('cachedTokens');
    if (cached > 0) {
        if (period.cachedInput === null || period.cachedInput === undefined) {
            missing.push('cachedTokens');
        } else {
            usd += (cached * (period.cachedInput - (period.inputText ?? 0))) / PER_MILLION;
        }
    }

    // Output: thinking is billed as output; image output tokens may have their own rate.
    const outputImage = Math.min(m('outputImageTokens'), m('outputTokens'));
    charge(m('outputTokens') - outputImage + m('thinkingTokens'), period.output, 'outputTokens');
    charge(outputImage, period.outputImage ?? period.output, 'outputImageTokens');

    // Per generated image.
    const images = m('images');
    if (images > 0) {
        if (period.perImage === null || period.perImage === undefined) missing.push('images');
        else usd += images * period.perImage;
    }

    return { usd, missing, estimated };
}

// ---- The report ---------------------------------------------------------------------

export interface UserTotal {
    uid: string;
    usd: number;
}

export interface CostReport {
    activeUsers: number;
    /** Active users whose days in range hold no cost record (usage before recording began). */
    usersWithoutCostRecord: number;
    totalUsd: number;
    byFeature: Record<string, number>;
    /** By model key (the id with '.' and '/' replaced by '_'). */
    byModel: Record<string, number>;
    entries: number;
    /** All estimated cost divided by entries (0 entries gives null). */
    costPerEntry: number | null;
    /** Only transcribeEntry, analyzeEntry and analyzeTranscript, divided by entries. */
    costPerEntryPipeline: number | null;
    perUser: { median: number; mean: number; heaviest: UserTotal[] };
    /** Model key -> what is unpriced, and how many calls used it. */
    unknown: Record<string, { missing: string[]; calls: number }>;
    estimatedModels: string[];
}

/** The features whose calls are counted as entries. */
export const ENTRY_FEATURES = ['analyzeEntry', 'analyzeTranscript'];
const PIPELINE_FEATURES = ['transcribeEntry', ...ENTRY_FEATURES];

export function median(values: number[]): number {
    if (values.length === 0) return 0;
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Any usage at all: a group counter above 0, or a cost record. */
export function hasUsage(data: Record<string, any>): boolean {
    if (data.cost && typeof data.cost === 'object' && Object.keys(data.cost).length > 0) {
        return true;
    }
    return Object.values(data).some((v) => typeof v === 'number' && v > 0);
}

export function buildReport(
    days: DayUsage[],
    prices: Record<string, ModelPrice> = priceTableByKey(),
    heaviestCount = 5
): CostReport {
    const userUsd = new Map<string, number>();
    const usersWithCost = new Set<string>();
    const byFeature: Record<string, number> = {};
    const byModel: Record<string, number> = {};
    const unknown: CostReport['unknown'] = {};
    const estimatedModels = new Set<string>();
    let totalUsd = 0;
    let entries = 0;
    let pipelineUsd = 0;

    for (const { uid, day, data } of days) {
        if (!hasUsage(data)) continue;
        if (!userUsd.has(uid)) userUsd.set(uid, 0);
        const cost = data.cost;
        if (!cost || typeof cost !== 'object') continue;
        usersWithCost.add(uid);

        for (const [feature, models] of Object.entries<any>(cost)) {
            for (const [mk, metrics] of Object.entries<any>(models ?? {})) {
                const result = costForMetrics(prices[mk], metrics ?? {}, day);
                totalUsd += result.usd;
                userUsd.set(uid, (userUsd.get(uid) ?? 0) + result.usd);
                byFeature[feature] = (byFeature[feature] ?? 0) + result.usd;
                byModel[mk] = (byModel[mk] ?? 0) + result.usd;
                if (ENTRY_FEATURES.includes(feature)) entries += Number(metrics?.calls) || 0;
                if (PIPELINE_FEATURES.includes(feature)) pipelineUsd += result.usd;
                if (result.estimated) estimatedModels.add(mk);
                if (result.missing.length > 0) {
                    const u = (unknown[mk] ??= { missing: [], calls: 0 });
                    for (const label of result.missing) {
                        if (!u.missing.includes(label)) u.missing.push(label);
                    }
                    u.calls += Number(metrics?.calls) || 0;
                }
            }
        }
    }

    const totals: UserTotal[] = [...userUsd.entries()].map(([uid, usd]) => ({ uid, usd }));
    const values = totals.map((t) => t.usd);
    return {
        activeUsers: totals.length,
        usersWithoutCostRecord: totals.filter((t) => !usersWithCost.has(t.uid)).length,
        totalUsd,
        byFeature,
        byModel,
        entries,
        costPerEntry: entries > 0 ? totalUsd / entries : null,
        costPerEntryPipeline: entries > 0 ? pipelineUsd / entries : null,
        perUser: {
            median: median(values),
            mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0,
            heaviest: [...totals].sort((a, b) => b.usd - a.usd).slice(0, heaviestCount),
        },
        unknown,
        estimatedModels: [...estimatedModels],
    };
}

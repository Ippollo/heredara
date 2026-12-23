/**
 * List prices for the models the functions can call, used only by the cost report
 * (functions/scripts/ai-cost-report.ts, maths in costReport.ts). Nothing at runtime
 * reads this file.
 *
 * Units: token prices are USD per 1M tokens; perImage is USD per generated image.
 * A price of null means "not confirmed": the report lists the model as unknown and
 * leaves that part out of the totals. It is never treated as free, and never guessed.
 *
 * Prices change. Each model has dated periods (`from` is the first UTC day the price
 * applies), plus the page it came from and the day it was checked. Re-check against
 * https://cloud.google.com/vertex-ai/generative-ai/pricing when a model or its
 * Remote Config key changes. These are Global-endpoint, standard-tier list prices (the
 * functions call Vertex with location "global"); batch, flex, priority and promotional
 * credits are not modelled, so the report is an estimate to compare with the bill.
 */

/** A model id as the key used in the aiUsage `cost` map: no '.' or '/'. */
export function modelKey(model: string): string {
    return String(model || 'unknown').replace(/[./]/g, '_');
}

export interface PricePeriod {
    /** First UTC day (YYYY-MM-DD) this price applies. */
    from: string;
    /** Input per 1M tokens. */
    inputText: number | null;
    inputAudio: number | null;
    inputImage: number | null;
    /** Output per 1M tokens, thinking tokens included. */
    output: number | null;
    /** Image output per 1M tokens (image-generating Gemini models only). */
    outputImage?: number | null;
    /** Cached input per 1M tokens. */
    cachedInput: number | null;
    /** USD per generated image (Imagen). */
    perImage?: number | null;
}

export interface ModelPrice {
    source: string;
    checkedOn: string;
    note?: string;
    periods: PricePeriod[];
}

const SOURCE = 'https://cloud.google.com/vertex-ai/generative-ai/pricing';
const CHECKED = '2026-12-06';
const BEGINNING = '1970-01-01';

export const AI_PRICES: Record<string, ModelPrice> = {
    // DEFAULT_CONFIG ai_model_transcription, ai_model_single_entry, ai_model_chat
    'gemini-3.8-flash': {
        source: SOURCE,
        checkedOn: CHECKED,
        note: 'Audio and image input cost the same as text. The price doubles on 2027-01-01.',
        periods: [
            {
                from: BEGINNING,
                inputText: 0.75,
                inputAudio: 0.75,
                inputImage: 0.75,
                output: 3.75,
                cachedInput: 0.075,
            },
            {
                from: '2027-01-01',
                inputText: 1.5,
                inputAudio: 1.5,
                inputImage: 1.5,
                output: 7.5,
                cachedInput: 0.15,
            },
        ],
    },
    // DEFAULT_CONFIG ai_model_multi_entry, ai_model_creative
    'gemini-4-argon': {
        source: SOURCE,
        checkedOn: CHECKED,
        note: 'Doubled on 2026-12-01. The 50% promotional credit on net spend is not modelled.',
        periods: [
            {
                from: BEGINNING,
                inputText: 2,
                inputAudio: 2,
                inputImage: 2,
                output: 10,
                cachedInput: 0.1,
            },
            {
                from: '2026-12-01',
                inputText: 4,
                inputAudio: 4,
                inputImage: 4,
                output: 20,
                cachedInput: 0.2,
            },
        ],
    },
    // DEFAULT_CONFIG ai_model_image_generation, ai_model_image_edit
    'gemini-3.1-flash-lite-image': {
        source: SOURCE,
        checkedOn: '2026-12-22',
        note: 'A 1K image is 1120 output tokens (about $0.034). No audio input price is listed.',
        periods: [
            {
                from: BEGINNING,
                inputText: 0.25,
                inputAudio: null,
                inputImage: 0.25,
                output: 1.5,
                outputImage: 30,
                cachedInput: 0.025,
            },
        ],
    },
    // The image generation default until 2026-12-22 (since shut down); kept for old usage
    'imagen-4.0-fast-generate-001': {
        source: SOURCE,
        checkedOn: CHECKED,
        note: 'Billed per generated image, not per token.',
        periods: [
            {
                from: BEGINNING,
                inputText: null,
                inputAudio: null,
                inputImage: null,
                output: null,
                cachedInput: null,
                perImage: 0.02,
            },
        ],
    },
    // The image edit default until 2026-12-22; kept for old usage
    'gemini-2.5-flash-image': {
        source: SOURCE,
        checkedOn: CHECKED,
        note: 'The page lists no audio input or cached input price for this model; both are null.',
        periods: [
            {
                from: BEGINNING,
                inputText: 0.3,
                inputAudio: null,
                inputImage: 0.3,
                output: 2.5,
                outputImage: 30,
                cachedInput: null,
            },
        ],
    },
    // DEFAULT_EMBEDDING_MODEL in handlers/mentorMemory.ts (Remote Config ai_model_embedding)
    'gemini-embedding-001': {
        source: SOURCE,
        checkedOn: CHECKED,
        note: 'Priced per 1M input tokens (online). If Vertex reports no token count, the report estimates tokens as characters / 4.',
        periods: [
            {
                from: BEGINNING,
                inputText: 0.15,
                inputAudio: null,
                inputImage: null,
                output: null,
                cachedInput: null,
            },
        ],
    },
};

/** The table keyed by modelKey(), which is how models appear in the aiUsage cost map. */
export function priceTableByKey(
    table: Record<string, ModelPrice> = AI_PRICES
): Record<string, ModelPrice> {
    const out: Record<string, ModelPrice> = {};
    for (const [id, price] of Object.entries(table)) out[modelKey(id)] = price;
    return out;
}

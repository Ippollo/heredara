/**
 * The cost report maths (functions/src/costReport.ts) and the price table
 * (functions/src/aiPrices.ts). Pure: no mocks.
 */
import { describe, it, expect } from 'vitest';
import {
    buildReport,
    costForMetrics,
    hasUsage,
    median,
    periodFor,
} from '../../functions/src/costReport';
import { AI_PRICES, modelKey, priceTableByKey } from '../../functions/src/aiPrices';

const prices = priceTableByKey();
const FLASH = modelKey('gemini-3.8-flash');
const ARGON = modelKey('gemini-4-argon');

describe('price table', () => {
    it('has a source and a checked date on every model', () => {
        for (const p of Object.values(AI_PRICES)) {
            expect(p.source).toMatch(/^https:\/\/cloud\.google\.com\//);
            expect(p.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
    });

    it('covers the default models', () => {
        for (const id of [
            'gemini-3.8-flash',
            'gemini-4-argon',
            'gemini-3.1-flash-lite-image',
            'gemini-embedding-001',
        ]) {
            expect(AI_PRICES).toHaveProperty(id);
        }
    });

    it('picks the price period for the day', () => {
        expect(periodFor(AI_PRICES['gemini-4-argon'], '2026-11-30')?.output).toBe(10);
        expect(periodFor(AI_PRICES['gemini-4-argon'], '2026-12-01')?.output).toBe(20);
        expect(periodFor(AI_PRICES['gemini-3.8-flash'], '2026-12-31')?.output).toBe(3.75);
        expect(periodFor(AI_PRICES['gemini-3.8-flash'], '2027-01-01')?.output).toBe(7.5);
    });
});

describe('costForMetrics', () => {
    it('prices text tokens, with thinking billed as output', () => {
        const r = costForMetrics(
            prices[FLASH],
            { calls: 1, inputTokens: 1_000_000, outputTokens: 100_000, thinkingTokens: 100_000 },
            '2026-12-10'
        );
        // 1M in at 0.75 + 200k out at 3.75
        expect(r.usd).toBeCloseTo(0.75 + 0.75, 6);
        expect(r.missing).toEqual([]);
    });

    it('prices audio at the audio rate', () => {
        const r = costForMetrics(
            prices[modelKey('gemini-2.5-flash-image')],
            { inputTokens: 1000, inputTextTokens: 1000 },
            '2026-12-10'
        );
        expect(r.usd).toBeCloseTo((1000 * 0.3) / 1e6, 9);
        const audio = costForMetrics(
            prices[modelKey('gemini-2.5-flash-image')],
            { inputTokens: 1000, inputAudioTokens: 1000 },
            '2026-12-10'
        );
        expect(audio.missing).toEqual(['inputAudioTokens']);
        expect(audio.usd).toBe(0);
    });

    it('uses the cached rate for the cached share', () => {
        const r = costForMetrics(
            prices[FLASH],
            { inputTokens: 1_000_000, cachedTokens: 1_000_000 },
            '2026-12-10'
        );
        expect(r.usd).toBeCloseTo(0.075, 9);
    });

    it('prices images and image output', () => {
        expect(
            costForMetrics(
                prices[modelKey('imagen-4.0-fast-generate-001')],
                { images: 3 },
                '2026-12-10'
            ).usd
        ).toBeCloseTo(0.06, 9);
        const edit = costForMetrics(
            prices[modelKey('gemini-2.5-flash-image')],
            { outputTokens: 1_300, outputImageTokens: 1_290 },
            '2026-12-10'
        );
        expect(edit.usd).toBeCloseTo((10 * 2.5 + 1290 * 30) / 1e6, 9);
        const lite = costForMetrics(
            prices[modelKey('gemini-3.1-flash-lite-image')],
            { outputTokens: 1_120, outputImageTokens: 1_120 },
            '2026-12-22'
        );
        expect(lite.usd).toBeCloseTo(0.0336, 9);
    });

    it('estimates embedding tokens from characters when none are reported', () => {
        const r = costForMetrics(
            prices[modelKey('gemini-embedding-001')],
            { embeddings: 1, inputChars: 4_000_000 },
            '2026-12-10'
        );
        expect(r.estimated).toBe(true);
        expect(r.usd).toBeCloseTo(0.15, 9);
    });

    it('never treats an unknown model as free', () => {
        const r = costForMetrics(undefined, { calls: 1, inputTokens: 5 }, '2026-12-10');
        expect(r.missing).toEqual(['model not in the price table']);
    });

    it('reports a null price as missing', () => {
        const r = costForMetrics(
            {
                source: 's',
                checkedOn: '2026-12-06',
                periods: [
                    {
                        from: '1970-01-01',
                        inputText: 1,
                        inputAudio: null,
                        inputImage: null,
                        output: null,
                        cachedInput: null,
                    },
                ],
            },
            { inputTokens: 1_000_000, outputTokens: 10 },
            '2026-12-10'
        );
        expect(r.missing).toEqual(['outputTokens']);
        expect(r.usd).toBeCloseTo(1, 9);
    });
});

describe('median and hasUsage', () => {
    it('takes the middle, or the mean of the middle two', () => {
        expect(median([])).toBe(0);
        expect(median([3, 1, 2])).toBe(2);
        expect(median([1, 2, 3, 10])).toBe(2.5);
    });

    it('sees usage in a counter or a cost map, not in the timestamps', () => {
        expect(hasUsage({ updatedAt: {}, expireAt: {} })).toBe(false);
        expect(hasUsage({ mentor: 0 })).toBe(false);
        expect(hasUsage({ mentor: 2 })).toBe(true);
        expect(hasUsage({ cost: { f: { m: { calls: 1 } } } })).toBe(true);
    });
});

describe('buildReport', () => {
    const day = (uid: string, d: string, data: Record<string, any>) => ({ uid, day: d, data });
    const days = [
        day('aaaaaaaa', '2026-12-10', {
            analyze: 2,
            cost: {
                analyzeTranscript: { [FLASH]: { calls: 1, inputTokens: 1_000_000 } },
                transcribeEntry: { [FLASH]: { calls: 1, inputTokens: 1_000_000 } },
                mentorChat: { 'mystery-model': { calls: 4, inputTokens: 10 } },
            },
        }),
        day('bbbbbbbb', '2026-12-10', {
            cost: { analyzeEntry: { [ARGON]: { calls: 2, inputTokens: 1_000_000 } } },
        }),
        day('cccccccc', '2026-12-10', { mentor: 3 }),
        day('dddddddd', '2026-12-11', { updatedAt: {} }),
    ];
    const report = buildReport(days, prices);

    it('counts active users, including ones with no cost record', () => {
        expect(report.activeUsers).toBe(3);
        expect(report.usersWithoutCostRecord).toBe(1);
    });

    it('totals by feature and by model', () => {
        expect(report.byFeature.analyzeTranscript).toBeCloseTo(0.75, 9);
        expect(report.byFeature.analyzeEntry).toBeCloseTo(4, 9);
        expect(report.byModel[FLASH]).toBeCloseTo(1.5, 9);
        expect(report.totalUsd).toBeCloseTo(1.5 + 4, 9);
    });

    it('computes cost per entry from analyzeEntry and analyzeTranscript calls', () => {
        expect(report.entries).toBe(3);
        expect(report.costPerEntry).toBeCloseTo(5.5 / 3, 9);
        expect(report.costPerEntryPipeline).toBeCloseTo(5.5 / 3, 9);
    });

    it('computes per-user median, mean and heaviest', () => {
        expect(report.perUser.median).toBeCloseTo(1.5, 9);
        expect(report.perUser.mean).toBeCloseTo(5.5 / 3, 9);
        expect(report.perUser.heaviest[0]).toEqual({ uid: 'bbbbbbbb', usd: expect.closeTo(4, 9) });
    });

    it('lists models with unknown prices instead of counting them as free', () => {
        expect(report.unknown).toEqual({
            'mystery-model': { missing: ['model not in the price table'], calls: 4 },
        });
        expect(report.byModel['mystery-model']).toBe(0);
    });

    it('has no cost per entry with no entries', () => {
        const r = buildReport([day('a', '2026-12-10', { mentor: 1 })], prices);
        expect(r.costPerEntry).toBeNull();
        expect(r.activeUsers).toBe(1);
    });
});

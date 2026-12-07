import { describe, expect, it } from 'vitest';
import {
    normalizeAnalysis,
    parseJsonResponse,
    readTranscription,
} from '../../functions/handlers/analysisJson';

const good = {
    title: 'River Walk',
    summary: 'You walked.',
    mood: 'Calm',
    tags: ['walk'],
    insights: [{ type: 'memory', title: 'T', content: 'C' }],
};

describe('parseJsonResponse', () => {
    it('parses plain JSON', () => {
        expect(parseJsonResponse(JSON.stringify(good))).toEqual(good);
    });

    it('finds JSON surrounded by prose', () => {
        const text = `Here you go: ${JSON.stringify(good)} Hope that helps {not json}.`;
        expect(parseJsonResponse(text)).toEqual(good);
    });

    it('reads a fenced block', () => {
        expect(parseJsonResponse('Sure:\n```json\n' + JSON.stringify(good) + '\n```\n')).toEqual(
            good
        );
        expect(parseJsonResponse('```\n{"a":1}\n```')).toEqual({ a: 1 });
    });

    it('takes the first object when two follow each other', () => {
        const text = `${JSON.stringify(good)}\n${JSON.stringify({ title: 'Second' })}`;
        expect(parseJsonResponse(text)).toEqual(good);
    });

    it('ignores braces inside strings', () => {
        const obj = { title: 'a } b { c', summary: 'say "hi" \\ }' };
        expect(parseJsonResponse('Result: ' + JSON.stringify(obj) + ' done')).toEqual(obj);
    });

    it('throws for empty, non-object or unparseable replies', () => {
        expect(() => parseJsonResponse('')).toThrow();
        expect(() => parseJsonResponse('no json here')).toThrow();
        expect(() => parseJsonResponse('[1,2]')).toThrow();
        expect(() => parseJsonResponse('{"a": ')).toThrow();
    });
});

describe('normalizeAnalysis', () => {
    it('passes well-formed input through unchanged', () => {
        expect(normalizeAnalysis(good)).toEqual(good);
    });

    it('fills defaults for missing fields', () => {
        expect(normalizeAnalysis({})).toEqual({
            title: 'Untitled Entry',
            summary: '',
            mood: 'Reflective',
            tags: [],
            insights: [],
        });
    });

    it('coerces a single string tag and trims', () => {
        expect(normalizeAnalysis({ ...good, tags: ' foo ', title: '  Hi  ' })).toMatchObject({
            tags: ['foo'],
            title: 'Hi',
        });
    });

    it('drops non-string tags', () => {
        expect(normalizeAnalysis({ ...good, tags: ['a', 3, null, ' b '] }).tags).toEqual([
            'a',
            'b',
        ]);
    });

    it('falls back when title is not a string', () => {
        expect(normalizeAnalysis({ ...good, title: 42 }).title).toBe('Untitled Entry');
    });

    it('cleans up insights', () => {
        const out = normalizeAnalysis({
            ...good,
            insights: [
                { type: 'weird', title: 5, content: 'kept' },
                { type: 'advice', title: 'x' },
                'plain text',
                7,
            ],
        });
        expect(out.insights).toEqual([
            { type: 'observation', title: '', content: 'kept' },
            { type: 'observation', title: '', content: 'plain text' },
        ]);
    });

    it('maps an invented mood', () => {
        expect(normalizeAnalysis({ mood: 'Contemplative' }).mood).toBe('Reflective');
    });

    it('throws when not an object', () => {
        for (const bad of [null, undefined, 'text', 5, ['a']]) {
            expect(() => normalizeAnalysis(bad)).toThrow(/not a JSON object/);
        }
    });
});

describe('readTranscription', () => {
    it('reads a string and ignores anything else', () => {
        expect(readTranscription({ transcription: ' hi ' })).toBe('hi');
        expect(readTranscription({ transcription: 3 })).toBe('');
        expect(readTranscription(null)).toBe('');
    });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { JournalEntry } from '../../types';

const zipFiles = vi.hoisted(() => new Map<string, unknown>());

vi.mock('jszip', () => ({
    default: class {
        file(name: string, content: unknown) {
            zipFiles.set(name, content);
        }
        async generateAsync() {
            return new Blob(['zip']);
        }
    },
}));

const getAllEntries = vi.hoisted(() => vi.fn());
const getEntryAudio = vi.hoisted(() => vi.fn());
const getEntryImage = vi.hoisted(() => vi.fn());
vi.mock('../../services/dbService', () => ({ getAllEntries, getEntryAudio, getEntryImage }));

import {
    buildBaseNames,
    buildJournalZip,
    entryToMarkdown,
    escapeMarkdown,
    exportJournal,
    slugify,
} from '../../services/journalExportService';

const entry = (over: Partial<JournalEntry> = {}): JournalEntry => ({
    id: 'e1',
    createdAt: new Date(2024, 2, 5, 9, 7).getTime(),
    transcription: 'Hello there.',
    title: 'A Good Day',
    mood: 'Happy',
    tags: ['family'],
    insights: [],
    isProcessing: false,
    inputType: 'audio',
    ...over,
});

const text = (name: string) => String(zipFiles.get(name));

beforeEach(() => {
    zipFiles.clear();
    getAllEntries.mockReset();
    getEntryAudio.mockReset().mockResolvedValue(undefined);
    getEntryImage.mockReset().mockResolvedValue(undefined);
    URL.createObjectURL = vi.fn(() => 'blob:test');
    URL.revokeObjectURL = vi.fn();
});

describe('file naming', () => {
    it('uses local time and a slug from the title', () => {
        const names = buildBaseNames([entry()]);
        expect(names.get('e1')).toBe('2024-03-05-0907-a-good-day');
    });

    it('makes slugs ASCII-safe and never empty', () => {
        expect(slugify('Café: "Mom\'s" <recipe>/../x?')).toBe('cafe-mom-s-recipe-x');
        expect(slugify('日本語')).toBe('entry');
        expect(slugify('')).toBe('entry');
        expect(slugify('a'.repeat(100)).length).toBeLessThanOrEqual(40);
    });

    it('keeps names unique when two entries share a minute and title', () => {
        const a = entry({ id: 'a' });
        const b = entry({ id: 'b' });
        const c = entry({ id: 'c', title: 'A GOOD DAY' });
        const names = buildBaseNames([a, b, c]);
        expect(new Set(names.values()).size).toBe(3);
        expect(names.get('b')).toBe('2024-03-05-0907-a-good-day-2');
    });
});

describe('Markdown', () => {
    it('writes title, date, mood, tags, prompt, transcription, summary and insights', () => {
        const md = entryToMarkdown(
            entry({
                prompt: 'What made you smile?',
                summary: 'A short summary.',
                insights: [{ type: 'memory', title: 'Warm', content: 'Remember this.' }],
            })
        );
        expect(md).toContain('# A Good Day');
        expect(md).toContain('March 5, 2024');
        expect(md).toContain('- Mood: Happy');
        expect(md).toContain('- Tags: family');
        expect(md).toContain('- Prompt: What made you smile?');
        expect(md).toContain('Hello there.');
        expect(md).toContain('A short summary.');
        expect(md).toContain('### Warm (memory)');
        expect(md).toContain('Remember this.');
    });

    it('escapes HTML and Markdown syntax', () => {
        expect(escapeMarkdown('<script>x</script> & *b* _i_ [l]')).toBe(
            '&lt;script&gt;x&lt;/script&gt; &amp; \\*b\\* \\_i\\_ \\[l\\]'
        );
        expect(escapeMarkdown('# not a heading\n- not a list')).toBe(
            '\\# not a heading\n\\- not a list'
        );
        expect(escapeMarkdown(`It's "fine"`)).toBe(`It's "fine"`);
        const md = entryToMarkdown(entry({ title: 'Line1\n# Evil <b>' }));
        expect(md.split('\n')[0]).toBe('# Line1 \\# Evil &lt;b&gt;');
    });
});

describe('buildJournalZip', () => {
    it('writes entries, journal.json and README with the export date', async () => {
        const later = entry({
            id: 'e2',
            title: 'Later',
            createdAt: new Date(2024, 3, 1, 8).getTime(),
        });
        const r = await buildJournalZip([entry(), later], undefined, new Date(2025, 0, 2, 3, 4));
        expect(r.exported).toBe(2);
        expect(r.fileName).toBe('Heredara-journal-2025-01-02.zip');
        expect([...zipFiles.keys()].sort()).toEqual([
            'README.txt',
            'entries/2024-03-05-0907-a-good-day.md',
            'entries/2024-04-01-0800-later.md',
            'journal.json',
        ]);
        expect(text('README.txt')).toContain('January 2, 2025');
        expect(text('README.txt')).toContain('2 entries exported');
    });

    it('journal.json has content fields and no blobs or internal state', async () => {
        getEntryAudio.mockResolvedValue(new Blob(['a'], { type: 'audio/webm' }));
        await buildJournalZip([
            entry({
                prompt: 'P',
                summary: 'S',
                isProcessing: true,
                processingStatus: 'failed',
                audioBlob: new Blob(['x']),
            }),
        ]);
        const json = JSON.parse(text('journal.json'));
        expect(Object.keys(json.entries[0]).sort()).toEqual([
            'createdAt',
            'date',
            'duration',
            'files',
            'id',
            'inputType',
            'insights',
            'mood',
            'prompt',
            'summary',
            'tags',
            'title',
            'transcription',
        ]);
        expect(json.entries[0].files).toEqual({
            markdown: 'entries/2024-03-05-0907-a-good-day.md',
            audio: 'audio/2024-03-05-0907-a-good-day.webm',
            photo: null,
            art: null,
        });
        expect(text('journal.json')).not.toMatch(/cipherText|"iv"/);
    });

    it('adds audio and images under the same base name', async () => {
        getEntryAudio.mockResolvedValue(new Blob(['a'], { type: 'audio/mp4' }));
        getEntryImage.mockResolvedValue(new Blob(['i'], { type: 'image/png' }));
        await buildJournalZip([entry({ hasSnapshot: true, hasGeneratedImage: true })]);
        expect(zipFiles.has('audio/2024-03-05-0907-a-good-day.mp4')).toBe(true);
        expect(zipFiles.has('images/2024-03-05-0907-a-good-day-photo.png')).toBe(true);
        expect(zipFiles.has('images/2024-03-05-0907-a-good-day-art.png')).toBe(true);
    });

    it('lists a failed audio fetch in the README and keeps going', async () => {
        getEntryAudio.mockRejectedValueOnce(new Error('Media download failed (HTTP 500)'));
        const second = entry({ id: 'e2', title: 'Second', createdAt: entry().createdAt + 3600000 });
        const r = await buildJournalZip([entry(), second]);
        expect(r.failures).toBe(1);
        expect(r.exported).toBe(2);
        const readme = text('README.txt');
        expect(readme).toContain('could not be included (1)');
        expect(readme).toContain('(audio): Media download failed (HTTP 500)');
        expect([...zipFiles.keys()].filter((k) => k.startsWith('entries/'))).toHaveLength(2);
    });

    it('skips unreadable entries and lists them in the README', async () => {
        const old = entry({
            id: 'old',
            title: 'Secret',
            transcription: 'SECRET',
            unreadable: true,
        });
        const r = await buildJournalZip([entry(), old]);
        expect(r.skipped).toBe(1);
        expect(r.exported).toBe(1);
        expect(getEntryAudio).toHaveBeenCalledTimes(1);
        expect(text('README.txt')).toContain('Skipped (1)');
        expect(text('README.txt')).toContain('id old');
        expect(text('journal.json')).not.toContain('SECRET');
        expect([...zipFiles.keys()].some((k) => k.includes('secret'))).toBe(false);
    });

    it('reports progress per entry', async () => {
        const seen: string[] = [];
        await buildJournalZip([entry(), entry({ id: 'e2' })], (p) =>
            seen.push(`${p.done}/${p.total}`)
        );
        expect(seen).toEqual(['0/2', '1/2', '2/2']);
    });
});

describe('exportJournal', () => {
    it('downloads through a Blob URL and revokes it a little later', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout'] });
        try {
            getAllEntries.mockResolvedValue([entry()]);
            await exportJournal();
            expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
            // Not at once: revoking right after the click can cancel a large download.
            expect(URL.revokeObjectURL).not.toHaveBeenCalled();
            vi.advanceTimersByTime(60_000);
            expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');
        } finally {
            vi.useRealTimers();
        }
    });

    it('rejects when the entries cannot be loaded', async () => {
        getAllEntries.mockRejectedValue(new Error('offline'));
        await expect(exportJournal()).rejects.toThrow('offline');
        expect(URL.createObjectURL).not.toHaveBeenCalled();
    });
});

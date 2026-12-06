import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { JournalEntry, LegacyConfig } from '../../types';

const zipFiles = vi.hoisted(() => new Map<string, unknown>());

vi.mock('jszip', () => ({
    default: class {
        folder() {
            return { file: vi.fn() };
        }
        file(name: string, content: unknown) {
            zipFiles.set(name, content);
        }
        async generateAsync() {
            return new Blob(['zip']);
        }
    },
}));

vi.mock('../../services/dbService', () => ({
    getEntryAudio: vi.fn().mockResolvedValue(undefined),
    getEntryImageForExport: vi.fn().mockResolvedValue(undefined),
}));

import { generateLegacyArchive } from '../../services/exportService';

describe('generateLegacyArchive', () => {
    beforeEach(() => {
        zipFiles.clear();
        URL.createObjectURL = vi.fn(() => 'blob:test');
        URL.revokeObjectURL = vi.fn();
    });

    it('exports the original transcript, even for an entry with a stored refined version', async () => {
        const entry = {
            id: 'entry-12345678',
            createdAt: 1700000000000,
            transcription: 'The original words of the day.',
            refinedTranscription: 'A polished version nobody should read.',
            title: 'A day',
            mood: 'calm',
            tags: [],
            insights: [],
            isProcessing: false,
            inputType: 'text',
        } as JournalEntry;
        // An old stored choice of the refined version must be ignored too.
        const config = {
            recipients: [{ id: 'r1', name: 'Ana', email: 'a@example.com', relationship: 'Friend' }],
            dedicationMessage: 'For you',
            transcriptPreference: 'refined',
        } as unknown as LegacyConfig;

        await generateLegacyArchive([entry], config, 'Author');

        const html = String(zipFiles.get('index.html'));
        expect(html).toContain('The original words of the day.');
        expect(html).not.toContain('A polished version nobody should read.');
    });

    it('escapes user text in entries so it cannot run as HTML', async () => {
        const entry = {
            id: 'entry-escape',
            createdAt: 1700000000000,
            transcription: 'Line one <script>alert(1)</script>\nA & B <b>x</b>',
            title: '<script>alert(1)</script>',
            summary: 'A & B <b>x</b>',
            mood: 'calm',
            tags: ['<script>alert(1)</script>'],
            insights: [
                {
                    type: 'advice',
                    title: '<script>alert(1)</script>',
                    content: 'A & B <b>x</b>',
                },
            ],
            isProcessing: false,
            inputType: 'text',
        } as unknown as JournalEntry;
        const config = {
            recipients: [{ id: 'r1', name: 'Ana', email: 'a@example.com', relationship: 'Friend' }],
            dedicationMessage: 'For you',
            transcriptPreference: 'original',
        } as unknown as LegacyConfig;

        await generateLegacyArchive([entry], config, 'Author');

        const html = String(zipFiles.get('index.html'));
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).toContain('A &amp; B &lt;b&gt;x&lt;/b&gt;');
        expect(html).not.toContain('<script>alert(1)</script>');
        expect(html).not.toContain('<b>x</b>');
        // The transcript's newline still becomes a line break after escaping.
        expect(html).toContain('Line one &lt;script&gt;alert(1)&lt;/script&gt;<br>A &amp; B');
    });

    it('escapes the author name and dedication message', async () => {
        const config = {
            recipients: [{ id: 'r1', name: 'Ana', email: 'a@example.com', relationship: 'Friend' }],
            dedicationMessage: 'Love <3 & "miss" you',
            transcriptPreference: 'original',
        } as unknown as LegacyConfig;

        await generateLegacyArchive([], config, 'Mom <admin>');

        const html = String(zipFiles.get('index.html'));
        expect(html).toContain('<title>Journal of Mom &lt;admin&gt;</title>');
        expect(html).toContain('The Journal of Mom &lt;admin&gt;');
        expect(html).toContain('Love &lt;3 &amp; &quot;miss&quot; you');
        expect(html).not.toContain('Mom <admin>');
        expect(html).not.toContain('Love <3');
    });

    it('leaves normal text unchanged', async () => {
        const entry = {
            id: 'entry-plain',
            createdAt: 1700000000000,
            transcription: 'Plain words, nothing special.\nSecond line.',
            title: 'A quiet day',
            summary: 'Simple summary',
            mood: 'calm',
            tags: ['family'],
            insights: [],
            isProcessing: false,
            inputType: 'text',
        } as unknown as JournalEntry;
        const config = {
            recipients: [{ id: 'r1', name: 'Ana', email: 'a@example.com', relationship: 'Friend' }],
            dedicationMessage: 'With love',
            transcriptPreference: 'original',
        } as unknown as LegacyConfig;

        await generateLegacyArchive([entry], config, 'Author');

        const html = String(zipFiles.get('index.html'));
        expect(html).toContain('<title>Journal of Author</title>');
        expect(html).toContain('<h2 class="entry-title">A quiet day</h2>');
        expect(html).toContain('<strong>Summary:</strong> Simple summary</div>');
        expect(html).toContain('<span class="tag">#family</span>');
        expect(html).toContain('"With love"');
        expect(html).toContain('<p>Plain words, nothing special.<br>Second line.</p>');
    });
});

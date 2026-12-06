import JSZip from 'jszip';
import type { JournalEntry } from '../types';
import { getAllEntries, getEntryAudio, getEntryImage } from './dbService';
import { downloadBlob, escapeHtml } from './exportService';

/** How many entries have their audio and images fetched at the same time. */
const FETCH_CONCURRENCY = 3;

const pad = (n: number): string => String(n).padStart(2, '0');

/** Local time, `YYYY-MM-DD-HHmm`. */
export const formatFileStamp = (ms: number): string => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
};

/** A lower-case ASCII slug from a title; never empty. */
export const slugify = (title: string | undefined | null): string => {
    const slug = String(title ?? '')
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/g, '');
    return slug || 'entry';
};

/** Base file names (no folder, no extension), unique across the export. */
export const buildBaseNames = (entries: JournalEntry[]): Map<string, string> => {
    const used = new Set<string>();
    const names = new Map<string, string>();
    for (const entry of entries) {
        const root = `${formatFileStamp(entry.createdAt)}-${slugify(entry.title)}`;
        let name = root;
        for (let n = 2; used.has(name.toLowerCase()); n++) name = `${root}-${n}`;
        used.add(name.toLowerCase());
        names.set(entry.id, name);
    }
    return names;
};

/**
 * Escapes text for Markdown. HTML characters go through the same escaping as the
 * Legacy archive (quotes are left alone, they are harmless here), then the characters
 * Markdown would act on.
 */
export const escapeMarkdown = (text: string | null | undefined): string =>
    escapeHtml(text)
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/[\\`*_[\]]/g, '\\$&')
        .replace(/^(\s*)([#+-]|\d+[.)])(?=\s)/gm, '$1\\$2');

const singleLine = (text: string | null | undefined): string =>
    escapeMarkdown(text).replace(/\s+/g, ' ').trim();

const formatLongDate = (ms: number): string =>
    new Date(ms).toLocaleString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });

export interface EntryMediaFiles {
    audio?: string;
    photo?: string;
    art?: string;
}

/** The Markdown file for one entry. */
export const entryToMarkdown = (entry: JournalEntry, files: EntryMediaFiles = {}): string => {
    const lines: string[] = [];
    lines.push(`# ${singleLine(entry.title) || 'Untitled'}`, '');
    lines.push(`- Date: ${formatLongDate(entry.createdAt)}`);
    if (entry.mood) lines.push(`- Mood: ${singleLine(entry.mood)}`);
    if (entry.tags?.length) lines.push(`- Tags: ${entry.tags.map(singleLine).join(', ')}`);
    if (entry.prompt) lines.push(`- Prompt: ${singleLine(entry.prompt)}`);
    if (files.audio) lines.push(`- Audio: [${files.audio}](../${files.audio})`);
    if (files.photo) lines.push(`- Photo: [${files.photo}](../${files.photo})`);
    if (files.art) lines.push(`- Art: [${files.art}](../${files.art})`);
    lines.push('');
    if (entry.summary) lines.push('## Summary', '', escapeMarkdown(entry.summary), '');
    lines.push('## Transcription', '', escapeMarkdown(entry.transcription), '');
    if (entry.insights?.length) {
        lines.push('## Insights', '');
        for (const i of entry.insights) {
            lines.push(`### ${singleLine(i.title)} (${singleLine(i.type)})`, '');
            lines.push(escapeMarkdown(i.content), '');
        }
    }
    return lines.join('\n');
};

/** The entry as written to journal.json: content fields only, no blobs or internal state. */
export const entryToJson = (
    entry: JournalEntry,
    files: EntryMediaFiles & { markdown?: string } = {}
) => ({
    id: entry.id,
    createdAt: entry.createdAt,
    date: new Date(entry.createdAt).toISOString(),
    title: entry.title,
    mood: entry.mood,
    tags: entry.tags ?? [],
    prompt: entry.prompt ?? null,
    inputType: entry.inputType ?? null,
    duration: entry.duration ?? null,
    transcription: entry.transcription,
    summary: entry.summary ?? null,
    insights: entry.insights ?? [],
    files: {
        markdown: files.markdown ?? null,
        audio: files.audio ?? null,
        photo: files.photo ?? null,
        art: files.art ?? null,
    },
});

const audioExtension = (type: string): string => {
    if (type.includes('mp4') || type.includes('m4a') || type.includes('aac')) return 'mp4';
    if (type.includes('ogg')) return 'ogg';
    if (type.includes('mpeg') || type.includes('mp3')) return 'mp3';
    if (type.includes('wav')) return 'wav';
    return 'webm';
};

const imageExtension = (type: string): string =>
    type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';

export interface JournalExportResult {
    blob: Blob;
    fileName: string;
    exported: number;
    skipped: number;
    failures: number;
}

export interface ExportProgress {
    done: number;
    total: number;
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : 'unknown error');

const buildReadme = (
    now: Date,
    exported: number,
    skipped: JournalEntry[],
    failures: string[]
): string => {
    const lines = [
        'Your Heredara journal',
        `Exported on ${now.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' })}`,
        '',
        `${exported} ${exported === 1 ? 'entry' : 'entries'} exported.`,
        '',
        'What is inside:',
        '- entries/   one Markdown file per entry (title, date, mood, tags, prompt,',
        '              transcription, summary and insights), named by local date and time',
        '- audio/     the recording of each spoken entry, with the same name as its entry',
        '- images/    photos (-photo) and generated art (-art), with the same name as the entry',
        '- journal.json   every entry with all of its text fields, for other tools',
        '',
        'This file was made on your device from your own account. Nothing was sent anywhere else.',
    ];
    if (skipped.length > 0) {
        lines.push(
            '',
            `Skipped (${skipped.length}): saved by an older version of the app with passcode`,
            'encryption, which this version cannot open. They are untouched in your account.'
        );
        for (const e of skipped) lines.push(`- ${formatFileStamp(e.createdAt)} (id ${e.id})`);
    }
    if (failures.length > 0) {
        lines.push('', `Files that could not be included (${failures.length}):`);
        for (const f of failures) lines.push(`- ${f}`);
    }
    return lines.join('\n') + '\n';
};

/** Runs `worker` over `items`, a few at a time. */
const runPool = async <T>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<void>
): Promise<void> => {
    let next = 0;
    const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const item = items[next++];
            await worker(item);
        }
    });
    await Promise.all(lanes);
};

/**
 * Builds the export ZIP for the given entries. A media file that cannot be fetched is
 * listed in README.txt and the export carries on; old-encrypted entries are skipped
 * and listed. `onProgress` is called after each entry.
 */
export const buildJournalZip = async (
    allEntries: JournalEntry[],
    onProgress?: (progress: ExportProgress) => void,
    now: Date = new Date()
): Promise<JournalExportResult> => {
    const skipped = allEntries.filter((e) => e.unreadable);
    const entries = allEntries
        .filter((e) => !e.unreadable)
        .sort((a, b) => a.createdAt - b.createdAt);
    const names = buildBaseNames(entries);
    const files = new Map<string, EntryMediaFiles>();
    const failures: string[] = [];

    const zip = new JSZip();
    let done = 0;
    onProgress?.({ done, total: entries.length });

    await runPool(entries, FETCH_CONCURRENCY, async (entry) => {
        const base = names.get(entry.id) as string;
        const media: EntryMediaFiles = {};
        const label = (what: string) => `${base} (${what})`;

        if (entry.inputType !== 'text') {
            try {
                const blob = await getEntryAudio(entry.id);
                if (blob) {
                    media.audio = `audio/${base}.${audioExtension(blob.type)}`;
                    zip.file(media.audio, blob);
                }
            } catch (e) {
                failures.push(`${label('audio')}: ${errorText(e)}`);
            }
        }
        for (const [kind, type, suffix] of [
            ['photo', 'snapshot', 'photo'],
            ['art', 'art', 'art'],
        ] as const) {
            const flag = type === 'snapshot' ? entry.hasSnapshot : entry.hasGeneratedImage;
            if (!flag) continue;
            try {
                const blob = await getEntryImage(entry.id, type);
                if (blob) {
                    const path = `images/${base}-${suffix}.${imageExtension(blob.type)}`;
                    media[kind] = path;
                    zip.file(path, blob);
                }
            } catch (e) {
                failures.push(`${label(kind)}: ${errorText(e)}`);
            }
        }

        files.set(entry.id, media);
        done++;
        onProgress?.({ done, total: entries.length });
    });

    failures.sort();
    for (const entry of entries) {
        const media = files.get(entry.id) ?? {};
        zip.file(`entries/${names.get(entry.id)}.md`, entryToMarkdown(entry, media));
    }
    const json = entries.map((entry) =>
        entryToJson(entry, {
            ...files.get(entry.id),
            markdown: `entries/${names.get(entry.id)}.md`,
        })
    );
    zip.file(
        'journal.json',
        JSON.stringify({ exportedAt: now.toISOString(), entries: json }, null, 2)
    );
    zip.file('README.txt', buildReadme(now, entries.length, skipped, failures));

    const blob = await zip.generateAsync({ type: 'blob' });
    return {
        blob,
        fileName: `Heredara-journal-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.zip`,
        exported: entries.length,
        skipped: skipped.length,
        failures: failures.length,
    };
};

/** Loads the journal, builds the ZIP and downloads it. Throws if the export as a whole fails. */
export const exportJournal = async (
    onProgress?: (progress: ExportProgress) => void
): Promise<JournalExportResult> => {
    const entries = await getAllEntries();
    const result = await buildJournalZip(entries, onProgress);
    downloadBlob(result.blob, result.fileName);
    return result;
};

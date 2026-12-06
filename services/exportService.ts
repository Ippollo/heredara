import JSZip from 'jszip';
import { JournalEntry, LegacyConfig } from '../types';
import { getEntryAudio, getEntryImageForExport } from './dbService';

// Helper to format recipient names: "A, B and C"
const formatRecipientNames = (names: string[]): string => {
    if (names.length === 0) return 'You';
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} and ${names[1]}`;
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

// Helper to generate a readable filename for audio/images
// Uses entry ID + date for safe filenames (no special chars)
const getReadableFilename = (entry: JournalEntry): string => {
    const date = new Date(entry.createdAt);
    const dateStr = date.toISOString().split('T')[0]; // YYYY-MM-DD
    // Use short ID suffix to ensure uniqueness while keeping readability
    const shortId = entry.id.slice(0, 8);
    return `${dateStr}_${shortId}`;
};

// Wrapper to try fetching image (via getEntryImageForExport)
// Returns undefined if image doesn't exist or any error occurs
const tryFetchImage = async (
    entryId: string,
    type: 'snapshot' | 'art'
): Promise<Blob | undefined> => {
    try {
        return await getEntryImageForExport(entryId, type);
    } catch {
        return undefined;
    }
};

interface EntryFileInfo {
    audioFileName?: string;
    snapshotFileName?: string;
    artFileName?: string;
}

// Escapes text before it is placed in HTML (element content or quoted attributes).
// Replaces & first so the other entities are not escaped twice.
export const escapeHtml = (text: string | null | undefined): string => {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
};

const generateHtmlContent = (
    entries: JournalEntry[],
    config: LegacyConfig,
    authorName: string,
    hasDedicationAudio: boolean,
    entryFiles: Map<string, EntryFileInfo>
): string => {
    const sortedEntries = [...entries].sort((a, b) => a.createdAt - b.createdAt);

    const recipientNames = config.recipients.map((r) => r.name);
    const titleText =
        recipientNames.length > 0 ? `For ${formatRecipientNames(recipientNames)}` : 'For You';

    const entriesHtml = sortedEntries
        .map((entry) => {
            const dateStr = new Date(entry.createdAt).toLocaleDateString('en-US', {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
            });

            const files = entryFiles.get(entry.id) || {};

            const insightsHtml =
                entry.insights && entry.insights.length > 0
                    ? `<div class="insights-container">
                 ${entry.insights
                     .map(
                         (i) => `
                    <div class="insight-card insight-${escapeHtml(i.type)}">
                        <div class="insight-header">${escapeHtml(i.type)}</div>
                        <div class="insight-title">${escapeHtml(i.title)}</div>
                        <div class="insight-text">${escapeHtml(i.content)}</div>
                    </div>
                 `
                     )
                     .join('')}
               </div>`
                    : '';

            // Use summary as-is (no 'You' replacement)
            const summary = entry.summary || '';

            // The archive always uses the original transcript
            const transcriptText = entry.transcription;

            // Image HTML
            const imageHtml =
                files.snapshotFileName || files.artFileName
                    ? `<div class="entry-images">
                 ${files.snapshotFileName ? `<img src="images/${escapeHtml(files.snapshotFileName)}" alt="Photo" class="entry-image" />` : ''}
                 ${files.artFileName ? `<img src="images/${escapeHtml(files.artFileName)}" alt="MemoryScape" class="entry-image entry-art" />` : ''}
               </div>`
                    : '';

            // Audio HTML
            const audioHtml = files.audioFileName
                ? `<div class="entry-audio"><audio controls src="audio/${escapeHtml(files.audioFileName)}"></audio></div>`
                : '';

            return `
          <article class="entry">
            <header class="entry-header">
              <span class="entry-date">${dateStr}</span>
              <h2 class="entry-title">${escapeHtml(entry.title)}</h2>
              <div class="entry-meta">
                <span class="mood-tag">${escapeHtml(entry.mood)}</span>
                ${entry.tags.map((t) => `<span class="tag">#${escapeHtml(t)}</span>`).join('')}
              </div>
            </header>
            
            ${summary ? `<div class="entry-summary"><strong>Summary:</strong> ${escapeHtml(summary)}</div>` : ''}
            
            ${imageHtml}
            ${audioHtml}
            
            ${insightsHtml}

            <details class="transcript-toggle">
              <summary>View Full Transcript</summary>
              <div class="entry-content">
                <p>${escapeHtml(transcriptText).replace(/\n/g, '<br>')}</p>
              </div>
            </details>
          </article>
        `;
        })
        .join('');

    const dedicationAudioHtml = hasDedicationAudio
        ? `<div class="audio-dedication">
             <p class="audio-label">Voice Note from ${escapeHtml(authorName)}:</p>
             <audio controls src="dedication.webm"></audio>
           </div>`
        : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Journal of ${escapeHtml(authorName)}</title>
    <style>
        body { font-family: 'Georgia', serif; line-height: 1.6; color: #333; background: #f9f5f1; margin: 0; padding: 0; }
        .container { max-width: 800px; margin: 0 auto; padding: 40px 20px; }
        .cover { text-align: center; padding: 80px 20px; border-bottom: 1px solid #e0d6cc; margin-bottom: 60px; background: white; border-radius: 8px; box-shadow: 0 4px 20px rgba(0,0,0,0.05); }
        .cover h1 { font-size: 3em; color: #5d453b; margin-bottom: 10px; letter-spacing: -0.02em; }
        .cover h3 { font-size: 1.3em; font-weight: normal; color: #8a6a5c; margin-top: 0; margin-bottom: 30px; }
        .dedication { font-style: italic; color: #725548; max-width: 600px; margin: 30px auto; font-size: 1.15em; line-height: 1.6; }
        
        .audio-dedication { background: #fdf8f6; padding: 20px; border-radius: 50px; display: inline-block; margin-top: 20px; border: 1px solid #eaddd7; }
        .audio-label { font-family: sans-serif; font-size: 0.8em; text-transform: uppercase; letter-spacing: 1px; color: #a18072; margin: 0 0 10px 0; font-weight: bold; }
        .audio-dedication audio { height: 32px; }

        .entry { background: white; padding: 40px; margin-bottom: 40px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.05); }
        .entry-header { margin-bottom: 20px; border-bottom: 1px solid #f0f0f0; padding-bottom: 20px; }
        .entry-date { text-transform: uppercase; letter-spacing: 1px; font-size: 0.85em; color: #999; display: block; margin-bottom: 5px; }
        .entry-title { margin: 0 0 10px 0; color: #4a372f; font-size: 1.8em; }
        .entry-meta { font-family: sans-serif; font-size: 0.8em; margin-top: 10px;}
        .mood-tag { background: #eaddd7; padding: 3px 8px; border-radius: 4px; margin-right: 10px; color: #5d453b; font-weight: bold; }
        .tag { color: #8a6a5c; margin-right: 5px; }
        .entry-summary { background: #fdf8f6; padding: 15px; border-left: 3px solid #d2bab0; margin-bottom: 25px; font-style: italic; color: #5d453b; font-size: 0.95em; }
        
        .entry-images { margin-bottom: 25px; }
        .entry-image { max-width: 100%; border-radius: 8px; margin-bottom: 15px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        .entry-art { border: 1px solid #eaddd7; }
        
        .insights-container { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 15px; margin-bottom: 30px; font-family: sans-serif; }
        .insight-card { padding: 15px; border-radius: 6px; border: 1px solid #eee; background: #fafafa; }
        .insight-header { font-size: 0.7em; text-transform: uppercase; font-weight: bold; color: #888; margin-bottom: 5px; }
        .insight-title { font-weight: bold; color: #444; font-size: 0.95em; margin-bottom: 5px; }
        .insight-text { font-size: 0.9em; color: #666; line-height: 1.4; }
        .insight-philosophy { background-color: #fffbeb; border-color: #fcd34d; }
        .insight-memory { background-color: #eff6ff; border-color: #93c5fd; }
        .insight-advice { background-color: #f1f5f9; border-color: #cbd5e1; }

        .entry-content { font-size: 1.1em; padding: 15px 0; }
        .entry-audio { margin: 20px 0; }
        .entry-audio audio { width: 100%; outline: none; }
        
        .transcript-toggle { margin-top: 20px; border: 1px solid #e0d6cc; border-radius: 6px; }
        .transcript-toggle summary { cursor: pointer; padding: 12px 15px; background: #fdf8f6; font-family: sans-serif; font-size: 0.9em; font-weight: bold; color: #5d453b; border-radius: 6px; }
        .transcript-toggle summary:hover { background: #f5ebe5; }
        .transcript-toggle[open] summary { border-radius: 6px 6px 0 0; border-bottom: 1px solid #e0d6cc; }
        .transcript-toggle .entry-content { padding: 20px; margin: 0; }
        
        footer { text-align: center; margin-top: 80px; color: #aaa; font-size: 0.9em; font-family: sans-serif; }
    </style>
</head>
<body>
    <div class="container">
        <section class="cover">
            <h1>The Journal of ${escapeHtml(authorName)}</h1>
            <h3>${escapeHtml(titleText)}</h3>
            <div class="dedication">
                "${escapeHtml(config.dedicationMessage)}"
            </div>
            ${dedicationAudioHtml}
        </section>
        
        <main>
            ${entriesHtml}
        </main>

        <footer>
            Generated by Heredara
        </footer>
    </div>
</body>
</html>`;
};

/** How long the Blob URL stays alive after the click; some browsers read it asynchronously. */
const DOWNLOAD_URL_LIFETIME_MS = 60_000;

/**
 * Saves a blob as a file download through a temporary Blob URL. The URL is revoked a
 * little later, not right after the click: revoking at once can cancel a large download
 * in some browsers (Firefox).
 */
export const downloadBlob = (blob: Blob, fileName: string): void => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
};

export const generateLegacyArchive = async (
    entries: JournalEntry[],
    config: LegacyConfig,
    authorName: string,
    dedicationAudioBlob?: Blob,
    onProgress?: (progress: number) => void
): Promise<void> => {
    const zip = new JSZip();
    const audioFolder = zip.folder('audio');
    const imagesFolder = zip.folder('images');

    // Track file names for each entry
    const entryFiles = new Map<string, EntryFileInfo>();

    const totalItems = entries.length * 3 + 2; // audio + snapshot + art per entry, plus HTML + dedication
    let completedItems = 0;

    const reportProgress = () => {
        completedItems++;
        if (onProgress) {
            onProgress(Math.round((completedItems / totalItems) * 100));
        }
    };

    // Add audio and image files
    for (const entry of entries) {
        const readableName = getReadableFilename(entry);
        const fileInfo: EntryFileInfo = {};

        // Audio
        if (audioFolder) {
            try {
                const blob = await getEntryAudio(entry.id);
                if (blob) {
                    const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
                    const fileName = `${readableName}.${extension}`;
                    audioFolder.file(fileName, blob);
                    fileInfo.audioFileName = fileName;
                }
            } catch (e) {
                console.error('Failed to export audio for entry', entry.id, e);
            }
        }
        reportProgress();

        // Snapshot image - try to fetch directly (don't rely on hasSnapshot flag)
        if (imagesFolder) {
            try {
                const blob = await tryFetchImage(entry.id, 'snapshot');
                if (blob) {
                    const ext = blob.type.includes('png') ? 'png' : 'jpg';
                    const fileName = `${readableName}_photo.${ext}`;
                    imagesFolder.file(fileName, blob);
                    fileInfo.snapshotFileName = fileName;
                }
            } catch (e) {
                console.error('Failed to export snapshot for entry', entry.id, e);
            }
        }
        reportProgress();

        // Generated art image - try to fetch directly (don't rely on hasGeneratedImage flag)
        if (imagesFolder) {
            try {
                const blob = await tryFetchImage(entry.id, 'art');
                if (blob) {
                    const ext = blob.type.includes('png') ? 'png' : 'jpg';
                    const fileName = `${readableName}_memoryscape.${ext}`;
                    imagesFolder.file(fileName, blob);
                    fileInfo.artFileName = fileName;
                }
            } catch (e) {
                console.error('Failed to export generated art for entry', entry.id, e);
            }
        }
        reportProgress();

        entryFiles.set(entry.id, fileInfo);
    }

    // Add HTML entry point
    const htmlContent = generateHtmlContent(
        entries,
        config,
        authorName,
        !!dedicationAudioBlob,
        entryFiles
    );
    zip.file('index.html', htmlContent);
    reportProgress();

    // Add Dedication Audio if present
    if (dedicationAudioBlob) {
        zip.file('dedication.webm', dedicationAudioBlob);
    }
    reportProgress();

    // Generate the zip blob
    const content = await zip.generateAsync({ type: 'blob' });

    // Trigger download
    const recipientLabel =
        config.recipients.length === 1
            ? config.recipients[0].name.replace(/\s+/g, '_')
            : 'Recipients';
    downloadBlob(content, `Journal_for_${recipientLabel}.zip`);
};

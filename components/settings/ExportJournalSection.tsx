import React, { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import type { ExportProgress } from '../../services/journalExportService';

/**
 * Settings, Data: download everything written as a ZIP (Markdown per entry, journal.json,
 * audio and images). It is built on this device from the user's own account.
 */
const ExportJournalSection: React.FC = () => {
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState<ExportProgress | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const run = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        setNotice(null);
        setProgress(null);
        try {
            // Loaded on demand: the export code (and ZIP library) is only needed here.
            const { exportJournal } = await import('../../services/journalExportService');
            const result = await exportJournal(setProgress);
            const extras = [
                result.skipped > 0 ? `${result.skipped} unreadable skipped` : '',
                result.failures > 0 ? `${result.failures} files missing` : '',
            ].filter(Boolean);
            setNotice(
                `Exported ${result.exported} ${result.exported === 1 ? 'entry' : 'entries'}.` +
                    (extras.length > 0 ? ` ${extras.join(', ')}; see README.txt in the ZIP.` : '')
            );
        } catch {
            setError('Could not export your journal. Check your connection and try again.');
        } finally {
            setBusy(false);
            setProgress(null);
        }
    };

    return (
        <div className="border border-gray-100 rounded-2xl p-6 bg-white">
            <h4 className="font-bold text-xl text-brand-900 mb-1">Export my journal</h4>
            <p className="text-sm leading-relaxed text-gray-600 mb-4">
                Download everything you have written as a ZIP: one Markdown file per entry, a
                journal.json with all fields, and your audio and images. It is built on this device
                from your own account.
            </p>
            {error && (
                <p
                    className="text-xs text-red-700 font-bold bg-red-50 p-2 rounded mb-3"
                    role="alert"
                >
                    {error}
                </p>
            )}
            {notice && (
                <p className="text-xs text-green-700 font-bold mb-3" role="status">
                    {notice}
                </p>
            )}
            <button
                type="button"
                onClick={run}
                disabled={busy}
                className="px-6 py-3 bg-brand-600 text-white rounded-xl font-bold text-sm hover:bg-brand-700 shadow-md transition-all active:scale-95 flex items-center gap-2 disabled:opacity-70"
            >
                {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                    <Download className="w-4 h-4" />
                )}
                {busy
                    ? progress && progress.total > 0
                        ? `Exporting ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
                        : 'Exporting…'
                    : 'Export my journal'}
            </button>
        </div>
    );
};

export default ExportJournalSection;

import React, { useEffect, useMemo, useState } from 'react';
import { JournalEntry } from '../types';
import {
    Activity,
    Brain,
    MessageSquareText,
    FileText,
    Link2,
    Award,
    TrendingUp,
    RefreshCw,
} from 'lucide-react';
import { ThinkingSparkle } from './ProcessingAnimations';

import { useJournal } from '../contexts/JournalContext';
import { useAiAccess } from '../hooks/useAiAccess';
import { useSlowNotice } from '../hooks/useSlowNotice';
import { isAnalyzedEntry } from '../services/utils';

interface InsightsViewProps {
    onBack: () => void;
    onRefreshInsights?: (entries: JournalEntry[]) => Promise<void>;
}

// --- HELPERS ---

/** Analyzed entries the server needs before it builds the profile Insights shows. */
export const MIN_INSIGHT_ENTRIES = 3;

/** What Insights says while it has nothing to show. aiAllowed is null while unknown. */
export const insightsEmptyMessage = (analyzedCount: number, aiAllowed: boolean | null): string => {
    if (aiAllowed === false) {
        return 'Insights turn on when you’re invited to the AI features. Keep recording: your entries will be included.';
    }
    if (analyzedCount === 0) return 'Capture more memories to unlock insights.';
    const remaining = MIN_INSIGHT_ENTRIES - analyzedCount;
    if (remaining > 0) {
        return `Record ${remaining} more ${remaining === 1 ? 'entry' : 'entries'} to unlock insights.`;
    }
    return 'Your insights are being prepared. Check back in a few minutes.';
};

/** Seconds under a minute, so a short recording doesn't read as "0 minutes". */
export const formatSpoken = (totalSeconds: number): { value: number; unit: string } => {
    if (totalSeconds > 0 && totalSeconds < 60) {
        const s = Math.round(totalSeconds);
        return { value: s, unit: s === 1 ? 'second' : 'seconds' };
    }
    const m = Math.round(totalSeconds / 60);
    return { value: m, unit: m === 1 ? 'minute' : 'minutes' };
};
const getRelativeTime = (timestamp: number) => {
    if (!timestamp) return '';
    const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
    const daysDifference = Math.round((timestamp - Date.now()) / (1000 * 60 * 60 * 24));

    if (daysDifference === 0) return 'Updated today';
    return `Updated ${rtf.format(daysDifference, 'day').replace('in ', '')}`;
};

const InsightsView: React.FC<InsightsViewProps> = ({ onRefreshInsights }) => {
    const { entries: allEntries, lifeThemesCache: lifeThemes, reloadCoreProfile } = useJournal();

    // The server rebuilds the profile after entries finish; pick up the latest stored one
    // (a Firestore read, no AI call).
    useEffect(() => {
        reloadCoreProfile();
    }, [reloadCoreProfile]);
    // Failed and still-processing entries have no real analysis, so they stay out of stats.
    const entries = useMemo(() => allEntries.filter(isAnalyzedEntry), [allEntries]);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const isSlow = useSlowNotice(isRefreshing);
    const [expandedValueIndex, setExpandedValueIndex] = useState<number | null>(null);

    const stats = useMemo(() => {
        const totalWords = entries.reduce(
            (acc, curr) => acc + (curr.transcription?.split(' ').length || 0),
            0
        );
        const totalDuration = entries.reduce((acc, curr) => acc + (curr.duration || 0), 0);
        return { totalWords, totalDuration };
    }, [entries]);

    const hasData = entries.length > 0;
    // The profile only exists from MIN_INSIGHT_ENTRIES analyzed entries on, so a new journal
    // has entries but nothing to show yet: it gets the empty state, not a blank page.
    const hasThemes = Boolean(
        lifeThemes &&
        (lifeThemes.themes.length > 0 ||
            (lifeThemes.values?.length ?? 0) > 0 ||
            (lifeThemes.connections?.length ?? 0) > 0 ||
            lifeThemes.sentimentTrend)
    );
    const { allowed: aiAllowed } = useAiAccess();
    const emptyMessage = insightsEmptyMessage(entries.length, aiAllowed);
    const spoken = formatSpoken(stats.totalDuration);

    const statsStrip = (
        <div className="flex items-center justify-center gap-8 py-4 text-center">
            <div className="flex items-center gap-2 text-brand-600">
                <FileText className="w-4 h-4" />
                <span className="text-sm">
                    <strong className="text-brand-600">{stats.totalWords.toLocaleString()}</strong>{' '}
                    words captured
                </span>
            </div>
            <div className="w-px h-4 bg-brand-200"></div>
            <div className="flex items-center gap-2 text-brand-600">
                <Activity className="w-4 h-4" />
                <span className="text-sm">
                    <strong className="text-brand-600">{spoken.value}</strong> {spoken.unit} spoken
                </span>
            </div>
        </div>
    );

    // Count only valid (non-processing) entries for comparison
    const validEntryCount = entries.filter((e) => e.title !== 'Analyzing...').length;

    // Manual refresh handler
    const handleManualRefresh = () => {
        if (onRefreshInsights && !isRefreshing && validEntryCount >= MIN_INSIGHT_ENTRIES) {
            setIsRefreshing(true);
            onRefreshInsights(entries).finally(() => {
                setIsRefreshing(false);
            });
        }
    };

    return (
        <div className="flex flex-col h-full overflow-hidden">
            {/* Header */}
            <div className="shrink-0 flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                    <div className="p-2.5 bg-brand-600 rounded-xl shadow-md">
                        <Activity className="w-6 h-6 text-white" />
                    </div>
                    <div>
                        <h2 className="text-2xl font-serif font-bold text-brand-900">Insights</h2>
                        <p className="text-xs font-bold uppercase tracking-widest text-brand-600">
                            Patterns in your story
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-3">
                    {entries.length > 0 && (
                        <p className="text-xs font-bold uppercase tracking-widest text-brand-600">
                            {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
                        </p>
                    )}

                    {/* Manual Refresh Button & Last Updated */}
                    {onRefreshInsights && validEntryCount >= MIN_INSIGHT_ENTRIES && (
                        <div className="flex flex-col items-center gap-1">
                            <button
                                aria-label="Refresh analysis"
                                onClick={handleManualRefresh}
                                disabled={isRefreshing}
                                className="p-2 rounded-lg text-brand-500 hover:text-brand-700 hover:bg-brand-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                                title="Refresh analysis"
                            >
                                <RefreshCw
                                    className={`w-5 h-5 ${isRefreshing ? 'animate-spin' : ''}`}
                                />
                            </button>
                            {lifeThemes?.lastUpdated && (
                                <span className="text-[10px] text-brand-600 font-medium whitespace-nowrap">
                                    {getRelativeTime(lifeThemes.lastUpdated)}
                                </span>
                            )}
                        </div>
                    )}
                </div>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar pr-2">
                {isRefreshing ? (
                    <div className="flex flex-col items-center justify-center h-full min-h-[400px] text-center space-y-4">
                        <ThinkingSparkle className="mb-4" />
                        <span className="text-xs font-bold uppercase tracking-widest text-amber-700 animate-pulse">
                            Analyzing your story...
                        </span>
                        <p role="status" className="min-h-10 max-w-sm px-6 text-sm text-brand-600">
                            {isSlow
                                ? 'Still working. This one is taking a while. You can leave this page and come back.'
                                : ''}
                        </p>
                    </div>
                ) : !hasThemes ? (
                    <div className="h-full flex flex-col items-center justify-center text-center text-brand-300 px-6 pb-20">
                        <Brain className="w-16 h-16 mb-4 opacity-20" />
                        <p className="font-serif text-lg text-brand-600 max-w-sm">{emptyMessage}</p>
                        {hasData && <div className="mt-6">{statsStrip}</div>}
                    </div>
                ) : (
                    <div className="max-w-5xl mx-auto w-full space-y-6 md:space-y-8 pb-24">
                        {/* 1. VALUES GRAPH */}
                        {lifeThemes?.values && lifeThemes.values.length > 0 && (
                            <div className="bg-white rounded-3xl border border-brand-100 shadow-sm p-6 md:p-8">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-brand-100 text-brand-600 rounded-lg">
                                        <Award className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-lg font-serif font-bold text-brand-800">
                                            Your Core Values
                                        </h3>
                                        <p className="text-xs text-brand-600">
                                            What matters most to you
                                        </p>
                                    </div>
                                </div>
                                <div className="space-y-3">
                                    {lifeThemes.values.slice(0, 10).map((v, i) => {
                                        const isExpanded = expandedValueIndex === i;
                                        return (
                                            <div key={i} className="flex flex-col">
                                                <button
                                                    onClick={() =>
                                                        setExpandedValueIndex(isExpanded ? null : i)
                                                    }
                                                    className="flex items-center gap-3 w-full text-left group transition-all"
                                                >
                                                    <span className="w-32 text-sm font-medium text-brand-700 group-hover:text-brand-900 transition-colors">
                                                        {v.value}
                                                    </span>
                                                    <div className="flex-1 h-3 bg-brand-50 rounded-full overflow-hidden">
                                                        <div
                                                            className="h-full bg-linear-to-r from-brand-400 to-brand-600 rounded-full transition-all duration-500"
                                                            style={{ width: `${v.strength}%` }}
                                                        ></div>
                                                    </div>
                                                    <span className="text-xs font-bold text-brand-600 w-8 text-right">
                                                        {v.strength}%
                                                    </span>
                                                </button>
                                                {isExpanded && v.evidence && (
                                                    <div className="mt-3 mb-1 overflow-hidden transition-all duration-300">
                                                        <div className="bg-brand-50/70 p-3 rounded-xl border border-brand-100 ml-[134px]">
                                                            <p className="text-sm text-brand-700 leading-relaxed font-serif italic text-balance">
                                                                "{v.evidence}"
                                                            </p>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* 2. DEEP THEMES */}
                        {lifeThemes && lifeThemes.themes.length > 0 && (
                            <div className="bg-white rounded-3xl border border-brand-100 shadow-sm p-6 md:p-8">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-brand-100 text-brand-600 rounded-lg">
                                        <MessageSquareText className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-lg font-serif font-bold text-brand-800">
                                            Deep Themes
                                        </h3>
                                        <p className="text-xs text-brand-600">
                                            The threads running through your narrative
                                        </p>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {lifeThemes.themes.slice(0, 4).map((theme, i) => (
                                        <div
                                            key={i}
                                            className="p-4 bg-brand-50/50 rounded-2xl border border-brand-100"
                                        >
                                            <p className="font-bold text-brand-700 mb-1">
                                                {theme.topic}
                                            </p>
                                            <p className="text-sm text-brand-600 leading-relaxed">
                                                {theme.context}
                                            </p>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* 3. UNEXPECTED CONNECTIONS */}
                        {lifeThemes?.connections && lifeThemes.connections.length > 0 && (
                            <div className="bg-white rounded-3xl border border-brand-100 shadow-sm p-6 md:p-8">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-brand-100 text-brand-600 rounded-lg">
                                        <Link2 className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-lg font-serif font-bold text-brand-800">
                                            Unexpected Connections
                                        </h3>
                                        <p className="text-xs text-brand-600">
                                            Patterns you might not have noticed
                                        </p>
                                    </div>
                                </div>
                                <div className="space-y-4">
                                    {lifeThemes.connections.slice(0, 2).map((conn, i) => (
                                        <div
                                            key={i}
                                            className="p-4 bg-brand-50/50 rounded-2xl border border-brand-100"
                                        >
                                            <p className="text-sm text-brand-700 leading-relaxed font-medium mb-2">
                                                {conn.entryA} ↔ {conn.entryB}
                                            </p>
                                            <p className="text-sm text-brand-600 leading-relaxed">
                                                {conn.insight}
                                            </p>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* 4. HEARTPRINT */}
                        {lifeThemes?.sentimentTrend && (
                            <div className="bg-white rounded-3xl border border-brand-100 shadow-sm p-6 md:p-8">
                                <div className="flex items-center gap-2 mb-4">
                                    <div className="p-2 bg-brand-100 text-brand-600 rounded-lg">
                                        <TrendingUp className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-lg font-serif font-bold text-brand-800">
                                            Heartprint
                                        </h3>
                                        <p className="text-xs text-brand-600">
                                            Your emotional journey
                                        </p>
                                    </div>
                                </div>
                                <p className="text-sm text-brand-700 leading-relaxed">
                                    {lifeThemes.sentimentTrend}
                                </p>
                            </div>
                        )}

                        {/* FOOTER STATS */}
                        {statsStrip}
                    </div>
                )}
            </div>
        </div>
    );
};

export default InsightsView;

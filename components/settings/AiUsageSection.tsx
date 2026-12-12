import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAiAccess } from '../../hooks/useAiAccess';
import type { UsageSummary } from '../../services/geminiService';
import {
    USAGE_GROUP_LABELS,
    formatResetDate,
    formatResetTime,
    getUsageLimitMessage,
    type UsageGroup,
} from '../../services/usageLimitMessage';

/** The groups a person can trigger, in the order shown (profileRebuild is background only). */
const SHOWN_GROUPS: UsageGroup[] = [
    'transcribe',
    'analyze',
    'mentor',
    'search',
    'insight',
    'image',
    'portalChat',
];

const countText = (used: number, cap: number) => (cap === 0 ? 'Turned off' : `${used} / ${cap}`);

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Settings > Account: how much AI use is left today, and for images this month. */
const AiUsageSection: React.FC = () => {
    const [usage, setUsage] = useState<UsageSummary | null>(null);
    const [error, setError] = useState<string | null>(null);
    const { allowed, enforced } = useAiAccess();

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const { getUsage } = await import('../../services/geminiService');
                const result = await getUsage();
                if (!cancelled) setUsage(result);
            } catch (err) {
                console.warn('Could not load AI usage', err);
                if (!cancelled)
                    setError(getUsageLimitMessage(err) ?? "Couldn't load your AI usage right now.");
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    return (
        <div className="bg-white border text-brand-900 border-gray-100 rounded-2xl p-6 shadow-sm overflow-hidden">
            {enforced === true && allowed !== null && (
                <p className="text-sm text-gray-700 mb-4 flex justify-between gap-4 max-w-md">
                    <span>AI access</span>
                    <span className="font-semibold">{allowed ? 'Active' : 'Waitlist'}</span>
                </p>
            )}
            <h4 className="font-bold mb-2 text-lg">AI usage today</h4>
            {!usage && !error && (
                <p
                    role="status"
                    className="text-sm text-gray-600 flex items-center gap-2"
                    data-testid="ai-usage-loading"
                >
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    Loading...
                </p>
            )}
            {error && (
                <p role="alert" className="text-sm text-amber-700">
                    {error}
                </p>
            )}
            {usage && (
                <>
                    <ul className="text-sm text-gray-700 divide-y divide-gray-100 max-w-md">
                        {SHOWN_GROUPS.map((group) => {
                            const row = usage.groups[group];
                            if (!row) return null;
                            const month = usage.month.groups[group];
                            return (
                                <li key={group} className="py-2">
                                    <div className="flex justify-between gap-4">
                                        <span>{capitalize(USAGE_GROUP_LABELS[group])}</span>
                                        <span className="font-semibold tabular-nums">
                                            {countText(row.used, row.cap)}
                                        </span>
                                    </div>
                                    {month && (
                                        <div className="flex justify-between gap-4 text-xs text-gray-500 mt-1">
                                            <span>This month</span>
                                            <span className="tabular-nums">
                                                {countText(month.used, month.cap)}
                                            </span>
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                    <p className="text-xs text-gray-500 mt-3">
                        Resets {formatResetTime(usage.resetsAt)}
                        {usage.month.groups.image &&
                            `. The monthly image limit resets on ${formatResetDate(usage.month.resetsAt)}`}
                        .
                    </p>
                </>
            )}
        </div>
    );
};

export default AiUsageSection;

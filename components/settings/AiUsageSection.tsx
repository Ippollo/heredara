import React, { useEffect, useState } from 'react';
import { Hourglass, Loader2, Sparkles } from 'lucide-react';
import { useAiAccess } from '../../hooks/useAiAccess';
import type { UsageSummary } from '../../services/geminiService';
import {
    USAGE_GROUP_LABELS,
    formatResetDate,
    formatResetIn,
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

/**
 * The invite-only status, styled like the App lock card in Privacy & Data:
 * green when AI is on, burnt orange (the Legacy portal card's amber-to-orange) on the waitlist.
 */
const AiAccessCard: React.FC<{ allowed: boolean }> = ({ allowed }) => {
    const Icon = allowed ? Sparkles : Hourglass;
    return (
        <div
            className={`border rounded-2xl p-6 ${
                allowed
                    ? 'bg-green-50 border-green-100'
                    : 'bg-linear-to-br from-amber-50 to-orange-50 border-amber-200'
            }`}
        >
            <div className="flex items-start gap-5">
                <div
                    className={`p-4 rounded-full shadow-sm bg-white ${
                        allowed ? 'text-green-600' : 'text-orange-600'
                    }`}
                >
                    <Icon className="w-8 h-8" aria-hidden="true" />
                </div>
                <div className="flex-1">
                    <div className="flex items-center justify-between gap-3 mb-1">
                        <h4
                            className={`font-bold text-lg md:text-xl whitespace-nowrap ${
                                allowed ? 'text-green-900' : 'text-orange-900'
                            }`}
                        >
                            AI access
                        </h4>
                        <span
                            className={`shrink-0 px-3 py-1 rounded-full text-xs font-bold text-white ${
                                allowed ? 'bg-green-700' : 'bg-orange-700'
                            }`}
                        >
                            {allowed ? 'Active' : 'Waitlist'}
                        </span>
                    </div>
                    <p
                        className={`text-sm leading-relaxed ${
                            allowed ? 'text-green-700' : 'text-orange-800'
                        }`}
                    >
                        {allowed
                            ? 'Transcription, insights and the Mentor are on for your account.'
                            : 'You can record and keep entries now. Transcription, insights and the Mentor turn on when you’re invited.'}
                    </p>
                </div>
            </div>
        </div>
    );
};

/**
 * Settings > Account: how much AI use is left today, and for images this month.
 * Waitlisted users only get the access card, which already explains why.
 */
const AiUsageSection: React.FC = () => {
    const [usage, setUsage] = useState<UsageSummary | null>(null);
    const [error, setError] = useState<string | null>(null);
    const { allowed, enforced, loading } = useAiAccess();
    // Wait for the access answer, so the card never appears and then vanishes.
    // A failed check (allowed null) still shows it.
    const showUsage = !loading && allowed !== false;

    useEffect(() => {
        if (!showUsage) return;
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
    }, [showUsage]);

    return (
        <>
            {enforced === true && allowed !== null && <AiAccessCard allowed={allowed} />}
            {showUsage && (
                <div className="bg-white border text-brand-900 border-gray-100 rounded-2xl p-6 shadow-sm overflow-hidden">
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
                                Resets {formatResetIn(usage.resetsAt)}
                                {usage.month.groups.image &&
                                    `. The monthly image limit resets on ${formatResetDate(usage.month.resetsAt)}`}
                                .
                            </p>
                        </>
                    )}
                </div>
            )}
        </>
    );
};

export default AiUsageSection;

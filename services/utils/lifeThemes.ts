import type { CoreProfile, LifeThemes } from '../../types';

/** The Insights view's shape of a core profile (older profiles hold plain strings). */
export const profileToLifeThemes = (profile: CoreProfile): LifeThemes => ({
    themes: (profile.lifeThemes || []).map((t) =>
        typeof t === 'string' ? { topic: t, context: '' } : t
    ),
    connections: profile.connections || [],
    values:
        profile.values ||
        (profile.coreValues || []).map((v) =>
            typeof v === 'string' ? { value: v, strength: 50 } : v
        ),
    sentimentTrend: profile.sentimentTrend,
    lastUpdated: profile.lastAnalyzedAt,
    entryCount: profile.entryCount,
});

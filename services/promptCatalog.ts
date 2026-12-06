// services/promptCatalog.ts
// Built-in prompts and life pillars, and helpers that turn what the AI or the saved
// core profile returned into a prompt set the Record screen and the prompt picker show.

import type { BiographerResponse, LifePillar, Prompt } from '../types';

/** AI prompts need this many analysed entries; below it only the refresh is withheld. */
export const MIN_ENTRIES_FOR_AI_PROMPTS = 5;

export const STATIC_PROMPTS: Prompt[] = [
    {
        id: 'static-origins',
        text: 'What is your earliest childhood memory that still feels vivid today?',
        category: 'biography',
        pillarId: 'origins',
    },
    {
        id: 'static-identity',
        text: 'What core belief or value guides the decisions you make in life?',
        category: 'biography',
        pillarId: 'identity',
    },
    {
        id: 'static-relationships',
        text: "Who has had the most profound influence on the person you've become?",
        category: 'biography',
        pillarId: 'relationships',
    },
    {
        id: 'static-vocation',
        text: 'What work or passion gives you the deepest sense of purpose?',
        category: 'biography',
        pillarId: 'vocation',
    },
    {
        id: 'static-wisdom',
        text: 'What hard-earned lesson would you want to pass on to future generations?',
        category: 'biography',
        pillarId: 'wisdom',
    },
];

/**
 * Legacy training scenarios: advice for someone in your family's future. They are a
 * fixed list (no AI call) and sit in the prompt picker as their own category. An
 * answer is an ordinary entry, so it gets a title, summary and mood like any other.
 */
export const LEGACY_FILTER_ID = 'legacy';

export const LEGACY_TRAINING_PROMPTS: Prompt[] = [
    {
        id: 'legacy-duty-passion',
        text: 'A grandchild is torn between a safe, sensible path and the thing they love. What would you tell them?',
        category: 'legacy',
    },
    {
        id: 'legacy-failure',
        text: 'Someone in your family has just failed at something that mattered to them. What do you want them to hear from you?',
        category: 'legacy',
    },
    {
        id: 'legacy-money',
        text: 'A descendant is about to make a big decision about money. What do you want them to remember?',
        category: 'legacy',
    },
    {
        id: 'legacy-love',
        text: 'A young person in your family is unsure whether they have found the right partner. What would you ask them, and what would you tell them?',
        category: 'legacy',
    },
    {
        id: 'legacy-grief',
        text: 'Someone you love is grieving, years after you are gone. What do you want them to know?',
        category: 'legacy',
    },
    {
        id: 'legacy-family',
        text: 'Two relatives have stopped speaking. What would you say to help them find their way back?',
        category: 'legacy',
    },
];

export const DEFAULT_PILLARS: LifePillar[] = [
    { id: 'origins', label: 'Origins', status: 'empty', description: 'Childhood, Family' },
    { id: 'identity', label: 'Identity', status: 'empty', description: 'Values, Beliefs' },
    {
        id: 'relationships',
        label: 'Relationships',
        status: 'empty',
        description: 'People, Community',
    },
    { id: 'vocation', label: 'Vocation', status: 'empty', description: 'Work, Passion' },
    { id: 'wisdom', label: 'Wisdom', status: 'empty', description: 'Lessons, Advice' },
];

/** Where the prompts on screen came from. */
export type PromptSource = 'ai' | 'profile' | 'static';

export interface PromptSet {
    prompts: Prompt[];
    pillars: LifePillar[];
    source: PromptSource;
}

export const STATIC_PROMPT_SET: PromptSet = {
    prompts: STATIC_PROMPTS,
    pillars: DEFAULT_PILLARS,
    source: 'static',
};

/**
 * Always the five pillars in their usual order, with the labels and descriptions
 * from DEFAULT_PILLARS and the status from `pillars` where it has one.
 */
export function normalizePillars(pillars: LifePillar[] | null | undefined): LifePillar[] {
    const byId = new Map((pillars || []).map((p) => [p.id, p]));
    return DEFAULT_PILLARS.map((base) => {
        const status = byId.get(base.id)?.status;
        return status === 'partial' || status === 'strong' ? { ...base, status } : base;
    });
}

const hasItems = <T>(value: T[] | null | undefined): value is T[] =>
    Array.isArray(value) && value.length > 0;

/** A cached or fresh AI response as a prompt set, or null if it holds no prompts. */
export function fromBiographerResponse(
    response: BiographerResponse | null | undefined
): PromptSet | null {
    if (!response || !hasItems(response.prompts)) return null;
    return { prompts: response.prompts, pillars: normalizePillars(response.pillars), source: 'ai' };
}

/** The saved core profile as a prompt set, or null if it has no pillars or prompts. */
export function fromCoreProfile(
    profile: { pillars?: LifePillar[]; suggestedPrompts?: Prompt[] } | null | undefined
): PromptSet | null {
    if (!profile || (!hasItems(profile.pillars) && !hasItems(profile.suggestedPrompts))) {
        return null;
    }
    return {
        prompts: hasItems(profile.suggestedPrompts) ? profile.suggestedPrompts : STATIC_PROMPTS,
        pillars: normalizePillars(profile.pillars),
        source: 'profile',
    };
}

/** The same prompt all day, a different one each day. */
export function pickDailyPrompt(prompts: Prompt[], date: Date = new Date()): Prompt {
    const list = hasItems(prompts) ? prompts : STATIC_PROMPTS;
    const startOfYear = new Date(date.getFullYear(), 0, 1);
    const dayOfYear = Math.floor((date.getTime() - startOfYear.getTime()) / 86400000);
    return list[dayOfYear % list.length];
}

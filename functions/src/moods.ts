/**
 * The fixed list of moods an entry can have. The analysis prompt and response
 * schema offer exactly these, and normalizeMood maps anything else onto one.
 * A copy for the app lives in services/moods.ts (a test keeps them equal).
 */

export const MOODS = [
    'Joyful',
    'Grateful',
    'Hopeful',
    'Calm',
    'Content',
    'Reflective',
    'Nostalgic',
    'Proud',
    'Anxious',
    'Sad',
    'Frustrated',
    'Tired',
] as const;

export type Mood = (typeof MOODS)[number];

export const FALLBACK_MOOD: Mood = 'Reflective';

// Lower-case words the model tends to use, mapped to the closest list mood.
const SYNONYMS: Record<string, Mood> = {
    contemplative: 'Reflective',
    pensive: 'Reflective',
    thoughtful: 'Reflective',
    introspective: 'Reflective',
    meditative: 'Reflective',
    neutral: 'Reflective',
    happy: 'Joyful',
    joyous: 'Joyful',
    excited: 'Joyful',
    elated: 'Joyful',
    delighted: 'Joyful',
    cheerful: 'Joyful',
    playful: 'Joyful',
    amused: 'Joyful',
    thankful: 'Grateful',
    appreciative: 'Grateful',
    blessed: 'Grateful',
    optimistic: 'Hopeful',
    encouraged: 'Hopeful',
    inspired: 'Hopeful',
    peaceful: 'Calm',
    serene: 'Calm',
    relaxed: 'Calm',
    tranquil: 'Calm',
    satisfied: 'Content',
    fulfilled: 'Content',
    comfortable: 'Content',
    wistful: 'Nostalgic',
    sentimental: 'Nostalgic',
    yearning: 'Nostalgic',
    accomplished: 'Proud',
    triumphant: 'Proud',
    stressed: 'Anxious',
    worried: 'Anxious',
    nervous: 'Anxious',
    fearful: 'Anxious',
    overwhelmed: 'Anxious',
    uneasy: 'Anxious',
    melancholy: 'Sad',
    sorrowful: 'Sad',
    grieving: 'Sad',
    heartbroken: 'Sad',
    lonely: 'Sad',
    angry: 'Frustrated',
    annoyed: 'Frustrated',
    irritated: 'Frustrated',
    resentful: 'Frustrated',
    exhausted: 'Tired',
    weary: 'Tired',
    drained: 'Tired',
    fatigued: 'Tired',
    burnedout: 'Tired',
};

/** Returns a list mood for whatever the model sent: exact (any case), synonym, else Reflective. */
export function normalizeMood(raw: unknown): Mood {
    if (typeof raw !== 'string') return FALLBACK_MOOD;
    const key = raw.trim().toLowerCase();
    const exact = MOODS.find((m) => m.toLowerCase() === key);
    if (exact) return exact;
    return SYNONYMS[key.replace(/[^a-z]/g, '')] ?? FALLBACK_MOOD;
}

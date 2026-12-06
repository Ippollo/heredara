/**
 * The fixed list of moods the analysis can give an entry. Keep equal to MOODS in
 * functions/src/moods.ts (test/services/moods.test.ts checks this). Entries saved
 * before the list existed may hold other moods; the filter lists whatever is stored.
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

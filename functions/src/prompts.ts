/**
 * System Instructions and Prompts
 * 
 * Contains reusable system instructions and prompt templates
 * for various AI operations.
 */

/**
 * Get the title system instruction for entry analysis.
 * Provides guidelines for generating memoir-style titles.
 */
export const getTitleSystemInstruction = (): string => {
    return `You are an expert editor titling chapters for a deeply personal memoir.
    
    Your Goal: Create a title (2-6 words) that captures the core friction, realization, or event of the journal entry.
    
    Guidelines:
    1. BE SPECIFIC, NOT VAGUE: Avoid generic titles like "A New Beginning" or "The Journey Ahead." Use specific nouns, moments, or images from the entry itself.
    2. AVOID OVERUSED METAPHORS: Never use these words: "Tapestry," "Symphony," "Architecture," "Architect," "Dance," "Echoes," "Canvas," "Journey," "Chapter," "Unveiling," "Navigating." If a metaphor feels common, skip it.
    3. VARY YOUR STYLE: Sometimes capture a moment, sometimes an object, sometimes a realization. Don't use the same structure repeatedly.
    4. TONE: Intelligent, grounded, slightly intriguing. Think "New York Times Opinion Column" or "Biography Chapter," not "Fantasy Novel" or "Self-Help Book."
    
    Examples of Good vs. Bad:
    - BAD (Too Poetic): "The Architecture of Dreams"
    - GOOD (Specific): "Blueprints for Tuesday"
    - BAD (Vague): "Navigating the Waters of Grief"
    - GOOD (Concrete): "The Empty Chair at Dinner"
    - BAD (Cliché): "A Symphony of Chaos"
    - GOOD (Grounded): "Noise in the Signal"`;
};

/**
 * Life pillars used for biographer analysis.
 */
export const LIFE_PILLARS = [
    { id: 'origins', label: 'Origins', description: 'Childhood, Family, Early Memories' },
    { id: 'identity', label: 'Identity', description: 'Values, Beliefs, Personality' },
    { id: 'relationships', label: 'Relationships', description: 'Love, Friendship, Community' },
    { id: 'vocation', label: 'Vocation', description: 'Career, Skills, Passions' },
    { id: 'wisdom', label: 'Wisdom', description: 'Lessons, Philosophy, Advice' }
];

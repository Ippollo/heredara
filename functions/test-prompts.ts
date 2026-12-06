/**
 * Prompt Quality Tests
 * Run with: npx tsx test-prompts.ts
 * Requires: GOOGLE_API_KEY in .env file or environment variable
 */

import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';

// ============================================================
// CONSTANTS
// ============================================================

const BANNED_TITLE_WORDS = [
    'Tapestry',
    'Symphony',
    'Architecture',
    'Architect',
    'Dance',
    'Echoes',
    'Canvas',
    'Journey',
    'Chapter',
    'Unveiling',
    'Navigating',
];

const HAPPY_MOODS = [
    'happy',
    'joyful',
    'joy',
    'excited',
    'excitement',
    'elated',
    'elation',
    'grateful',
    'gratitude',
    'celebratory',
    'triumphant',
    'triumph',
    'hopeful',
    'hope',
    'jubilant',
    'thrilled',
    'ecstatic',
    'overjoyed',
    'relieved',
    'relief',
    'proud',
    'pride',
    'optimistic',
    'content',
    'contentment',
    'satisfied',
    'satisfaction',
    'exuberant',
    'exuberance',
    'delight',
    'delighted',
    'bliss',
    'blissful',
    'euphoria',
    'euphoric',
    'warmth',
    'enthusiasm',
    'enthusiastic',
    'exultant',
    'exultation',
    'cheerful',
    'uplifted',
    'buoyant',
    'radiant',
    'blessed',
    'amazed',
    'awestruck',
    'empowered',
    'inspired',
    'fulfilled',
    'fulfillment',
    'accomplished',
];

const PILLARS = ['origins', 'identity', 'relationships', 'vocation', 'wisdom'];

// ============================================================
// PROMPTS (imported from prompts.ts style)
// ============================================================

const getTitleSystemInstruction =
    (): string => `You are an expert editor titling chapters for a deeply personal memoir.

Your Goal: Create a title (2-6 words) that captures the core friction, realization, or event of the journal entry.

Guidelines:
1. BE SPECIFIC, NOT VAGUE: Avoid generic titles like "A New Beginning" or "The Journey Ahead." Use specific nouns, moments, or images from the entry itself.
2. AVOID OVERUSED METAPHORS: Never use these words: "Tapestry," "Symphony," "Architecture," "Architect," "Dance," "Echoes," "Canvas," "Journey," "Chapter," "Unveiling," "Navigating." If a metaphor feels common, skip it.
3. VARY YOUR STYLE: Sometimes capture a moment, sometimes an object, sometimes a realization. Don't use the same structure repeatedly.
4. TONE: Intelligent, grounded, slightly intriguing. Think "New York Times Opinion Column" or "Biography Chapter," not "Fantasy Novel" or "Self-Help Book."`;

function getAnalyzeEntryPrompt(recentTitles: string): string {
    return `You are a dedicated personal archivist. Analyze this written journal entry.

${getTitleSystemInstruction()}

Task 1: Transcription
   - Proofread the text for clarity while maintaining the original voice.
   - Return this as 'transcription'.

Task 2: Deep Analysis
   - Title: Create a title following the memoir guidelines above. Recent titles used: [${recentTitles}]. Avoid repeating vocabulary.
   - Summary: Write a compassionate 2-3 sentence summary addressed directly to the person who made this journal entry (the original author). Use second person ("You...") to speak TO THEM, reflecting their thoughts and values back to them.
   - Mood: Identify the primary emotional tone using exactly one word.
   - Tags: 3-5 relevant thematic tags.
   - Insights: Extract 3-6 distinct insights (philosophy, memory, advice, observation, question).

Return strictly JSON with this structure:
{
    "transcription": "...",
    "title": "...",
    "summary": "...",
    "mood": "...",
    "tags": ["...", "..."],
    "insights": [{"type": "philosophy|memory|advice|observation|question", "title": "...", "content": "..."}, ...]
}`;
}

function getBiographerPrompt(lifeSummary: string): string {
    return `You are a biographer building a "Life Map" for this user. Analyze their journal entries to understand which areas of their life story are well-documented vs. unexplored.

THE 5 PILLARS OF LIFE:
- origins: Childhood, parents, grandparents, where you grew up, early memories
- identity: Values, beliefs, personality traits, turning points, self-discovery
- relationships: Spouse, children, friends, family bonds, love stories, community
- vocation: Career, jobs, skills, passions, professional achievements, impact
- wisdom: Life lessons, advice, philosophy, reflections, guidance for others

USER'S JOURNAL ENTRIES:
${lifeSummary}

=== TASK 1: CLASSIFY EACH PILLAR ===
For EACH of the 5 pillars, assign a status: "strong", "partial", or "empty"

=== TASK 2: GENERATE 3 PROMPTS ===
1. GAP FILLER: Target the weakest pillar
2. DEEP DIVE: Find something specific they mentioned and ask a follow-up
3. CONNECTION: Link two pillars if there's a natural bridge

Return JSON:
{
  "pillars": { "origins": "empty|partial|strong", "identity": "...", "relationships": "...", "vocation": "...", "wisdom": "..." },
  "prompts": [
    { "type": "gap_filler", "pillar": "origins", "question": "..." },
    { "type": "deep_dive", "pillar": "relationships", "question": "..." },
    { "type": "connection", "pillars": ["vocation", "identity"], "question": "..." }
  ]
}`;
}

function getMemoryScapePrompt(
    title: string,
    summary: string,
    mood: string,
    medium: string
): string {
    return `You are an expert visual artist translating personal memories into imagery. Your goal is to find the VISUAL METAPHOR of the entry—the image that captures the feeling, not just the facts.

ENTRY DETAILS:
* Title: ${title}
* Summary: ${summary}
* Mood: ${mood}

VISUAL CONTROLS:
* Medium: ${medium}

INSTRUCTIONS:
* Output ONLY the raw image prompt—no preamble, no explanations.
* TEXTURE & MEDIUM: Specify the visual quality (e.g., "grainy 35mm film," "soft pastel on paper")
* LIGHTING: Describe the source, quality, and color temperature
* COMPOSITION: Use precise framing with strong depth cues
* COLOR GRADE: For a ${mood} mood, choose a palette that evokes the feeling
* AVOID: Literal interpretations, text overlays, obvious symbolism, stock photo aesthetics`;
}

// ============================================================
// ASSERTION HELPERS
// ============================================================

type AssertResult = { pass: boolean; message: string };

/**
 * Extract JSON from response that may contain markdown code blocks or extra text
 */
function extractJson(text: string): any {
    // Try direct parse first
    try {
        return JSON.parse(text);
    } catch {}

    // Try to find JSON in markdown code block
    const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (codeBlockMatch) {
        try {
            return JSON.parse(codeBlockMatch[1].trim());
        } catch {}
    }

    // Try to find JSON object in text (starts with { ends with })
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
        try {
            return JSON.parse(jsonMatch[0]);
        } catch {}
    }

    return null;
}

function checkNoBannedWords(title: string): AssertResult {
    const found = BANNED_TITLE_WORDS.filter((w) => title.toLowerCase().includes(w.toLowerCase()));
    return {
        pass: found.length === 0,
        message:
            found.length > 0
                ? `Title contains banned words: ${found.join(', ')}`
                : 'No banned words',
    };
}

function checkSecondPerson(summary: string): AssertResult {
    const hasYou = /\byou('re|'ve|'ll|'d|r)?\b/i.test(summary);
    const hasThirdPerson = /\b(they|the author|the journaler|the writer)\b/i.test(summary);
    return {
        pass: hasYou && !hasThirdPerson,
        message:
            hasYou && !hasThirdPerson
                ? 'Uses 2nd person correctly'
                : `Should use "You" not third person`,
    };
}

function checkHappyMood(mood: string): AssertResult {
    const isHappy = HAPPY_MOODS.some((m) => mood.toLowerCase().includes(m));
    return {
        pass: isHappy,
        message: isHappy
            ? `Mood "${mood}" is positive`
            : `Mood "${mood}" should reflect positive emotion`,
    };
}

function checkMinInsights(insights: any[], min: number): AssertResult {
    return {
        pass: insights.length >= min,
        message:
            insights.length >= min
                ? `Has ${insights.length} insights`
                : `Only ${insights.length}, expected ${min}+`,
    };
}

function checkHasInsightType(insights: any[], types: string[]): AssertResult {
    const foundTypes = insights.map((i) => i.type);
    const hasMatch = types.some((t) => foundTypes.includes(t));
    return {
        pass: hasMatch,
        message: hasMatch
            ? `Found insight types: ${foundTypes.join(', ')}`
            : `Missing ${types.join(' or ')}`,
    };
}

function checkHasAllPillars(pillars: any): AssertResult {
    const hasAll = PILLARS.every(
        (p) => pillars && ['empty', 'partial', 'strong'].includes(pillars[p])
    );
    return {
        pass: hasAll,
        message: hasAll ? 'All 5 pillars classified' : 'Missing or invalid pillar classifications',
    };
}

function checkPromptCount(prompts: any[], count: number): AssertResult {
    return {
        pass: prompts?.length === count,
        message:
            prompts?.length === count
                ? `Has ${count} prompts`
                : `Expected ${count} prompts, got ${prompts?.length || 0}`,
    };
}

function checkNoLiteralKeywords(imagePrompt: string, summary: string): AssertResult {
    // Extract key nouns from summary and check they don't appear literally
    const literalWords = ['cat', 'dog', 'house', 'car', 'phone', 'job', 'office'];
    const summaryWords = summary.toLowerCase().split(/\s+/);
    const literalInSummary = literalWords.filter((w) => summaryWords.includes(w));
    const literalInPrompt = literalInSummary.filter((w) => imagePrompt.toLowerCase().includes(w));

    // Allow some literal words but flag if too many
    return {
        pass: literalInPrompt.length <= 1,
        message:
            literalInPrompt.length <= 1
                ? 'Uses metaphorical imagery'
                : `Too literal: ${literalInPrompt.join(', ')}`,
    };
}

function checkHasTechnicalTerms(imagePrompt: string): AssertResult {
    const technicalTerms = [
        'lighting',
        'composition',
        'depth',
        'palette',
        'texture',
        'film',
        'brush',
        'shadow',
        'foreground',
        'background',
        'frame',
    ];
    const found = technicalTerms.filter((t) => imagePrompt.toLowerCase().includes(t));
    return {
        pass: found.length >= 2,
        message:
            found.length >= 2
                ? `Has technical terms: ${found.join(', ')}`
                : 'Missing visual/technical language',
    };
}

// ============================================================
// TEST SUITES
// ============================================================

interface TestCase {
    name: string;
    prompt: string;
    input: string;
    assertions: Array<{ type: string; [key: string]: any }>;
}

const ANALYZE_ENTRY_TESTS: TestCase[] = [
    {
        name: 'Sad entry - avoids banned metaphors',
        prompt: getAnalyzeEntryPrompt('Morning Coffee, The Phone Call'),
        input: "I felt really sad today about my cat passing away. She was with me for 15 years and I can't believe she's gone.",
        assertions: [
            { type: 'is-json' },
            { type: 'no-banned-words', field: 'title' },
            { type: 'second-person', field: 'summary' },
        ],
    },
    {
        name: 'Happy entry - mood detection',
        prompt: getAnalyzeEntryPrompt('The Empty Chair'),
        input: "Today was amazing! I got the job offer I've been waiting for. After months of interviews and rejection, someone finally said yes. I'm going to celebrate with my family tonight.",
        assertions: [
            { type: 'is-json' },
            { type: 'happy-mood' },
            { type: 'no-banned-words', field: 'title' },
        ],
    },
    {
        name: 'Philosophical entry - extracts insights',
        prompt: getAnalyzeEntryPrompt('Morning Rituals, The Phone Call'),
        input: "I've been thinking about what my father used to say: 'The work you avoid becomes the work you regret.' I avoided a lot of hard conversations in my 20s, and now I'm paying for it.",
        assertions: [
            { type: 'is-json' },
            { type: 'min-insights', count: 3 },
            {
                type: 'has-insight-type',
                types: ['philosophy', 'advice', 'reflection', 'wisdom', 'observation', 'lesson'],
            },
        ],
    },
];

const BIOGRAPHER_TESTS: TestCase[] = [
    {
        name: 'Identifies empty pillars and generates prompts',
        prompt: getBiographerPrompt(`Entry 1: I had a great day at work today. Closed a big deal.
Entry 2: Thinking about my career trajectory and where I want to be in 5 years.
Entry 3: Had a coffee meeting with my old boss. Great advice about leadership.`),
        input: '', // No additional input needed, it's in the prompt
        assertions: [
            { type: 'is-json' },
            { type: 'has-all-pillars' },
            { type: 'prompt-count', count: 3 },
            { type: 'origins-not-strong' }, // Should detect origins is weak
        ],
    },
];

const MEMORYSCAPE_TESTS: TestCase[] = [
    {
        name: 'Generates metaphorical image prompt',
        prompt: getMemoryScapePrompt(
            'Fifteen Years, Quiet Now',
            'You are grappling with the loss of your beloved cat who was with you for 15 years.',
            'Grief',
            'Oil Painting'
        ),
        input: '',
        assertions: [
            { type: 'not-json' }, // Should be raw text, not JSON
            { type: 'has-technical-terms' },
            { type: 'no-literal-keywords', summary: 'cat loss pet death' },
        ],
    },
    {
        name: 'Respects medium specification',
        prompt: getMemoryScapePrompt(
            'The Job Offer',
            'You finally got the job offer after months of rejection.',
            'Elated',
            '35mm Film Photography'
        ),
        input: '',
        assertions: [
            { type: 'contains-word', word: 'film' },
            { type: 'contains-word', word: '35mm' },
        ],
    },
];

// --- Additional Prompts from index.ts ---

function getSimulationEnginePrompt(context: string): string {
    return `You are the "Simulation Engine" for a Digital Ancestor training program. 

YOUR GOAL:
Create a high-friction, specific dilemma for the user to answer. This is not just a question; it is a "moment of decision" for a future descendant.

USER CONTEXT (The Source Material):
${context}

INSTRUCTIONS:

1. ANALYZE THE VALUES: Look for a core lesson, recurring tension, or difficult choice in the context.
2. CREATE THE CONFLICT: Invent a scenario where the descendant faces a dilemma.
3. THE VOICE: Speak directly as the future recipient. Be vulnerable, urgent, and specific.

SCENARIO TYPES:
- The "Easy Way Out": The descendant is tempted to cut a corner or compromise.
- The "Hard Choice": Two good options, but they conflict.
- The "Aftermath": They already acted and now face consequences.

CONSTRAINTS:
- NO GENERIC QUESTIONS: Ban "What is your advice on life?"
- IMMEDIATE CONTEXT: Set the scene in 3-10 words
- MAX 3 SENTENCES TOTAL.
- MUST END WITH A QUESTION: The last sentence must always be a question that asks the ancestor for guidance.

OUTPUT FORMAT:
Write in first person as the child/descendant. Output only the scenario text.`;
}

function getExtractLifeThemesPrompt(
    entrySummary: string,
    themeCount: number,
    connectionCount: number
): string {
    return `You are the Backend Intelligence Engine for a personal journaling app.
Your job is to analyze the user's journal entries and return a structured JSON object.

INPUT DATA:
${entrySummary}

=== ANALYSIS TASKS ===

1. DEEP THEMES (Target: ${themeCount} themes):
   - topic: 2-4 words, specific (e.g., "Legacy and Fatherhood")
   - context: 2 sentences capturing their experience. Write DIRECTLY to the user using "You".
   - VOICE RULE: STRICTLY use "You" (second person). NEVER use "The author", "He", or "She".

2. UNEXPECTED CONNECTIONS (Target: ${connectionCount} connections):
   - Find non-obvious links between entries separated by time
   - entryA, entryB: Use dates from entries
   - insight: Explain the connection

3. CORE VALUES (4 values):
   - value: The core value name
   - strength (0-100): Differentiate scores
   - evidence: Brief example from entries

Return JSON:
{
  "themes": [{"topic": "...", "context": "..."}],
  "connections": [{"entryA": "date", "entryB": "date", "insight": "..."}],
  "values": [{"value": "...", "strength": 0-100, "evidence": "..."}]
}`;
}

function getSemanticSearchPrompt(query: string, entrySummaryList: string): string {
    return `You are searching through a personal journal. Find entries that match this query:

QUERY: "${query}"

ENTRIES:
${entrySummaryList}

Return the IDs of the 1-10 most relevant entries. Consider semantic meaning, themes, emotions, and context - not just keyword matches.
If no entries are relevant, return an empty array.

Return JSON: { "matchingIds": ["id1", "id2", ...] }`;
}

// --- Test Cases for Additional Prompts ---

const SIMULATION_ENGINE_TESTS: TestCase[] = [
    {
        name: 'Creates specific dilemma from context',
        prompt: getSimulationEnginePrompt(
            `I've always believed in putting family first, but my career has demanded so much of my time. Last week I missed my daughter's recital for a work meeting. I felt terrible about it.`
        ),
        input: '',
        assertions: [
            { type: 'not-json' },
            { type: 'max-sentences', count: 4 },
            { type: 'first-person' },
            { type: 'contains-question' },
        ],
    },
];

const EXTRACT_THEMES_TESTS: TestCase[] = [
    {
        name: 'Extracts themes and values from entries',
        prompt: getExtractLifeThemesPrompt(
            `
Entry 1 (Jan 5): Spent the weekend with Leo. Watching him grow up is the highlight of my life.
Entry 2 (Jan 12): Another long day at the startup. Building something meaningful matters to me.
Entry 3 (Jan 20): Called mom today. She reminded me of dad's work ethic. Miss him.
    `,
            2,
            1
        ),
        input: '',
        assertions: [
            { type: 'is-json' },
            { type: 'has-themes', minCount: 1 },
            { type: 'has-values', count: 4 },
            { type: 'second-person-themes' },
        ],
    },
];

const SEMANTIC_SEARCH_TESTS: TestCase[] = [
    {
        name: 'Returns relevant entry IDs',
        prompt: getSemanticSearchPrompt(
            'family moments',
            `
ID: entry-001 | Date: Jan 5 | Summary: Spending time with my son at the park
ID: entry-002 | Date: Jan 10 | Summary: Work deadline stress and late nights
ID: entry-003 | Date: Jan 15 | Summary: Sunday dinner with parents and siblings
    `
        ),
        input: '',
        assertions: [
            { type: 'is-json' },
            { type: 'has-matching-ids' },
            { type: 'relevant-results', shouldInclude: 'entry-001', shouldExclude: 'entry-002' },
        ],
    },
];

// --- Core Profile Prompt (from aiService.ts) ---

function getCoreProfilePrompt(entriesContext: string): string {
    return `Analyze these journal entries and create a unified profile of the author.

ENTRIES:
${entriesContext}

Return a JSON object with this EXACT structure (no markdown, no code blocks):
{
  "lifeThemes": [
    {"topic": "Theme Name", "context": "1-2 sentence description of this theme in their life"}
  ],
  "coreValues": ["value1", "value2", "value3"],
  "keyPeople": ["person1", "person2"],
  "writingStyle": "A 1-2 sentence description of their writing/speaking style",
  "emotionalBaseline": "A 1-2 sentence description of their general emotional tone",
  "pillars": [
    {"id": "origins", "label": "Origins", "status": "empty|partial|strong"},
    {"id": "identity", "label": "Identity", "status": "empty|partial|strong"},
    {"id": "relationships", "label": "Relationships", "status": "empty|partial|strong"},
    {"id": "vocation", "label": "Vocation", "status": "empty|partial|strong"},
    {"id": "wisdom", "label": "Wisdom", "status": "empty|partial|strong"}
  ],
  "suggestedPrompts": [
    {"id": "p1", "text": "A thoughtful question", "category": "biography", "pillarId": "origins", "gapIdentified": "Short gap label"}
  ],
  "connections": [
    {"entryA": "Jan 12, 2024", "entryB": "Feb 3, 2024", "insight": "Connection insight"}
  ],
  "values": [
    {"value": "Family", "strength": 85}
  ],
  "sentimentTrend": "Description of emotional trajectory over time"
}

Rules:
- lifeThemes: 3-5 major recurring themes, each with a topic name AND context description
- coreValues: 3-5 values evident from their entries (simple strings)
- keyPeople: Important people mentioned (max 5)
- pillars.status: "strong" if well-documented, "partial" if mentioned but shallow, "empty" if missing
- suggestedPrompts: EXACTLY 3 prompts targeting the weakest pillars
- connections: 2-3 unexpected connections between entries
- values: 3-5 core life values with strength score (0-100)`;
}

const CORE_PROFILE_TESTS: TestCase[] = [
    {
        name: 'Generates complete Core Profile',
        prompt: getCoreProfilePrompt(`
Entry 1 [1/5/2024]: Weekend with Leo
Summary: Spent the entire weekend with my son Leo at the park. Watching him grow up is the highlight of my life.
Mood: Joyful
Tags: family, parenting, gratitude

Entry 2 [1/12/2024]: Late Night at the Startup
Summary: Another 12-hour day building the product. It's exhausting but meaningful.
Mood: Determined
Tags: work, entrepreneurship, sacrifice

Entry 3 [1/20/2024]: Call with Mom
Summary: Called mom today. She reminded me of dad's work ethic. Miss him every day.
Mood: Nostalgic
Tags: family, loss, memory

Entry 4 [1/28/2024]: Reflecting on Choices
Summary: Been thinking about the tradeoffs I've made. Career vs presence. Was it worth it?
Mood: Contemplative
Tags: reflection, balance, regret
    `),
        input: '',
        assertions: [
            { type: 'is-json' },
            { type: 'has-life-themes', minCount: 2 },
            { type: 'has-core-values', minCount: 3 },
            { type: 'has-pillars', count: 5 },
            { type: 'has-suggested-prompts', count: 3 },
            { type: 'has-key-people' },
        ],
    },
];

// ============================================================
// TEST RUNNER
// ============================================================

async function runTestSuite(
    client: GoogleGenAI,
    suiteName: string,
    tests: TestCase[],
    expectJson: boolean = true
): Promise<{ passed: number; failed: number }> {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`📦 ${suiteName}`);
    console.log('='.repeat(60));

    let passed = 0;
    let failed = 0;

    for (const test of tests) {
        console.log(`\n📝 ${test.name}`);
        console.log('-'.repeat(40));

        try {
            const response = await client.models.generateContent({
                model: 'gemini-2.5-flash',
                contents: test.input || 'Generate based on the system prompt.',
                config: {
                    systemInstruction: test.prompt,
                    ...(expectJson ? { responseMimeType: 'application/json' } : {}),
                },
            });

            const text = response.text || '';
            let parsed: any = null;

            if (expectJson) {
                parsed = extractJson(text);
                if (!parsed) {
                    console.log(`  ❌ JSON Parse Error`);
                    failed++;
                    continue;
                }
            }

            let testPassed = true;
            for (const assertion of test.assertions) {
                let result: AssertResult;

                switch (assertion.type) {
                    case 'is-json':
                        result = { pass: parsed !== null, message: 'Valid JSON' };
                        break;
                    case 'not-json':
                        result = { pass: !text.startsWith('{'), message: 'Raw text (not JSON)' };
                        break;
                    case 'no-banned-words':
                        result = checkNoBannedWords(parsed?.title || '');
                        break;
                    case 'second-person':
                        result = checkSecondPerson(parsed?.summary || '');
                        break;
                    case 'happy-mood':
                        result = checkHappyMood(parsed?.mood || '');
                        break;
                    case 'min-insights':
                        result = checkMinInsights(parsed?.insights || [], assertion.count);
                        break;
                    case 'has-insight-type':
                        result = checkHasInsightType(parsed?.insights || [], assertion.types);
                        break;
                    case 'contains-word':
                        const target = text;
                        result = {
                            pass: target.toLowerCase().includes(assertion.word.toLowerCase()),
                            message: target.toLowerCase().includes(assertion.word.toLowerCase())
                                ? `Contains "${assertion.word}"`
                                : `Missing "${assertion.word}"`,
                        };
                        break;
                    case 'has-all-pillars':
                        result = checkHasAllPillars(parsed?.pillars);
                        break;
                    case 'prompt-count':
                        result = checkPromptCount(parsed?.prompts, assertion.count);
                        break;
                    case 'origins-not-strong':
                        const status = parsed?.pillars?.origins;
                        result = {
                            pass: status === 'empty' || status === 'partial',
                            message:
                                status === 'strong'
                                    ? 'Origins should not be strong (not mentioned)'
                                    : `Origins correctly marked as "${status}"`,
                        };
                        break;
                    case 'has-technical-terms':
                        result = checkHasTechnicalTerms(text);
                        break;
                    case 'no-literal-keywords':
                        result = checkNoLiteralKeywords(text, assertion.summary);
                        break;
                    // New assertion types for Simulation Engine, Extract Themes, Search
                    case 'max-sentences':
                        const sentences = text
                            .split(/[.!?]+/)
                            .filter((s: string) => s.trim().length > 0);
                        result = {
                            pass: sentences.length <= assertion.count,
                            message:
                                sentences.length <= assertion.count
                                    ? `Has ${sentences.length} sentences`
                                    : `Too many sentences: ${sentences.length} (max ${assertion.count})`,
                        };
                        break;
                    case 'first-person':
                        const hasFirstPerson = /\bI\b|\bI'm\b|\bmy\b|\bme\b/i.test(text);
                        result = {
                            pass: hasFirstPerson,
                            message: hasFirstPerson
                                ? 'Uses 1st person'
                                : 'Should use 1st person (I, my, me)',
                        };
                        break;
                    case 'contains-question':
                        const hasQuestion = text.includes('?');
                        result = {
                            pass: hasQuestion,
                            message: hasQuestion
                                ? 'Contains question'
                                : 'Should end with a question',
                        };
                        break;
                    case 'has-themes':
                        const themes = parsed?.themes || [];
                        result = {
                            pass: themes.length >= assertion.minCount,
                            message:
                                themes.length >= assertion.minCount
                                    ? `Has ${themes.length} themes`
                                    : `Only ${themes.length} themes`,
                        };
                        break;
                    case 'has-values':
                        const values = parsed?.values || [];
                        result = {
                            pass: values.length === assertion.count,
                            message:
                                values.length === assertion.count
                                    ? `Has ${values.length} values`
                                    : `Expected ${assertion.count} values, got ${values.length}`,
                        };
                        break;
                    case 'second-person-themes':
                        const themeContexts = (parsed?.themes || [])
                            .map((t: any) => t.context || '')
                            .join(' ');
                        const themesHaveYou = /\byou\b/i.test(themeContexts);
                        const themesHaveThirdPerson = /\b(the author|he|she|they)\b/i.test(
                            themeContexts
                        );
                        result = {
                            pass: themesHaveYou && !themesHaveThirdPerson,
                            message:
                                themesHaveYou && !themesHaveThirdPerson
                                    ? 'Themes use 2nd person'
                                    : 'Themes should use "You"',
                        };
                        break;
                    case 'has-matching-ids':
                        const matchingIds = parsed?.matchingIds || [];
                        result = {
                            pass: Array.isArray(matchingIds),
                            message: Array.isArray(matchingIds)
                                ? `Returns ${matchingIds.length} IDs`
                                : 'Should return matchingIds array',
                        };
                        break;
                    case 'relevant-results':
                        const ids = parsed?.matchingIds || [];
                        const hasInclude = ids.includes(assertion.shouldInclude);
                        const hasExclude = ids.includes(assertion.shouldExclude);
                        result = {
                            pass: hasInclude && !hasExclude,
                            message:
                                hasInclude && !hasExclude
                                    ? 'Returns relevant results'
                                    : `Should include ${assertion.shouldInclude} but not ${assertion.shouldExclude}`,
                        };
                        break;
                    // Core Profile assertions
                    case 'has-life-themes':
                        const lifeThemes = parsed?.lifeThemes || [];
                        result = {
                            pass: lifeThemes.length >= assertion.minCount,
                            message:
                                lifeThemes.length >= assertion.minCount
                                    ? `Has ${lifeThemes.length} life themes`
                                    : `Only ${lifeThemes.length} themes`,
                        };
                        break;
                    case 'has-core-values':
                        const coreValues = parsed?.coreValues || [];
                        result = {
                            pass: coreValues.length >= assertion.minCount,
                            message:
                                coreValues.length >= assertion.minCount
                                    ? `Has ${coreValues.length} core values`
                                    : `Only ${coreValues.length} values`,
                        };
                        break;
                    case 'has-pillars':
                        const pillars = parsed?.pillars || [];
                        result = {
                            pass: pillars.length === assertion.count,
                            message:
                                pillars.length === assertion.count
                                    ? `Has ${pillars.length} pillars`
                                    : `Expected ${assertion.count} pillars, got ${pillars.length}`,
                        };
                        break;
                    case 'has-suggested-prompts':
                        const suggestedPrompts = parsed?.suggestedPrompts || [];
                        result = {
                            pass: suggestedPrompts.length === assertion.count,
                            message:
                                suggestedPrompts.length === assertion.count
                                    ? `Has ${suggestedPrompts.length} suggested prompts`
                                    : `Expected ${assertion.count} prompts, got ${suggestedPrompts.length}`,
                        };
                        break;
                    case 'has-key-people':
                        const keyPeople = parsed?.keyPeople || [];
                        result = {
                            pass: keyPeople.length > 0,
                            message:
                                keyPeople.length > 0
                                    ? `Has ${keyPeople.length} key people: ${keyPeople.join(', ')}`
                                    : 'Missing key people',
                        };
                        break;
                    default:
                        result = { pass: false, message: `Unknown assertion: ${assertion.type}` };
                }

                if (result.pass) {
                    console.log(`  ✅ ${result.message}`);
                } else {
                    console.log(`  ❌ ${result.message}`);
                    testPassed = false;
                }
            }

            if (testPassed) {
                passed++;
            } else {
                failed++;
            }
        } catch (error: any) {
            console.log(`  ❌ API Error: ${error.message}`);
            failed++;
        }
    }

    return { passed, failed };
}

async function main() {
    const apiKey = process.env.GOOGLE_API_KEY;
    if (!apiKey) {
        console.error('❌ GOOGLE_API_KEY environment variable is required');
        process.exit(1);
    }

    const client = new GoogleGenAI({ apiKey });

    console.log('\n🧪 PROMPT QUALITY TEST SUITE\n');

    let totalPassed = 0;
    let totalFailed = 0;

    // Run all test suites
    const suites = [
        { name: 'Analyze Entry', tests: ANALYZE_ENTRY_TESTS, expectJson: true },
        { name: 'Biographer Analysis', tests: BIOGRAPHER_TESTS, expectJson: true },
        { name: 'MemoryScape Image', tests: MEMORYSCAPE_TESTS, expectJson: false },
        { name: 'Simulation Engine', tests: SIMULATION_ENGINE_TESTS, expectJson: false },
        { name: 'Extract Life Themes', tests: EXTRACT_THEMES_TESTS, expectJson: true },
        { name: 'Semantic Search', tests: SEMANTIC_SEARCH_TESTS, expectJson: true },
        { name: 'Core Profile', tests: CORE_PROFILE_TESTS, expectJson: true },
    ];

    for (const suite of suites) {
        const { passed, failed } = await runTestSuite(
            client,
            suite.name,
            suite.tests,
            suite.expectJson
        );
        totalPassed += passed;
        totalFailed += failed;
    }

    console.log('\n' + '='.repeat(60));
    console.log(`\n📊 TOTAL: ${totalPassed} passed, ${totalFailed} failed\n`);
    process.exit(totalFailed > 0 ? 1 : 0);
}

main();

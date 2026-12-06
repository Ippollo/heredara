export interface Insight {
    type: 'philosophy' | 'memory' | 'advice' | 'observation' | 'question';
    title: string;
    content: string;
}

export interface NotificationPreferences {
    enabled: boolean;
    aiTranscriptionComplete: boolean;
    memoryScapeComplete: boolean;
    uploadProcessingComplete: boolean;
    dailyReminders: boolean;
}

/**
 * saving: the first save (a recording is uploaded). analyzing: transcribing a recording,
 * or analyzing a text entry. reflecting: a recording's transcript is in and shown, and
 * its title, summary and insights are being written. finalizing: the last save.
 */
export type ProcessingStage = 'saving' | 'analyzing' | 'reflecting' | 'finalizing';

export interface JournalEntry {
    id: string;
    createdAt: number; // timestamp
    audioBlob?: Blob;
    snapshotBlob?: Blob; // User uploaded photo
    generatedImageBlob?: Blob; // AI generated art
    duration?: number;
    transcription: string;
    summary?: string;
    title: string;
    mood: string;
    tags: string[];
    insights: Insight[];
    isProcessing: boolean;
    processingStage?: ProcessingStage;
    /**
     * 'failed' when analysis (or the final save) did not complete. The entry keeps what
     * the user recorded or typed and shows a "Try again" button. Stored as null once
     * cleared. Failed entries are excluded from Insights, stats and the core profile.
     */
    processingStatus?: 'failed' | null;
    /** Short, non-sensitive reason shown with a failed entry. */
    processingError?: string | null;
    prompt?: string;
    inputType?: 'audio' | 'text';
    // Image metadata flags - used to avoid unnecessary storage requests
    hasSnapshot?: boolean;
    hasGeneratedImage?: boolean;
    /** True when a ~400px Gallery thumbnail of that image is stored (users/{uid}/images/{id}_{type}_thumb). */
    thumbSnapshot?: boolean;
    thumbArt?: boolean;
    /**
     * Set by getAllEntries (never stored) for a document that an older app version
     * saved with passcode encryption. This version cannot read it, so the entry is
     * shown as unreadable and must not be edited, re-analyzed or saved.
     */
    unreadable?: boolean;
}

export interface AiResponse {
    transcription: string;
    summary: string;
    title: string;
    mood: string;
    tags: string[];
    insights: Insight[];
}

/** The analysis of a recording's transcript (the analyzeTranscript action). */
export type TranscriptAnalysis = Omit<AiResponse, 'transcription'>;

export enum RecorderState {
    Idle,
    Recording,
    Paused,
    Processing,
}

export interface Recipient {
    id: string;
    name: string;
    email: string;
    relationship: string;
    // Premium Portal fields (optional for backwards compatibility)
    accessKey?: string;
    legacyKey?: string; // Secret key for portal authentication
    portalEnabled?: boolean; // Single permission - enables full portal access (journal + clone)
    welcomeMessage?: string;
}

export interface LegacyConfig {
    recipients: Recipient[];
    dedicationMessage: string;
}

export interface Prompt {
    id: string;
    text: string;
    category:
        'intention' | 'reflection' | 'gratitude' | 'challenge' | 'insight' | 'biography' | 'legacy';
    isGenerated?: boolean;
    gapIdentified?: string; // For Biographer mode: "Childhood", "Career", etc.
    pillarId?: string; // Links to LifePillar
}

export type PillarStatus = 'empty' | 'partial' | 'strong';

export interface LifePillar {
    id: string;
    label: string;
    status: PillarStatus;
    description: string;
}

export interface BiographerResponse {
    prompts: Prompt[];
    pillars: LifePillar[];
}

export interface UserVoiceSettings {
    authorName: string;
    firstName?: string;
    lastName?: string;
}

/**
 * WritingVoiceProfile: User-configured preferences for how AI-generated
 * written content (insight cards, summaries) should sound.
 * Stored on UserProfile, NOT CoreProfile — this is user-controlled, not AI-generated.
 */
export interface WritingVoiceProfile {
    formality: 'casual' | 'balanced' | 'formal';
    tone: 'warm' | 'direct' | 'reflective' | 'encouraging';
    vocabulary: 'simple' | 'moderate' | 'expressive';
    examplePhrases?: string[];
    avoidPhrases?: string[];
    analyzedFromEntries?: boolean;
    lastUpdated?: number;
}

export interface UserProfile {
    voiceSettings?: UserVoiceSettings;
    writingVoiceProfile?: WritingVoiceProfile;
    legacyConfig?: LegacyConfig;
    security?: {
        salt: string;
        validator: string;
    };
    onboardingCompleted?: boolean;
    /** When the user last removed their profile photo; older identity photos are ignored. */
    profilePhotoRemovedAt?: number;
}

export interface LifeTheme {
    topic: string;
    context: string;
}

export interface InsightConnection {
    entryA: string;
    entryB: string;
    insight: string;
}

export interface LifeValue {
    value: string;
    strength: number;
    evidence?: string;
}

export interface LifeThemes {
    themes: LifeTheme[];
    connections?: InsightConnection[];
    values?: LifeValue[];
    sentimentTrend?: string;
    lastUpdated: number;
    entryCount: number;
}

/**
 * CoreProfile: Unified analysis cache for Mentor, Biographer, and Legacy.
 * Generated by background Cloud Function when entries change.
 * Stored in Firestore at /user_profiles/{uid}/coreProfile
 */
export interface CoreProfile {
    // Identity (for Mentor context)
    lifeThemes: LifeTheme[]; // Top recurring themes with context
    coreValues: string[]; // Extracted values
    keyPeople: string[]; // Important people mentioned
    writingStyle: string; // Writing/speaking style summary
    emotionalBaseline: string; // General emotional tone

    // Biographer data
    pillars: LifePillar[]; // Life pillars with status
    suggestedPrompts: Prompt[]; // AI-generated prompts

    // Legacy data (extends LifeThemes)
    connections: InsightConnection[]; // Unexpected connections between entries
    values: LifeValue[]; // Core values with strength scores
    sentimentTrend: string; // Overall sentiment trajectory

    // Metadata
    entryCount: number; // Number of entries analyzed
    lastAnalyzedAt: number; // Timestamp
    version: number; // For cache invalidation
}

export type MemoryScapeMedium =
    | '35mm film'
    | 'medium format digital'
    | 'oil painting'
    | 'watercolor'
    | 'charcoal sketch'
    | 'soft pastel'
    | 'polaroid'
    | 'mixed media';

/**
 * What Create image sends for the style. Old stored defaults (localStorage) may still
 * hold intensity, abstraction and figureProminence; they are ignored.
 */
export interface MemoryScapeOptions {
    medium: MemoryScapeMedium;
}

/**
 * Expression labels for identity images.
 * Only written by older versions, which picked a photo by entry mood; now the one
 * profile photo is chosen by `selectProfilePhoto` in dbService.
 */
export type IdentityImageExpression =
    | 'joyful' // Smiling, happy
    | 'neutral' // Calm, balanced
    | 'thoughtful' // Reflective, contemplative
    | 'serious'; // Somber, intense

/**
 * Identity image with expression metadata.
 * Stored in Cloud Storage at users/{uid}/identity/
 */
export interface IdentityImage {
    id: string; // Unique ID (e.g., uuid)
    expression: IdentityImageExpression;
    storagePath: string; // Path in Firebase Storage
    createdAt: number; // Timestamp
}

/**
 * Common Cloud Function Result structure
 */
export interface CloudFunctionResult<T> {
    success: boolean;
    error?: string;
    data: T;
}

/**
 * Base64 encoded data wrapper for AI binary inputs
 */
export interface Base64Data {
    data: string;
    mimeType: string;
}

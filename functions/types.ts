/**
 * Typed request interfaces for Cloud Function handlers.
 * Replaces `data: any` patterns with explicit contracts.
 */

// --- Search Handlers ---

export interface SemanticSearchRequest {
    query: string;
    entries: Array<{
        id: string;
        title?: string;
        mood?: string;
        summary?: string;
    }>;
}

// --- Mentor Handlers ---

export interface MentorChatRequest {
    history: Array<{ role: string; text: string }>;
    message?: string;
    // A systemInstruction sent by older app versions is ignored: the server builds it.
    /** The user's IANA time zone, only for writing entry dates (e.g. "Europe/Paris"). */
    timeZone?: string;
}

// --- Image Handlers ---

export interface GenerateMemoryScapeRequest {
    entry: {
        title: string;
        summary: string;
        mood: string;
    };
    identityImage?: {
        mimeType?: string;
        data: string; // base64
    };
    styleOptions?: {
        medium?: string;
    };
}

// --- Entry Handlers ---

export interface AudioInput {
    data: string; // base64
    mimeType?: string;
}

export interface AnalyzeEntryRequest {
    input: string | AudioInput;
    isAudio?: boolean;
    promptContext?: string;
}

/** Only the entry id: the audio path is built on the server from the auth uid. */
export interface TranscribeEntryRequest {
    entryId: string;
}

export interface AnalyzeTranscriptRequest {
    transcription: string;
    promptContext?: string;
}

// --- Analysis Handlers ---

export interface BiographerAnalysisRequest {
    entries: Array<{
        title?: string;
        summary?: string;
        transcription?: string;
        tags?: string[];
        mood?: string;
        createdAt: number;
    }>;
}

export interface ExtractLifeThemesRequest {
    entries: Array<{
        summary?: string;
        tags?: string[];
        mood?: string;
        createdAt: number;
    }>;
}

export interface RefreshCoreProfileRequest {
    entries: Array<Record<string, unknown>>;
}

// --- Writing Voice Profile ---

export interface AnalyzeWritingStyleRequest {
    entries: Array<{
        transcription: string;
        title?: string;
        mood?: string;
    }>;
}

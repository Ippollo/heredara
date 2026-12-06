/**
 * handlers/index.ts - Barrel export for all handlers
 *
 * Note: Each handler module has its own setGenAI function.
 * They are exported with unique names to avoid conflicts.
 */

// Entry handlers
export { handleAnalyzeEntry } from './entryHandlers';
export { setGenAI as setEntryGenAI } from './entryHandlers';

// Image handlers
export { handleGenerateMemoryScape } from './imageHandlers';
export { setGenAI as setImageGenAI } from './imageHandlers';

// Analysis handlers
export {
    handleBiographerAnalysis,
    handleExtractLifeThemes,
    handleRefreshCoreProfile,
} from './analysisHandlers';
export { setGenAI as setAnalysisGenAI } from './analysisHandlers';

// Mentor handlers
export { handleMentorChat } from './mentorHandlers';

// Search handlers
export { handleSemanticSearch } from './searchHandlers';
export { setGenAI as setSearchGenAI } from './searchHandlers';

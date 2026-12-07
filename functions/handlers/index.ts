/**
 * handlers/index.ts - Barrel export for all handlers
 */

// Entry handlers
export { handleAnalyzeEntry } from './entryHandlers';

// Image handlers
export { handleGenerateMemoryScape } from './imageHandlers';

// Analysis handlers
export {
    handleBiographerAnalysis,
    handleExtractLifeThemes,
    handleRefreshCoreProfile,
} from './analysisHandlers';

// Mentor handlers
export { handleMentorChat } from './mentorHandlers';

// Search handlers
export { handleSemanticSearch } from './searchHandlers';

// components/AppRoutes.tsx
// Extracted from App.tsx to handle view routing with Suspense and AnimatePresence

import React, { Suspense, lazy, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import HomeDashboard from './HomeDashboard';
import PromptPicker from './PromptPicker';
import { RecorderState } from '../types';
import type { Prompt } from '../types';
import type { ViewState } from './viewState';

import { useJournal } from '../contexts/JournalContext';
import { profileToLifeThemes } from '../services/utils/lifeThemes';
import { getUsageLimitMessage } from '../services/usageLimitMessage';
import { loadView } from '../services/loadView';
import { useStatus } from './StatusIndicator';

// Lazy load heavy view components
const MentorChat = lazy(() => loadView(() => import('./MentorChat')));
const JournalView = lazy(() => loadView(() => import('./JournalView')));
const InsightsView = lazy(() => loadView(() => import('./InsightsView')));

export type { ViewState } from './viewState';

interface AppRoutesProps {
    // View control
    view: ViewState;
    setView: (view: ViewState) => void;
    /** Entry the Journal should open expanded and scroll to. */
    autoExpandId?: string | null;
    /** Opens the Journal with this entry expanded (the memory card on Record). */
    onOpenEntry: (entryId: string) => void;

    // Recording handlers; promptText is the prompt that was in the recorder, if any.
    onRecordingComplete: (audioBlob: Blob, duration: number, promptText?: string) => Promise<void>;
    onTextComplete: (text: string, promptText?: string) => Promise<void>;
}

const ViewFallback = () => (
    <div className="w-full h-full flex flex-col items-center justify-center text-brand-600 animate-in fade-in duration-300">
        <Loader2 className="w-8 h-8 animate-spin mb-4" />
        <p className="text-sm font-bold tracking-wide uppercase">Loading...</p>
    </div>
);

export function AppRoutes({
    view,
    setView,
    autoExpandId = null,
    onOpenEntry,
    onRecordingComplete,
    onTextComplete,
}: AppRoutesProps) {
    const { selectedInputId, setSelectedInputId, setLifeThemesCache } = useJournal();
    const { pushMessage } = useStatus();

    // Record screen state
    const [recorderState, setRecorderState] = useState<RecorderState>(RecorderState.Idle);
    const [selectedPrompt, setSelectedPrompt] = useState<Prompt | null>(null);
    const [isPromptPickerOpen, setIsPromptPickerOpen] = useState(false);

    // The prompt and the picker belong to the Record screen.
    useEffect(() => {
        if (view !== 'home') {
            setSelectedPrompt(null);
            setIsPromptPickerOpen(false);
        }
    }, [view]);

    // Picking puts the prompt in the recorder; it never starts recording.
    const handlePickPrompt = (prompt: Prompt) => {
        setSelectedPrompt(prompt);
        setIsPromptPickerOpen(false);
    };

    // The entry keeps the prompt it answered; the prompt is cleared once it is saved.
    const handleRecordingCompleteWrapper = async (audioBlob: Blob, duration: number) => {
        const promptText = selectedPrompt?.text;
        setRecorderState(RecorderState.Processing);
        await onRecordingComplete(audioBlob, duration, promptText);
        setRecorderState(RecorderState.Idle);
        setSelectedPrompt(null);
    };

    const handleTextCompleteWrapper = async (text: string) => {
        const promptText = selectedPrompt?.text;
        setRecorderState(RecorderState.Processing);
        await onTextComplete(text, promptText);
        setRecorderState(RecorderState.Idle);
        setSelectedPrompt(null);
    };

    return (
        <div className="flex-1 flex flex-col h-full overflow-hidden relative transition-all duration-500">
            {/* RECORD SCREEN - Eager Loaded */}
            <AnimatePresence mode="wait">
                {view === 'home' && (
                    <motion.div
                        key="home"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        transition={{ duration: 0.25, ease: 'easeOut' }}
                        className="w-full h-full"
                    >
                        <HomeDashboard
                            onSelectPrompt={setSelectedPrompt}
                            onOpenPromptPicker={() => setIsPromptPickerOpen(true)}
                            onOpenEntry={onOpenEntry}
                            onClearPrompt={() => setSelectedPrompt(null)}
                            onRecordingComplete={handleRecordingCompleteWrapper}
                            onTextComplete={handleTextCompleteWrapper}
                            recorderProps={{
                                recorderState,
                                setRecorderState,
                                selectedPrompt,
                                selectedInputId,
                                onInputIdChange: setSelectedInputId,
                            }}
                        />
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Outside the animated view, so the fixed sheet is never offset by it. */}
            {view === 'home' && isPromptPickerOpen && (
                <PromptPicker
                    selectedPromptId={selectedPrompt?.id}
                    onPick={handlePickPrompt}
                    onClose={() => setIsPromptPickerOpen(false)}
                />
            )}

            {/* Lazy Loaded Views */}
            <Suspense fallback={<ViewFallback />}>
                {view === 'insights' && (
                    <motion.div
                        key="insights"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        transition={{ duration: 0.25, ease: 'easeOut' }}
                        className="w-full h-full p-4 md:pt-8 md:px-8 md:pb-0"
                    >
                        <InsightsView
                            onBack={() => setView('home')}
                            onRefreshInsights={async (entriesToRefresh) => {
                                const { refreshCoreProfile } =
                                    await import('../services/geminiService');
                                try {
                                    const profile = await refreshCoreProfile(entriesToRefresh);
                                    if (profile) setLifeThemesCache(profileToLifeThemes(profile));
                                } catch (error) {
                                    // Only a usage limit is thrown; other failures return null.
                                    pushMessage(
                                        'error',
                                        getUsageLimitMessage(error) ??
                                            "Couldn't refresh your insights. Try again."
                                    );
                                }
                            }}
                        />
                    </motion.div>
                )}

                {view === 'journal' && (
                    <motion.div
                        key="journal"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        transition={{ duration: 0.25, ease: 'easeOut' }}
                        className="w-full h-full p-4 md:pt-8 md:px-8 md:pb-0"
                    >
                        <JournalView autoExpandId={autoExpandId} onBack={() => setView('home')} />
                    </motion.div>
                )}

                {view === 'mentor' && (
                    <motion.div
                        key="mentor"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        transition={{ duration: 0.25, ease: 'easeOut' }}
                        className="w-full h-full p-4 md:p-8"
                    >
                        <MentorChat onClose={() => setView('home')} />
                    </motion.div>
                )}
            </Suspense>
        </div>
    );
}

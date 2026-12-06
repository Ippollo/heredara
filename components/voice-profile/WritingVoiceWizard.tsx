/**
 * WritingVoiceWizard - AI-powered writing voice profile setup
 *
 * Analyzes journal entries to propose a WritingVoiceProfile,
 * then lets the user confirm/adjust each dimension.
 */

import React, { useState, useCallback } from 'react';
import { Sparkles, Check, RotateCcw, AlertCircle } from 'lucide-react';
import { WritingVoiceProfile, JournalEntry } from '../../types';
import { analyzeWritingStyle } from '../../services/geminiService';
import { getUsageLimitMessage } from '../../services/usageLimitMessage';
import { saveUserProfile } from '../../services/dbService';
import { isAnalyzedEntry } from '../../services/utils';

interface WritingVoiceWizardProps {
    entries: JournalEntry[];
    existingProfile?: WritingVoiceProfile | null;
    onProfileSaved: (profile: WritingVoiceProfile) => void;
}

const FORMALITY_OPTIONS = [
    {
        value: 'casual' as const,
        label: 'Casual',
        desc: 'Contractions, fragments, writes like you talk',
    },
    {
        value: 'balanced' as const,
        label: 'Balanced',
        desc: 'Natural but structured, everyday clarity',
    },
    { value: 'formal' as const, label: 'Formal', desc: 'Complete sentences, careful word choice' },
];

const TONE_OPTIONS = [
    {
        value: 'warm' as const,
        label: 'Warm',
        desc: 'Empathetic, personal, emotionally open',
    },
    {
        value: 'direct' as const,
        label: 'Direct',
        desc: 'Gets to the point, action-oriented',
    },
    {
        value: 'reflective' as const,
        label: 'Reflective',
        desc: 'Thoughtful, exploratory, asks questions',
    },
    {
        value: 'encouraging' as const,
        label: 'Encouraging',
        desc: 'Optimistic, forward-looking, solutions',
    },
];

const VOCAB_OPTIONS = [
    {
        value: 'simple' as const,
        label: 'Simple',
        desc: 'Everyday words, short sentences',
    },
    {
        value: 'moderate' as const,
        label: 'Moderate',
        desc: 'Mix of common and specific terms',
    },
    {
        value: 'expressive' as const,
        label: 'Expressive',
        desc: 'Rich vocabulary, metaphors, vivid',
    },
];

type WizardStep = 'idle' | 'analyzing' | 'review' | 'saved';

const WritingVoiceWizard: React.FC<WritingVoiceWizardProps> = ({
    entries,
    existingProfile,
    onProfileSaved,
}) => {
    const [step, setStep] = useState<WizardStep>(existingProfile ? 'review' : 'idle');
    const [formality, setFormality] = useState<WritingVoiceProfile['formality']>(
        existingProfile?.formality || 'balanced'
    );
    const [tone, setTone] = useState<WritingVoiceProfile['tone']>(existingProfile?.tone || 'warm');
    const [vocabulary, setVocabulary] = useState<WritingVoiceProfile['vocabulary']>(
        existingProfile?.vocabulary || 'moderate'
    );
    const [examplePhrases, setExamplePhrases] = useState<string[]>(
        existingProfile?.examplePhrases || []
    );
    const [avoidPhrases, setAvoidPhrases] = useState<string>(
        existingProfile?.avoidPhrases?.join(', ') || ''
    );
    const [rationale, setRationale] = useState<Record<string, string>>({});
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const validEntries = entries.filter(
        (e) => isAnalyzedEntry(e) && e.transcription && e.transcription.length > 50
    );
    const hasEnoughEntries = validEntries.length >= 3;

    const handleAnalyze = useCallback(async () => {
        setStep('analyzing');
        setError(null);

        try {
            const result = await analyzeWritingStyle(validEntries);
            if (!result) {
                setError('Analysis returned empty. Try again with more entries.');
                setStep('idle');
                return;
            }

            setFormality(result.formality);
            setTone(result.tone);
            setVocabulary(result.vocabulary);
            setExamplePhrases(result.examplePhrases || []);
            setRationale(result.rationale || {});
            setStep('review');
        } catch (err) {
            console.error('Writing style analysis failed:', err);
            setError(getUsageLimitMessage(err) ?? 'Analysis failed. Please try again.');
            setStep('idle');
        }
    }, [validEntries]);

    const handleSave = useCallback(async () => {
        setIsSaving(true);
        try {
            const profile: WritingVoiceProfile = {
                formality,
                tone,
                vocabulary,
                examplePhrases: examplePhrases.length > 0 ? examplePhrases : [],
                avoidPhrases: avoidPhrases.trim()
                    ? avoidPhrases
                          .split(',')
                          .map((p) => p.trim())
                          .filter(Boolean)
                    : [],
                analyzedFromEntries: true,
                lastUpdated: Date.now(),
            };

            await saveUserProfile({ writingVoiceProfile: profile });
            onProfileSaved(profile);
            setStep('saved');
        } catch (err) {
            console.error('Failed to save writing voice profile:', err);
            setError('Failed to save. Please try again.');
        } finally {
            setIsSaving(false);
        }
    }, [formality, tone, vocabulary, examplePhrases, avoidPhrases, onProfileSaved]);

    // --- Render: Not enough entries ---
    if (!hasEnoughEntries) {
        return (
            <div className="flex flex-col items-center justify-center py-12 text-center px-4">
                <AlertCircle className="w-10 h-10 text-brand-300 mb-4" />
                <h3 className="text-lg font-semibold text-brand-800 mb-2">Need More Entries</h3>
                <p className="text-sm text-brand-600 max-w-xs">
                    Create at least 3 journal entries so we can analyze your writing style. You have{' '}
                    {validEntries.length} so far.
                </p>
            </div>
        );
    }

    // --- Render: Idle (start state) ---
    if (step === 'idle') {
        return (
            <div className="flex flex-col items-center justify-center py-10 text-center px-4">
                <div className="w-14 h-14 rounded-2xl bg-linear-to-br from-brand-100 to-brand-50 flex items-center justify-center mb-5">
                    <Sparkles className="w-7 h-7 text-brand-600" />
                </div>
                <h3 className="text-lg font-semibold text-brand-800 mb-2">
                    Set Up Your Writing Voice
                </h3>
                <p className="text-sm text-brand-600 max-w-xs mb-6">
                    We&apos;ll analyze your journal entries to understand how you write, then you
                    can fine-tune each dimension.
                </p>
                {error && <p className="text-sm text-red-600 mb-4">{error}</p>}
                <button
                    onClick={handleAnalyze}
                    className="px-6 py-3 bg-brand-600 text-white rounded-xl font-medium hover:bg-brand-700 transition-colors shadow-sm"
                >
                    Analyze My Writing
                </button>
                <p className="text-xs text-brand-600 mt-3">
                    Using {Math.min(validEntries.length, 5)} of your entries
                </p>
            </div>
        );
    }

    // --- Render: Analyzing ---
    if (step === 'analyzing') {
        return (
            <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="w-12 h-12 rounded-full border-3 border-brand-200 border-t-brand-600 animate-spin mb-6" />
                <h3 className="text-lg font-semibold text-brand-800 mb-2">
                    Analyzing Your Voice...
                </h3>
                <p className="text-sm text-brand-600">Reading patterns in your journal entries</p>
            </div>
        );
    }

    // --- Render: Saved confirmation ---
    if (step === 'saved') {
        return (
            <div className="flex flex-col items-center justify-center py-12 text-center px-4">
                <div className="w-14 h-14 rounded-full bg-green-100 flex items-center justify-center mb-5">
                    <Check className="w-7 h-7 text-green-600" />
                </div>
                <h3 className="text-lg font-semibold text-brand-800 mb-2">Voice Profile Saved</h3>
                <p className="text-sm text-brand-600 max-w-xs mb-6">
                    Insights and Mentor responses will now match your writing style.
                </p>
                <button
                    onClick={() => setStep('review')}
                    className="text-sm text-brand-600 hover:text-brand-700 underline"
                >
                    Adjust settings
                </button>
            </div>
        );
    }

    // --- Render: Review & Adjust ---
    return (
        <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-500">
            {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">
                    {error}
                </div>
            )}

            {/* Formality */}
            <DimensionPicker
                label="Formality"
                rationale={rationale.formality}
                options={FORMALITY_OPTIONS}
                value={formality}
                onChange={(val) => setFormality(val as WritingVoiceProfile['formality'])}
            />

            {/* Tone */}
            <DimensionPicker
                label="Tone"
                rationale={rationale.tone}
                options={TONE_OPTIONS}
                value={tone}
                onChange={(val) => setTone(val as WritingVoiceProfile['tone'])}
            />

            {/* Vocabulary */}
            <DimensionPicker
                label="Vocabulary"
                rationale={rationale.vocabulary}
                options={VOCAB_OPTIONS}
                value={vocabulary}
                onChange={(val) => setVocabulary(val as WritingVoiceProfile['vocabulary'])}
            />

            {/* Example Phrases */}
            {examplePhrases.length > 0 && (
                <div>
                    <label className="block text-xs font-bold text-brand-600 uppercase tracking-widest mb-2">
                        Your Characteristic Phrases
                    </label>
                    <div className="flex flex-wrap gap-2">
                        {examplePhrases.map((phrase, i) => (
                            <span
                                key={i}
                                className="px-3 py-1.5 bg-brand-50 border border-brand-200 rounded-lg text-sm text-brand-700 italic"
                            >
                                &ldquo;{phrase}&rdquo;
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {/* Avoid Phrases */}
            <div>
                <label className="block text-xs font-bold text-brand-600 uppercase tracking-widest mb-2">
                    Words to Avoid <span className="font-normal text-brand-600">(optional)</span>
                </label>
                <input
                    type="text"
                    value={avoidPhrases}
                    onChange={(e) => setAvoidPhrases(e.target.value)}
                    placeholder="journey, embrace, navigate..."
                    className="w-full px-4 py-3 rounded-xl border border-paper-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 outline-none transition-all bg-white text-brand-900 placeholder-brand-300 text-sm"
                />
                <p className="text-xs text-brand-600 mt-1">
                    Comma-separated list of words AI should never use
                </p>
            </div>

            {/* Actions */}
            <div className="flex gap-3 pt-2">
                <button
                    onClick={handleAnalyze}
                    className="flex items-center gap-2 px-4 py-2.5 border border-paper-300 text-brand-600 rounded-xl text-sm font-medium hover:bg-paper-50 transition-colors"
                >
                    <RotateCcw className="w-4 h-4" />
                    Re-analyze
                </button>
                <button
                    onClick={handleSave}
                    disabled={isSaving}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-brand-600 text-white rounded-xl text-sm font-medium hover:bg-brand-700 transition-colors disabled:opacity-50 shadow-sm"
                >
                    {isSaving ? (
                        <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                    ) : (
                        <Check className="w-4 h-4" />
                    )}
                    {isSaving ? 'Saving...' : 'Save Voice Profile'}
                </button>
            </div>
        </div>
    );
};

// --- Sub-component: Dimension Picker (pill selector) ---

interface DimensionPickerProps<T extends string> {
    label: string;
    rationale?: string;
    options: Array<{ value: T; label: string; desc: string }>;
    value: T;
    onChange: (val: T) => void;
}

function DimensionPicker<T extends string>({
    label,
    rationale,
    options,
    value,
    onChange,
}: DimensionPickerProps<T>) {
    return (
        <div>
            <label className="block text-xs font-bold text-brand-600 uppercase tracking-widest mb-2">
                {label}
            </label>
            {rationale && <p className="text-xs text-brand-600 italic mb-2">{rationale}</p>}
            <div className="flex gap-2">
                {options.map((opt) => (
                    <button
                        key={opt.value}
                        onClick={() => onChange(opt.value)}
                        className={`flex-1 py-2.5 px-2 rounded-xl text-center transition-all border ${
                            value === opt.value
                                ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
                                : 'bg-white text-brand-600 border-paper-300 hover:border-brand-400'
                        }`}
                    >
                        <div className="text-sm font-medium">{opt.label}</div>
                        <div
                            className={`text-[10px] mt-0.5 leading-tight ${
                                value === opt.value ? 'text-white' : 'text-brand-600'
                            }`}
                        >
                            {opt.desc}
                        </div>
                    </button>
                ))}
            </div>
        </div>
    );
}

export default WritingVoiceWizard;

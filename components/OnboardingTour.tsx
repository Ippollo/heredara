import React, { useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Shield, X, ChevronRight, ChevronLeft, Check } from 'lucide-react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { OnboardingNameStep, OnboardingRecordStep } from './onboarding';

export interface OnboardingResult {
    userName?: string;
    firstRecording?: { blob: Blob; duration: number };
}

interface OnboardingTourProps {
    onComplete: (result: OnboardingResult) => void;
}

type SlideType = 'name' | 'privacy' | 'record';

// The whole flow: name, a short honest note on privacy, then the first memory.
const SLIDES: SlideType[] = ['name', 'privacy', 'record'];

export const OnboardingTour: React.FC<OnboardingTourProps> = ({ onComplete }) => {
    const [step, setStep] = useState(0);
    const [direction, setDirection] = useState(1); // 1 = forward, -1 = backward

    // Onboarding data state
    const [userName, setUserName] = useState('');
    const [firstRecording, setFirstRecording] = useState<{
        blob: Blob;
        duration: number;
    } | null>(null);

    const currentSlide = SLIDES[step];
    const isFirstSlide = step === 0;
    const isLastSlide = step === SLIDES.length - 1;

    const handleNext = useCallback(() => {
        if (isLastSlide) {
            onComplete({
                userName: userName.trim() || undefined,
                firstRecording: firstRecording || undefined,
            });
        } else {
            setDirection(1);
            setStep((prev) => prev + 1);
        }
    }, [isLastSlide, userName, firstRecording, onComplete]);

    const handleBack = useCallback(() => {
        if (!isFirstSlide) {
            setDirection(-1);
            setStep((prev) => prev - 1);
        }
    }, [isFirstSlide]);

    const handleSkip = useCallback(() => {
        onComplete({});
    }, [onComplete]);

    // Focus stays in the tour, but Escape does nothing: skipping a one-time tour (or
    // losing a first recording) should take the Skip button, not a stray key.
    const dialogRef = useRef<HTMLDivElement>(null);
    useFocusTrap(dialogRef);

    const handleDotClick = useCallback(
        (index: number) => {
            setDirection(index > step ? 1 : -1);
            setStep(index);
        },
        [step]
    );

    const handleRecordingComplete = useCallback((blob: Blob, duration: number) => {
        setFirstRecording({ blob, duration });
    }, []);

    // Animation variants
    const slideVariants = {
        enter: (dir: number) => ({
            x: dir > 0 ? 100 : -100,
            opacity: 0,
        }),
        center: {
            x: 0,
            opacity: 1,
        },
        exit: (dir: number) => ({
            x: dir > 0 ? -100 : 100,
            opacity: 0,
        }),
    };

    const renderSlideContent = () => {
        if (currentSlide === 'name') {
            return <OnboardingNameStep value={userName} onChange={setUserName} />;
        }

        if (currentSlide === 'record') {
            return (
                <OnboardingRecordStep
                    onRecordingComplete={handleRecordingComplete}
                    hasRecording={!!firstRecording}
                />
            );
        }

        return (
            <>
                <div className="w-20 h-20 rounded-2xl flex items-center justify-center mb-6 shadow-lg bg-slate-100 text-slate-600">
                    <Shield className="w-10 h-10" />
                </div>

                <h2 className="text-2xl font-serif font-bold text-brand-900 mb-3 text-center">
                    Stored in Your Account
                </h2>

                <p className="text-brand-600 text-center leading-relaxed mb-8 px-4">
                    Your entries, audio and images are stored in your private cloud account,
                    protected by sign-in and access rules. An optional passcode only locks the app
                    on this device.
                </p>
            </>
        );
    };

    return (
        <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Welcome to Heredara"
            tabIndex={-1}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-300 outline-none"
        >
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col items-center p-8 relative animate-in zoom-in-95 duration-300">
                {/* Skip Button */}
                <button
                    aria-label="Skip onboarding"
                    onClick={handleSkip}
                    className="absolute right-4 top-4 p-2 text-brand-600 hover:text-brand-800 hover:bg-brand-50 rounded-full transition-all"
                    title="Skip onboarding"
                >
                    <X className="w-5 h-5" />
                </button>

                {/* Progress Indicator */}
                <div
                    className="absolute top-0 left-0 right-0 h-1.5 bg-gray-100"
                    role="progressbar"
                    aria-label={`Onboarding progress: step ${step + 1} of ${SLIDES.length}`}
                >
                    <div
                        className="onboarding-progress-bar"
                        style={
                            {
                                '--progress-width': `${((step + 1) / SLIDES.length) * 100}%`,
                            } as React.CSSProperties
                        }
                    />
                </div>

                {/* Slide Content with Animation */}
                <div className="w-full min-h-[320px] flex flex-col items-center justify-center relative overflow-hidden">
                    <AnimatePresence mode="wait" custom={direction}>
                        <motion.div
                            key={step}
                            custom={direction}
                            variants={slideVariants}
                            initial="enter"
                            animate="center"
                            exit="exit"
                            transition={{ duration: 0.3, ease: 'easeInOut' }}
                            className="w-full flex flex-col items-center"
                        >
                            {renderSlideContent()}
                        </motion.div>
                    </AnimatePresence>
                </div>

                {/* Navigation */}
                <div className="w-full flex items-center justify-between mt-auto pt-4">
                    {/* Back Button */}
                    <button
                        onClick={handleBack}
                        disabled={isFirstSlide}
                        className={`flex items-center gap-1 px-4 py-2 rounded-xl transition-all ${
                            isFirstSlide
                                ? 'opacity-0 pointer-events-none'
                                : 'text-brand-600 hover:bg-brand-50'
                        }`}
                    >
                        <ChevronLeft className="w-4 h-4" />
                        <span className="text-sm font-medium">Back</span>
                    </button>

                    {/* Progress Dots */}
                    <div className="flex gap-1.5">
                        {SLIDES.map((_, idx) => (
                            <button
                                key={idx}
                                onClick={() => handleDotClick(idx)}
                                className={`h-2 rounded-full transition-all duration-300 ${
                                    idx === step
                                        ? 'bg-brand-600 w-4'
                                        : 'bg-brand-200 w-2 hover:bg-brand-300'
                                }`}
                                aria-label={`Go to slide ${idx + 1}`}
                            />
                        ))}
                    </div>

                    {/* Next Button */}
                    <button
                        onClick={handleNext}
                        className="flex items-center gap-1.5 px-4 py-2 bg-brand-900 text-white rounded-xl hover:bg-brand-800 transition-all active:scale-95 shadow-md group whitespace-nowrap"
                    >
                        <span className="text-sm font-medium">
                            {isLastSlide ? 'Get Started' : 'Next'}
                        </span>
                        {isLastSlide ? (
                            <Check className="w-4 h-4" />
                        ) : (
                            <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
};

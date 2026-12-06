/**
 * OnboardingNameStep - Name input slide for onboarding
 */

import React from 'react';
import { User } from 'lucide-react';

interface OnboardingNameStepProps {
    value: string;
    onChange: (name: string) => void;
}

const OnboardingNameStep: React.FC<OnboardingNameStepProps> = ({ value, onChange }) => {
    return (
        <div className="flex flex-col items-center text-center">
            <div className="w-20 h-20 rounded-2xl flex items-center justify-center mb-6 shadow-lg bg-brand-100 text-brand-600">
                <User className="w-10 h-10" />
            </div>

            <h2 className="text-2xl font-serif font-bold text-brand-900 mb-3">
                What should we call you?
            </h2>

            <p className="text-brand-600 leading-relaxed mb-8 px-4">
                This helps us personalize your experience.
            </p>

            <input
                type="text"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder="Enter your first name"
                className="w-full max-w-xs px-4 py-3 text-center text-lg font-medium bg-white border-2 border-brand-200 rounded-xl focus:border-brand-500 focus:ring-2 focus:ring-brand-100 outline-none transition-all"
                autoFocus
            />
        </div>
    );
};

export default OnboardingNameStep;

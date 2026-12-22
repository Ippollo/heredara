import React from 'react';
import { Mail } from 'lucide-react';
import { HeredaraLogo } from '../HeredaraLogo';
import { FEEDBACK_EMAIL, feedbackHref } from '../../services/utils/feedback';
import { version } from '../../package.json';

const AboutTab: React.FC = () => {
    return (
        <div className="flex flex-col items-center justify-center py-12 text-center animate-in fade-in slide-in-from-bottom-2 duration-500">
            <div className="w-24 h-24 bg-linear-to-br from-brand-100 to-brand-50 rounded-3xl flex items-center justify-center mb-6 text-brand-600 shadow-inner border border-brand-100">
                <HeredaraLogo className="w-12 h-12" />
            </div>
            <h3 className="text-3xl font-serif font-bold text-brand-900 mb-2">Heredara</h3>
            <p className="text-brand-600 font-medium mb-8">Version {version}</p>

            <a
                href={feedbackHref}
                className="inline-flex items-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-bold hover:bg-brand-700 transition-colors"
            >
                <Mail className="w-4 h-4" aria-hidden="true" />
                Send feedback
            </a>
            <p className="text-brand-600 text-sm mt-3 mb-8">
                Found a problem or have an idea? Email {FEEDBACK_EMAIL}.
            </p>

            <div className="max-w-md text-gray-500 text-sm leading-relaxed space-y-4">
                <p>
                    Heredara is designed to help you capture your thoughts effortlessly. Your
                    entries are stored in your private cloud account, protected by sign-in and
                    access rules. An optional passcode locks the app on this device; it does not
                    encrypt your entries.
                </p>
                <p>Built with Gemini AI for intelligent reflection.</p>
                <p className="space-x-4">
                    <a
                        href="/privacy.html"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline hover:text-brand-900"
                    >
                        Privacy Policy
                    </a>
                    <a
                        href="/terms.html"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline hover:text-brand-900"
                    >
                        Terms of Service
                    </a>
                </p>
            </div>
        </div>
    );
};

export default AboutTab;

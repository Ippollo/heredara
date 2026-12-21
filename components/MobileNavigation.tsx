import React from 'react';
import { Mic, Book, Cog, Lock, Compass, Activity } from 'lucide-react';
import { HeredaraLogo } from './HeredaraLogo';
import type { ViewState } from './viewState';

interface MobileNavigationProps {
    view: ViewState;
    setView: (view: ViewState) => void;
    onOpenSettings: () => void;
}

const MobileNavButton = ({
    onClick,
    icon: Icon,
    label,
    active = false,
}: {
    onClick: () => void;
    icon: React.ElementType;
    label: string;
    active?: boolean;
}) => (
    <button
        onClick={onClick}
        aria-current={active ? 'page' : undefined}
        className={`flex flex-col items-center justify-center p-2 rounded-lg flex-1 ${active ? 'text-brand-800' : 'text-brand-600'}`}
    >
        {/* A light fill under a full-strength stroke marks the current tab. (Opacity on the
            whole icon faded the stroke too, so the current tab looked disabled.) */}
        <Icon
            className={`w-6 h-6 ${active ? 'fill-brand-100' : ''}`}
            strokeWidth={active ? 2.5 : 2}
        />
        <span className={`text-[10px] mt-1 ${active ? 'font-bold' : 'font-medium'}`}>{label}</span>
    </button>
);

export const MobileHeader: React.FC<{
    setView: (v: ViewState) => void;
    hasSecurity: boolean;
    onLock: () => void;
    onOpenSettings: () => void;
}> = ({ setView, hasSecurity, onLock, onOpenSettings }) => (
    <div className="md:hidden fixed top-0 left-0 right-0 z-20 bg-white/80 backdrop-blur-md border-b border-brand-100 px-4 py-3 flex justify-between items-center">
        <button
            type="button"
            aria-label="Go to Home"
            className="flex items-center gap-2 bg-transparent border-0 p-0 text-left cursor-pointer"
            onClick={() => setView('home')}
        >
            <div className="p-1.5 bg-brand-600 rounded text-white">
                <HeredaraLogo className="w-4 h-4" />
            </div>
            <span className="font-serif font-bold text-brand-800 text-lg">Heredara</span>
        </button>
        <div className="flex items-center gap-3">
            {hasSecurity && (
                <button
                    aria-label="Lock app"
                    onClick={onLock}
                    className="p-2 text-brand-500 hover:text-brand-800"
                    title="Lock App"
                >
                    <Lock className="w-5 h-5" />
                </button>
            )}
            <button
                aria-label="Open settings"
                onClick={onOpenSettings}
                className="p-2 text-brand-500 hover:text-brand-800"
                title="Open Settings"
            >
                <Cog className="w-5 h-5" />
            </button>
        </div>
    </div>
);

export const MobileFooter: React.FC<MobileNavigationProps> = ({ view, setView }) => (
    <>
        {/* Five equal slots, so the middle one always sits under the centred Record
            button; the last slot is empty since Legacy left the bar. */}
        <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-brand-100 grid grid-cols-5 justify-items-center p-2 z-30 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)]">
            <MobileNavButton
                onClick={() => setView('journal')}
                icon={Book}
                label="Journal"
                active={view === 'journal'}
            />
            <MobileNavButton
                onClick={() => setView('insights')}
                icon={Activity}
                label="Insights"
                active={view === 'insights'}
            />
            <div aria-hidden="true" /> {/* Space for the Record button */}
            <MobileNavButton
                onClick={() => setView('mentor')}
                icon={Compass}
                label="Mentor"
                active={view === 'mentor'}
            />
            <div aria-hidden="true" />
        </nav>

        <div className="md:hidden fixed bottom-6 left-1/2 -translate-x-1/2 z-40">
            <button
                onClick={() => setView('home')}
                aria-label="Record"
                aria-current={view === 'home' ? 'page' : undefined}
                className={`w-14 h-14 rounded-full shadow-lg flex items-center justify-center transition-all duration-300 ${view === 'home' ? 'bg-brand-600 text-white scale-110' : 'bg-white text-brand-600 border border-brand-200'}`}
                title="Record"
            >
                <Mic className="w-6 h-6" />
            </button>
        </div>
    </>
);

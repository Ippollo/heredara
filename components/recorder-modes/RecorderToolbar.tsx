/**
 * RecorderToolbar - Bottom toolbar with mode switch and actions
 */

import React from 'react';
import { Mic2, Keyboard, Send } from 'lucide-react';

interface RecorderToolbarProps {
    mode: 'audio' | 'text';
    onModeChange: (mode: 'audio' | 'text') => void;
    /** True while a recording runs, so it cannot be left running out of sight. */
    modeSwitchDisabled?: boolean;
    isDark: boolean;
    /** Shown on the left in audio mode (the microphone menu). */
    microphone?: React.ReactNode;
    // Text mode props
    hasText?: boolean;
    onSubmit?: () => void;
}

const RecorderToolbar: React.FC<RecorderToolbarProps> = ({
    mode,
    onModeChange,
    modeSwitchDisabled = false,
    isDark,
    microphone,
    hasText = false,
    onSubmit,
}) => {
    const toolbarBg = isDark ? 'bg-brand-900/90 border-brand-800' : 'bg-white/90 border-brand-100';
    const modeSwitchBg = isDark ? 'bg-brand-800 border-brand-700' : 'bg-brand-50 border-brand-100';
    const modeSwitchActive = isDark
        ? 'bg-brand-700 text-white shadow-sm'
        : 'bg-white text-brand-700 shadow-sm';
    const modeSwitchInactive = isDark
        ? 'text-brand-400 hover:text-brand-200'
        : 'text-brand-600 hover:text-brand-800';

    return (
        <div
            className={`backdrop-blur-md border-t p-4 flex items-center justify-between gap-4 z-20 transition-colors duration-500 ${toolbarBg}`}
        >
            <div className="min-w-0 flex-1">{mode === 'audio' && microphone}</div>

            {/* Right: Mode Switch & Actions */}
            <div className="shrink-0 flex items-center gap-3">
                {/* Mode Toggle */}
                <div className={`flex rounded-lg p-1 border ${modeSwitchBg}`}>
                    <button
                        aria-label="Audio mode"
                        aria-pressed={mode === 'audio'}
                        onClick={() => onModeChange('audio')}
                        disabled={modeSwitchDisabled}
                        className={`p-2 rounded-md transition-all disabled:opacity-50 disabled:cursor-not-allowed ${mode === 'audio' ? modeSwitchActive : modeSwitchInactive}`}
                        title="Audio Mode"
                    >
                        <Mic2 className="w-4 h-4" />
                    </button>
                    <button
                        aria-label="Text mode"
                        aria-pressed={mode === 'text'}
                        onClick={() => onModeChange('text')}
                        disabled={modeSwitchDisabled}
                        className={`p-2 rounded-md transition-all disabled:opacity-50 disabled:cursor-not-allowed ${mode === 'text' ? modeSwitchActive : modeSwitchInactive}`}
                        title="Text Mode"
                    >
                        <Keyboard className="w-4 h-4" />
                    </button>
                </div>

                {/* Text Submit Button */}
                <div
                    className={`transition-all duration-300 ${mode === 'text' && hasText ? 'opacity-100 scale-100 w-auto' : 'opacity-0 scale-90 w-0 overflow-hidden'}`}
                >
                    <button
                        onClick={onSubmit}
                        disabled={!hasText}
                        className="flex items-center gap-2 bg-brand-600 text-white px-4 py-2 rounded-lg font-bold shadow-md hover:bg-brand-700 transition-all duration-300 active:scale-95 whitespace-nowrap text-sm"
                        title="Save Entry"
                    >
                        <span>Save</span>
                        <Send className="w-3 h-3" />
                    </button>
                </div>
            </div>
        </div>
    );
};

export default RecorderToolbar;

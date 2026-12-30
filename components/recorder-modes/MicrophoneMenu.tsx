/**
 * MicrophoneMenu - Picks the microphone, and names the one in use while recording
 */

import React from 'react';
import { ChevronDown, Mic } from 'lucide-react';
import type { Microphone } from '../../hooks/useMicrophones';

interface MicrophoneMenuProps {
    microphones: Microphone[];
    defaultLabel: string;
    selectedId: string;
    onSelect: (id: string) => void;
    /** True from start to stop: the microphone can't change mid-recording. */
    isRecording: boolean;
    /** Name of the microphone being recorded; empty when the browser doesn't say. */
    activeLabel: string;
    isDark: boolean;
}

const MicrophoneMenu: React.FC<MicrophoneMenuProps> = ({
    microphones,
    defaultLabel,
    selectedId,
    onSelect,
    isRecording,
    activeLabel,
    isDark,
}) => {
    const textColor = isDark ? 'text-brand-200' : 'text-brand-600';

    if (isRecording) {
        if (!activeLabel) return null;
        return (
            <p
                className={`flex items-center gap-2 min-w-0 text-xs font-medium ${textColor}`}
                title={activeLabel}
            >
                <Mic className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="sr-only">Recording with </span>
                <span className="truncate">{activeLabel}</span>
            </p>
        );
    }

    // With one microphone there is nothing to choose.
    if (microphones.length < 2) return null;

    return (
        <div className={`relative flex items-center min-w-0 max-w-72 ${textColor}`}>
            <Mic className="absolute left-3 w-4 h-4 pointer-events-none" aria-hidden="true" />
            {/* Larger on touch screens: iOS zooms the page in on a field under 16px. */}
            <select
                aria-label="Microphone"
                title="Choose a microphone"
                value={selectedId}
                onChange={(e) => onSelect(e.target.value)}
                className={`appearance-none w-full min-w-0 truncate rounded-lg border py-2 pl-9 pr-8 text-xs pointer-coarse:text-base font-medium cursor-pointer transition-colors ${
                    isDark
                        ? 'bg-brand-800 border-brand-700 hover:text-white'
                        : 'bg-brand-50 border-brand-100 hover:text-brand-800'
                }`}
            >
                <option value="default">
                    {defaultLabel ? `Default: ${defaultLabel}` : 'Default microphone'}
                </option>
                {microphones.map((m) => (
                    <option key={m.id} value={m.id}>
                        {m.label}
                    </option>
                ))}
            </select>
            <ChevronDown
                className="absolute right-2.5 w-4 h-4 pointer-events-none"
                aria-hidden="true"
            />
        </div>
    );
};

export default MicrophoneMenu;

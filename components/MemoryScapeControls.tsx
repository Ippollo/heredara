import React from 'react';
import { MemoryScapeMedium } from '../types';
import { auth } from '../services/firebaseConfig';

// Older versions stored a whole options object here (medium plus sliders). Only the
// medium is read now; the rest is ignored, and the next save writes just the medium.
const STORAGE_KEY_PREFIX = 'heredara_memoryscape_defaults';

const getStorageKey = () => {
    const userId = auth.currentUser?.uid;
    return userId ? `${STORAGE_KEY_PREFIX}_${userId}` : null;
};

export const MEDIUM_OPTIONS: { value: MemoryScapeMedium; label: string }[] = [
    { value: '35mm film', label: '35mm Film (Nostalgic)' },
    { value: 'medium format digital', label: 'Digital (Crisp)' },
    { value: 'oil painting', label: 'Oil Painting (Rich)' },
    { value: 'watercolor', label: 'Watercolor (Dreamy)' },
    { value: 'charcoal sketch', label: 'Charcoal (Moody)' },
    { value: 'soft pastel', label: 'Pastel (Ethereal)' },
    { value: 'polaroid', label: 'Polaroid (Intimate)' },
    { value: 'mixed media', label: 'Mixed Media (Experimental)' },
];

export const DEFAULT_MEDIUM: MemoryScapeMedium = '35mm film';

const isMedium = (value: unknown): value is MemoryScapeMedium =>
    MEDIUM_OPTIONS.some((opt) => opt.value === value);

/** The style the user picked last time, or the default. Never throws. */
export function loadLastMedium(): MemoryScapeMedium {
    try {
        const key = getStorageKey();
        const saved = key ? localStorage.getItem(key) : null;
        if (saved) {
            const medium = (JSON.parse(saved) as { medium?: unknown } | null)?.medium;
            if (isMedium(medium)) return medium;
        }
    } catch (e) {
        console.warn('Failed to load the last image style:', e);
    }
    return DEFAULT_MEDIUM;
}

function saveLastMedium(medium: MemoryScapeMedium): void {
    try {
        const key = getStorageKey();
        if (key) localStorage.setItem(key, JSON.stringify({ medium }));
    } catch (e) {
        console.warn('Failed to save the image style:', e);
    }
}

interface MemoryScapeControlsProps {
    medium: MemoryScapeMedium;
    onChange: (medium: MemoryScapeMedium) => void;
    disabled?: boolean;
}

/** The style picker for Create image. */
const MemoryScapeControls: React.FC<MemoryScapeControlsProps> = ({
    medium,
    onChange,
    disabled = false,
}) => {
    const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const value = e.target.value;
        if (!isMedium(value)) return;
        onChange(value);
        saveLastMedium(value);
    };

    return (
        <div className="space-y-1">
            <label
                htmlFor="image-style"
                className="text-[10px] font-bold text-brand-600 uppercase tracking-widest"
            >
                Style
            </label>
            <select
                id="image-style"
                value={medium}
                onChange={handleChange}
                disabled={disabled}
                className="w-full px-2 py-2 text-xs bg-white border border-paper-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-200 text-brand-800 disabled:opacity-50"
            >
                {MEDIUM_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                        {opt.label}
                    </option>
                ))}
            </select>
        </div>
    );
};

export default MemoryScapeControls;

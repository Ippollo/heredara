/**
 * AppearanceTab - Theme selection settings.
 *
 * Each tile sets data-theme on itself, so it shows its own palette: the theme
 * blocks in index.css apply to any element, and the tile reads the raw --brand-*
 * variables (bg-(--brand-600)) rather than the bg-brand-* utilities, which always
 * show the active theme.
 */

import React from 'react';
import {
    Palette,
    Sun,
    Circle,
    Leaf,
    Heart,
    Cloud,
    Sparkles,
    Mountain,
    Anchor,
    Check,
} from 'lucide-react';
import { useTheme, Theme } from '../../contexts/ThemeContext';

const themes: {
    id: Theme;
    label: string;
    description: string;
    icon: React.FC<{ className?: string }>;
}[] = [
    { id: 'earthy', label: 'Earthy', description: 'Warm, natural tones', icon: Sun },
    { id: 'stone', label: 'Stone', description: 'Neutral grey tones', icon: Circle },
    { id: 'sage', label: 'Sage', description: 'Soft, muted greens', icon: Leaf },
    { id: 'rose', label: 'Rose', description: 'Warm pink blush', icon: Heart },
    { id: 'slate', label: 'Slate', description: 'Cool blue-greys', icon: Cloud },
    { id: 'lavender', label: 'Lavender', description: 'Soft purple tones', icon: Sparkles },
    { id: 'sand', label: 'Sand', description: 'Warm beige/tan', icon: Mountain },
    { id: 'navy', label: 'Navy', description: 'Deep blue accent', icon: Anchor },
];

/** The palette strip on each tile, light to dark (full class names, so Tailwind finds them). */
const SWATCHES = [
    'bg-(--brand-200)',
    'bg-(--brand-400)',
    'bg-(--brand-500)',
    'bg-(--brand-600)',
    'bg-(--brand-800)',
];

const AppearanceTab: React.FC = () => {
    const { theme, setTheme } = useTheme();

    return (
        <div className="space-y-8">
            {/* Theme Selection */}
            <section>
                <div className="flex items-center gap-3 mb-4">
                    <div className="p-2 bg-surface-muted/20 rounded-lg">
                        <Palette className="w-5 h-5 text-surface-muted" />
                    </div>
                    <div>
                        <h4 className="font-bold text-surface-text">Color Theme</h4>
                        <p className="text-sm text-surface-muted">
                            Choose your preferred color palette
                        </p>
                    </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {themes.map((t) => {
                        const Icon = t.icon;
                        const isActive = theme === t.id;
                        return (
                            <button
                                key={t.id}
                                type="button"
                                data-theme={t.id}
                                aria-pressed={isActive}
                                onClick={() => setTheme(t.id)}
                                className={`
                                    relative p-4 rounded-xl border-2 transition-all duration-200 text-left bg-(--brand-50)
                                    ${
                                        isActive
                                            ? 'border-(--brand-600) ring-2 ring-(--brand-300) shadow-md'
                                            : 'border-(--brand-200) hover:border-(--brand-400) hover:shadow-sm'
                                    }
                                `}
                            >
                                {isActive && (
                                    <span className="absolute top-3 right-3 w-6 h-6 rounded-full bg-(--brand-600) text-white flex items-center justify-center">
                                        <Check className="w-4 h-4" aria-hidden="true" />
                                    </span>
                                )}
                                <div className="flex items-center gap-3 mb-2">
                                    <div className="p-2 rounded-lg bg-(--brand-600) text-white">
                                        <Icon className="w-5 h-5" />
                                    </div>
                                    <span className="font-bold text-(--brand-900)">{t.label}</span>
                                </div>
                                <p className="text-sm text-(--brand-700) mb-3">{t.description}</p>
                                <div
                                    className="flex h-2.5 rounded-full overflow-hidden"
                                    aria-hidden="true"
                                >
                                    {SWATCHES.map((swatch) => (
                                        <span key={swatch} className={`flex-1 ${swatch}`} />
                                    ))}
                                </div>
                            </button>
                        );
                    })}
                </div>
            </section>
        </div>
    );
};

export default AppearanceTab;

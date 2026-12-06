/**
 * AppearanceTab - Theme selection settings
 */

import React from 'react';
import { Palette, Sun, Circle, Leaf, Heart, Cloud, Sparkles, Mountain, Anchor } from 'lucide-react';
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
                                onClick={() => setTheme(t.id)}
                                className={`
                                    p-4 rounded-xl border-2 transition-all duration-200 text-left
                                    ${
                                        isActive
                                            ? 'border-surface-muted bg-surface-muted/10 ring-2 ring-surface-muted/20'
                                            : 'border-surface-muted/30 hover:border-surface-muted/50 hover:bg-surface-muted/5'
                                    }
                                `}
                            >
                                <div className="flex items-center gap-3 mb-2">
                                    <div
                                        className={`p-2 rounded-lg ${isActive ? 'bg-surface-muted text-white' : 'bg-surface-muted/20 text-surface-muted'}`}
                                    >
                                        <Icon className="w-5 h-5" />
                                    </div>
                                    <span
                                        className={`font-bold ${isActive ? 'text-surface-text' : 'text-surface-text/80'}`}
                                    >
                                        {t.label}
                                    </span>
                                </div>
                                <p
                                    className={`text-sm ${isActive ? 'text-surface-muted' : 'text-surface-muted/70'}`}
                                >
                                    {t.description}
                                </p>
                            </button>
                        );
                    })}
                </div>
            </section>
        </div>
    );
};

export default AppearanceTab;

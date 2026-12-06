import React from 'react';

/**
 * Living Lines Animation - For story/entry processing
 * Elegant, abstract representation of text being written.
 */
export const LivingLines: React.FC<{ className?: string }> = ({ className = '' }) => (
    <div className={`flex flex-col gap-2 items-start ${className}`}>
        <div
            className="h-1 bg-brand-500 rounded-full animate-line-write"
            style={{ animationDelay: '0s' }}
        />
        <div
            className="h-1 bg-brand-500 rounded-full animate-line-write w-[70%]"
            style={{ animationDelay: '0.3s' }}
        />
        <div
            className="h-1 bg-brand-500 rounded-full animate-line-write w-[90%]"
            style={{ animationDelay: '0.6s' }}
        />
    </div>
);

/**
 * Thinking Sparkle Animation - For AI analysis (Biographer, Legacy Training)
 * Magical, insightful, precious.
 */
export const ThinkingSparkle: React.FC<{ className?: string }> = ({ className = '' }) => (
    <div className={`relative w-16 h-16 flex items-center justify-center ${className}`}>
        {/* Main 4-point star */}
        <svg
            className="w-10 h-10 text-amber-600 drop-shadow-lg animate-sparkle-float"
            viewBox="0 0 24 24"
            fill="currentColor"
        >
            <path d="M12 0L14.59 9.41L24 12L14.59 14.59L12 24L9.41 14.59L0 12L9.41 9.41L12 0Z" />
        </svg>
        {/* Mini stars */}
        <svg
            className="absolute top-0 right-0 w-3 h-3 text-amber-500 animate-twinkle"
            style={{ animationDelay: '0.5s' }}
            viewBox="0 0 24 24"
            fill="currentColor"
        >
            <path d="M12 0L14.59 9.41L24 12L14.59 14.59L12 24L9.41 14.59L0 12L9.41 9.41L12 0Z" />
        </svg>
        <svg
            className="absolute bottom-1 left-1 w-2 h-2 text-amber-500 animate-twinkle"
            style={{ animationDelay: '1.5s' }}
            viewBox="0 0 24 24"
            fill="currentColor"
        >
            <path d="M12 0L14.59 9.41L24 12L14.59 14.59L12 24L9.41 14.59L0 12L9.41 9.41L12 0Z" />
        </svg>
    </div>
);

/**
 * Earthy Dream Flow Animation - For Memory Scape generation
 * Soft, swirling blueish/slate colors.
 */
export const EarthyDreamFlow: React.FC<{ className?: string; children?: React.ReactNode }> = ({
    className = '',
    children,
}) => (
    <div
        className={`relative w-full h-full overflow-hidden rounded-xl bg-slate-50 flex items-center justify-center ${className}`}
    >
        {/* Blueish blur swirl */}
        <div
            className="absolute -inset-5 animate-dream-spin opacity-90"
            style={{
                background: `
                    radial-gradient(circle at 30% 30%, #cbd5e1 20%, transparent 60%),
                    radial-gradient(circle at 70% 70%, #bfdbfe 20%, transparent 60%),
                    radial-gradient(circle at 50% 50%, #e9d5ff 20%, transparent 50%)
                `,
                filter: 'blur(20px)',
            }}
        />
        {/* Shimmer overlay */}
        <div
            className="absolute inset-0 animate-shimmer-swipe opacity-60"
            style={{
                background:
                    'linear-gradient(90deg, transparent, rgba(255,255,255,0.6), transparent)',
                transform: 'skewX(-20deg) translateX(-150%)',
            }}
        />
        {children && (
            <div className="relative z-10 flex flex-col items-center justify-center">
                {children}
            </div>
        )}
    </div>
);

export default { LivingLines, ThinkingSparkle, EarthyDreamFlow };

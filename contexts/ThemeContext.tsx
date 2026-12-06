import React, {
    createContext,
    useContext,
    useState,
    useEffect,
    useCallback,
    ReactNode,
} from 'react';

export type Theme = 'earthy' | 'stone' | 'sage' | 'rose' | 'slate' | 'lavender' | 'sand' | 'navy';

const VALID_THEMES: Theme[] = [
    'earthy',
    'stone',
    'sage',
    'rose',
    'slate',
    'lavender',
    'sand',
    'navy',
];

interface ThemeContextValue {
    theme: Theme;
    setTheme: (theme: Theme) => void;
    setUserId: (userId: string | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const THEME_STORAGE_KEY_PREFIX = 'heredara_theme';

// Helper to get storage key - user-specific if userId provided
const getStorageKey = (userId: string | null) => {
    return userId ? `${THEME_STORAGE_KEY_PREFIX}_${userId}` : THEME_STORAGE_KEY_PREFIX;
};

interface ThemeProviderProps {
    children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
    const [userId, setUserIdState] = useState<string | null>(null);
    const [theme, setThemeState] = useState<Theme>('earthy');

    // Load theme when userId changes
    useEffect(() => {
        const key = getStorageKey(userId);
        const stored = localStorage.getItem(key);
        if (stored && VALID_THEMES.includes(stored as Theme)) {
            setThemeState(stored as Theme);
        } else {
            setThemeState('earthy');
        }
    }, [userId]);

    const setTheme = useCallback(
        (newTheme: Theme) => {
            setThemeState(newTheme);
            const key = getStorageKey(userId);
            localStorage.setItem(key, newTheme);
        },
        [userId]
    );

    const setUserId = useCallback((newUserId: string | null) => {
        setUserIdState(newUserId);
    }, []);

    // Apply theme to document root
    useEffect(() => {
        const root = document.documentElement;
        // Remove all theme classes first
        root.removeAttribute('data-theme');
        // Apply new theme (earthy is the default, so no attribute needed)
        if (theme !== 'earthy') {
            root.setAttribute('data-theme', theme);
        }
    }, [theme]);

    return (
        <ThemeContext.Provider value={{ theme, setTheme, setUserId }}>
            {children}
        </ThemeContext.Provider>
    );
}

export function useTheme(): ThemeContextValue {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useTheme must be used within a ThemeProvider');
    }
    return context;
}

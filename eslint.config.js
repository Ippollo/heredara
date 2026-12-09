import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
    {
        ignores: [
            'dist/**',
            'coverage/**',
            'node_modules/**',
            // functions/ has its own eslint.config.mjs and `npm run lint` (run from functions/)
            'functions/**',
            'docs/**',
            // not app source
            '.firebase/**',
            // hand-written service worker (worker globals; tested in test/pwa.test.ts)
            'public/sw.js',
        ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['**/*.{ts,tsx,js,jsx}'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: { ...globals.browser, ...globals.node },
        },
        plugins: { 'react-hooks': reactHooks },
        rules: {
            'react-hooks/rules-of-hooks': 'error',
            'react-hooks/exhaustive-deps': 'warn',
            '@typescript-eslint/no-explicit-any': 'off',
            // Existing-code noise, not bugs: report, don't block (cleanup is separate work).
            '@typescript-eslint/no-unused-vars': [
                'warn',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                },
            ],
            '@typescript-eslint/no-unused-expressions': 'warn',
            '@typescript-eslint/ban-ts-comment': 'warn',
            'no-useless-assignment': 'warn',
            'no-useless-catch': 'warn',
            'no-shadow-restricted-names': 'warn',
            'preserve-caught-error': 'warn',
        },
    },
    {
        files: ['scripts/**/*.cjs'],
        languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
        rules: { '@typescript-eslint/no-require-imports': 'off' },
    },
    {
        files: ['test/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
        languageOptions: { globals: { ...globals.vitest } },
    }
);

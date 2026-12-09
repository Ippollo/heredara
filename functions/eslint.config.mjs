import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Backend lint pass (Node, no React). Mirrors the root config's rules where they fit.
export default tseslint.config(
    {
        ignores: ['lib/**', 'node_modules/**', 'coverage/**'],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['**/*.{ts,js}'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: { ...globals.node },
        },
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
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
            // Intentional "try to parse, else fall through" catches.
            'no-empty': ['error', { allowEmptyCatch: true }],
        },
    },
    {
        // Dev-only prompt test runner: lexical declarations in switch cases are harmless there.
        files: ['test-prompts.ts'],
        rules: { 'no-case-declarations': 'off' },
    }
);

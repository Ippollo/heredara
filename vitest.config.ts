import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
    plugins: [react()] as any[],
    test: {
        globals: true,
        environment: 'jsdom',
        setupFiles: ['./test/setup.ts'],
        include: ['test/**/*.{test,spec}.{ts,tsx}'],
        exclude: ['node_modules', 'dist', 'functions'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            include: ['hooks/**', 'services/**', 'utils/**'],
            exclude: ['node_modules', '**/*.d.ts', '**/*.test.*'],
        },
    },
    resolve: {
        alias: {
            '@': path.resolve(import.meta.dirname, './'),
        },
    },
});

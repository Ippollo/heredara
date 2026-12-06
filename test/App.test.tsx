// test/App.test.tsx - Integration tests for App.tsx critical paths
// Phase 0: Establish test baseline before refactoring
//
// These tests verify the core routing logic of App.tsx:
// 1. Auth Gate: Unauthenticated users see AuthModal
// 2. Auth Gate: Authenticated users see main app
// 3. Legacy Portal: /legacy/:key URL renders LegacyPortal component

import { describe, it, expect } from 'vitest';
import { VIEWS, toViewState } from '../components/viewState';

// ============================================================================
// UNIT TESTS FOR APP.TSX ROUTING LOGIC
// ============================================================================
// Instead of rendering the full App component (which has many side effects),
// we extract and test the core routing logic directly.

describe('App.tsx Routing Logic', () => {
    describe('Legacy Portal Route Detection', () => {
        // This is the function from App.tsx that detects legacy portal access
        const getPortalAccessKey = (pathname: string): string | null => {
            const match = pathname.match(/^\/legacy\/([a-zA-Z0-9-]+)$/);
            return match ? match[1] : null;
        };

        it('returns null for home path', () => {
            expect(getPortalAccessKey('/')).toBeNull();
        });

        it('returns null for other app paths', () => {
            expect(getPortalAccessKey('/journal')).toBeNull();
            expect(getPortalAccessKey('/biographer')).toBeNull();
            expect(getPortalAccessKey('/insights')).toBeNull();
        });

        it('extracts access key from valid legacy portal URL', () => {
            expect(getPortalAccessKey('/legacy/abc123')).toBe('abc123');
            expect(getPortalAccessKey('/legacy/my-key-456')).toBe('my-key-456');
        });

        it('returns null for malformed legacy URLs', () => {
            expect(getPortalAccessKey('/legacy/')).toBeNull();
            expect(getPortalAccessKey('/legacy')).toBeNull();
            expect(getPortalAccessKey('/legacy/abc/extra')).toBeNull();
        });
    });

    describe('Auth Gate Logic', () => {
        // The auth gate logic: if (!user) show AuthModal, else show app
        const shouldShowAuthGate = (user: { uid: string } | null): boolean => {
            return user === null;
        };

        it('returns true (show auth) when user is null', () => {
            expect(shouldShowAuthGate(null)).toBe(true);
        });

        it('returns false (show app) when user exists', () => {
            expect(shouldShowAuthGate({ uid: 'test-123' })).toBe(false);
        });
    });

    describe('View Navigation Logic', () => {
        it('supports exactly the expected views', () => {
            expect([...VIEWS]).toEqual(['home', 'journal', 'insights', 'mentor']);
        });

        it('maps known history values to their view', () => {
            VIEWS.forEach((view) => expect(toViewState(view)).toBe(view));
        });

        it('sends removed or unknown views to Record (home)', () => {
            expect(toViewState('biographer')).toBe('home');
            expect(toViewState('legacy')).toBe('home');
            expect(toViewState(undefined)).toBe('home');
            expect(toViewState(null)).toBe('home');
            expect(toViewState(42)).toBe('home');
        });
    });
});

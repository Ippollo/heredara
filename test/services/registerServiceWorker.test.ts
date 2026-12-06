import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from '../../services/registerServiceWorker';

describe('registerServiceWorker', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
        Reflect.deleteProperty(navigator, 'serviceWorker');
    });

    const stubSW = (register: ReturnType<typeof vi.fn>) =>
        Object.defineProperty(navigator, 'serviceWorker', {
            value: { register },
            configurable: true,
        });

    it('does not register outside production', () => {
        vi.stubEnv('PROD', false);
        const register = vi.fn().mockResolvedValue(undefined);
        stubSW(register);
        registerServiceWorker();
        expect(register).not.toHaveBeenCalled();
    });

    it('registers /sw.js in production', () => {
        vi.stubEnv('PROD', true);
        const register = vi.fn().mockResolvedValue(undefined);
        stubSW(register);
        registerServiceWorker();
        expect(register).toHaveBeenCalledWith('/sw.js');
    });

    it('swallows a rejected registration', async () => {
        vi.stubEnv('PROD', true);
        stubSW(vi.fn().mockRejectedValue(new Error('nope')));
        expect(() => registerServiceWorker()).not.toThrow();
        await Promise.resolve();
    });

    it('swallows a synchronous throw', () => {
        vi.stubEnv('PROD', true);
        stubSW(
            vi.fn(() => {
                throw new Error('boom');
            })
        );
        expect(() => registerServiceWorker()).not.toThrow();
    });
});

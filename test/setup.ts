// test/setup.ts - Runs before all tests
import { webcrypto } from 'node:crypto';
import '@testing-library/jest-dom';

// Polyfill Web Crypto API for Node.js test environment
// This must run before any test file imports cryptoService
// Node.js has crypto as a read-only getter, so we use defineProperty
Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    writable: true,
    configurable: true,
});

// Also expose crypto on window for browser-style code. Don't replace an existing
// window (jsdom's): that breaks anything reading window.document, such as
// Testing Library's waitFor.
if (typeof globalThis.window === 'undefined') {
    // @ts-expect-error - creating window mock for Node environment
    globalThis.window = { crypto: webcrypto };
} else {
    Object.defineProperty(globalThis.window, 'crypto', {
        value: webcrypto,
        writable: true,
        configurable: true,
    });
}

// Mock localStorage for tests
const localStorageMock = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
};
Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageMock,
    writable: true,
});

// Mock MediaRecorder for audio tests
globalThis.MediaRecorder = class MockMediaRecorder {
    state = 'inactive';
    ondataavailable: ((e: any) => void) | null = null;
    onstop: (() => void) | null = null;

    constructor(_stream: any, _options?: any) {}

    start() {
        this.state = 'recording';
    }

    stop() {
        this.state = 'inactive';
        if (this.onstop) this.onstop();
    }

    static isTypeSupported(_type: string) {
        return true;
    }
} as any;

// Mock navigator.mediaDevices
Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    value: {
        getUserMedia: vi.fn().mockResolvedValue({
            getTracks: () => [
                {
                    stop: vi.fn(),
                },
            ],
        }),
    },
    writable: true,
});

// Mock AudioContext
globalThis.AudioContext = class MockAudioContext {
    state = 'running';

    createAnalyser() {
        return {
            fftSize: 2048,
            connect: vi.fn(),
            disconnect: vi.fn(),
            getByteTimeDomainData: vi.fn(),
        };
    }

    createMediaStreamSource(_stream: any) {
        return {
            connect: vi.fn(),
            disconnect: vi.fn(),
        };
    }

    close() {
        this.state = 'closed';
        return Promise.resolve();
    }
} as any;

import { describe, it, expect } from 'vitest';
import {
    checkUploadSize,
    uploadContentType,
    uploadErrorMessage,
    MAX_AUDIO_BYTES,
    MAX_IMAGE_BYTES,
} from '../../services/utils/uploadLimits';

const fake = (size: number, type = ''): Blob => ({ size, type }) as Blob;

describe('checkUploadSize', () => {
    it('accepts files under the limit', () => {
        expect(checkUploadSize(fake(MAX_AUDIO_BYTES - 1), 'audio')).toBeNull();
        expect(checkUploadSize(fake(MAX_IMAGE_BYTES - 1), 'image')).toBeNull();
    });
    it('rejects files at or over the limit with a clear message', () => {
        expect(checkUploadSize(fake(MAX_AUDIO_BYTES), 'audio')).toBe(
            'That file is too large (max 100 MB).'
        );
        expect(checkUploadSize(fake(MAX_IMAGE_BYTES + 1), 'image')).toBe(
            'That file is too large (max 15 MB).'
        );
    });
});

describe('uploadContentType', () => {
    it('keeps accepted types, including codecs', () => {
        expect(uploadContentType(fake(1, 'audio/webm;codecs=opus'), 'audio')).toBe(
            'audio/webm;codecs=opus'
        );
        expect(uploadContentType(fake(1, 'video/webm'), 'audio')).toBe('video/webm');
        expect(uploadContentType(fake(1, 'image/png'), 'image')).toBe('image/png');
    });
    it('defaults a blank or wrong type', () => {
        expect(uploadContentType(fake(1, ''), 'audio')).toBe('audio/webm');
        expect(uploadContentType(fake(1, 'application/octet-stream'), 'image')).toBe('image/jpeg');
    });
});

describe('uploadErrorMessage', () => {
    it('maps storage/unauthorized', () => {
        expect(uploadErrorMessage({ code: 'storage/unauthorized' })).toMatch(/too large/);
    });
    it('returns null for other errors', () => {
        expect(uploadErrorMessage(new Error('x'))).toBeNull();
        expect(uploadErrorMessage(null)).toBeNull();
    });
});

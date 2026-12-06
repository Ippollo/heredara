import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    getCachedImageUrl,
    removeCachedImage,
    clearAllCachedImages,
    getCacheSize,
} from '../../hooks/useImageCache';

describe('useImageCache', () => {
    let counter = 0;
    let revoke: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        counter = 0;
        revoke = vi.fn();
        (URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(
            () => `blob:test-${counter++}`
        );
        (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = revoke;
        clearAllCachedImages();
        revoke.mockClear();
    });

    afterEach(() => {
        clearAllCachedImages();
    });

    it('does not revoke URLs handed out earlier when more than 50 images are cached', () => {
        const urls: string[] = [];
        for (let i = 0; i < 120; i++) {
            urls.push(getCachedImageUrl(`e${i}`, 'art', new Blob(['x'])) as string);
        }
        expect(getCacheSize()).toBeLessThanOrEqual(51);
        expect(revoke).not.toHaveBeenCalled();
        expect(urls[0]).toBe('blob:test-0');
    });

    it('still revokes on removeCachedImage and clearAllCachedImages', () => {
        const url = getCachedImageUrl('a', 'art', new Blob(['x'])) as string;
        getCachedImageUrl('b', 'snapshot', new Blob(['y']));
        removeCachedImage('a', 'art');
        expect(revoke).toHaveBeenCalledWith(url);
        expect(getCachedImageUrl('a', 'art')).toBeNull();

        clearAllCachedImages();
        expect(revoke).toHaveBeenCalledTimes(2);
        expect(getCacheSize()).toBe(0);
    });
});

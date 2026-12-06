import { describe, it, expect, vi, afterEach } from 'vitest';
import { makeThumbnail, THUMBNAIL_WIDTH } from '../../services/utils/thumbnail';

const source = new Blob(['img'], { type: 'image/png' });

const stubOffscreen = (width: number, height: number) => {
    const close = vi.fn();
    const sizes: number[][] = [];
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width, height, close }));
    vi.stubGlobal(
        'OffscreenCanvas',
        class {
            constructor(w: number, h: number) {
                sizes.push([w, h]);
            }
            getContext() {
                return { drawImage: vi.fn() };
            }
            async convertToBlob(opts: { type: string; quality: number }) {
                return new Blob(['jpeg'], { type: opts.type });
            }
        }
    );
    return { close, sizes };
};

describe('makeThumbnail', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('scales a wide image to 400px wide, keeping the aspect ratio', async () => {
        const { sizes, close } = stubOffscreen(2000, 1000);
        const result = await makeThumbnail(source);
        expect(result?.type).toBe('image/jpeg');
        expect(sizes).toEqual([[THUMBNAIL_WIDTH, 200]]);
        expect(close).toHaveBeenCalled();
    });

    it('does not enlarge a small image', async () => {
        const { sizes } = stubOffscreen(300, 150);
        await makeThumbnail(source);
        expect(sizes).toEqual([[300, 150]]);
    });

    it('returns null when the image cannot be decoded', async () => {
        vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('bad')));
        expect(await makeThumbnail(source)).toBeNull();
    });

    it('returns null when createImageBitmap is missing', async () => {
        vi.stubGlobal('createImageBitmap', undefined);
        expect(await makeThumbnail(source)).toBeNull();
    });

    it('returns null when there is no canvas context', async () => {
        vi.stubGlobal(
            'createImageBitmap',
            vi.fn().mockResolvedValue({ width: 10, height: 10, close: vi.fn() })
        );
        vi.stubGlobal(
            'OffscreenCanvas',
            class {
                getContext(): null {
                    return null;
                }
            }
        );
        expect(await makeThumbnail(source)).toBeNull();
    });
});

/** Width of a gallery thumbnail in pixels (images narrower than this are not enlarged). */
export const THUMBNAIL_WIDTH = 400;
const THUMBNAIL_QUALITY = 0.8;
const THUMBNAIL_TYPE = 'image/jpeg';

/**
 * Makes a JPEG thumbnail (about 400px wide, quality 0.8) from an image blob.
 * Returns null when anything fails (no decoder, no canvas, a corrupt image): a missing
 * thumbnail must never block a save.
 */
export const makeThumbnail = async (source: Blob): Promise<Blob | null> => {
    let bitmap: ImageBitmap | undefined;
    try {
        if (typeof createImageBitmap !== 'function') return null;
        bitmap = await createImageBitmap(source);
        if (!bitmap.width || !bitmap.height) return null;

        const width = Math.min(THUMBNAIL_WIDTH, bitmap.width);
        const height = Math.max(1, Math.round((bitmap.height * width) / bitmap.width));

        let result: Blob | null;
        if (typeof OffscreenCanvas !== 'undefined') {
            const canvas = new OffscreenCanvas(width, height);
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            ctx.drawImage(bitmap, 0, 0, width, height);
            result = await canvas.convertToBlob({
                type: THUMBNAIL_TYPE,
                quality: THUMBNAIL_QUALITY,
            });
        } else {
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            ctx.drawImage(bitmap, 0, 0, width, height);
            result = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob(resolve, THUMBNAIL_TYPE, THUMBNAIL_QUALITY)
            );
        }
        return result && result.size > 0 ? result : null;
    } catch {
        return null;
    } finally {
        try {
            bitmap?.close();
        } catch {
            // Nothing to release.
        }
    }
};

/**
 * Upload size and type limits. These mirror storage.rules: keep the two in step.
 */

export const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

export type UploadKind = 'audio' | 'image';

const LIMITS: Record<UploadKind, number> = {
    audio: MAX_AUDIO_BYTES,
    image: MAX_IMAGE_BYTES,
};

/** Storage rules accept audio/* for audio, plus these (some browsers label audio-only output as video). */
const AUDIO_TYPE = /^(audio\/.+|video\/(webm|mp4|ogg))/i;
const IMAGE_TYPE = /^image\/.+/i;

/** "That file is too large (max 100 MB)." */
export const tooLargeMessage = (kind: UploadKind): string =>
    `That file is too large (max ${LIMITS[kind] / (1024 * 1024)} MB).`;

/** The in-app message when a chosen file is over the limit, or null when it is fine. */
export const checkUploadSize = (blob: Blob, kind: UploadKind): string | null =>
    blob.size > LIMITS[kind] - 1 ? tooLargeMessage(kind) : null;

/**
 * The contentType to send with an upload, so the Storage rule can check it. Keeps the
 * blob's own type when the rule would accept it; a blank or odd type gets a safe default.
 */
export const uploadContentType = (blob: Blob, kind: UploadKind): string => {
    const type = blob.type || '';
    if (kind === 'audio') return AUDIO_TYPE.test(type) ? type : 'audio/webm';
    return IMAGE_TYPE.test(type) ? type : 'image/jpeg';
};

/** A readable message for a Storage permission error, or null for any other error. */
export const uploadErrorMessage = (error: unknown): string | null => {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'storage/unauthorized') {
        return "That file couldn't be saved. It may be too large or not a supported type.";
    }
    return null;
};

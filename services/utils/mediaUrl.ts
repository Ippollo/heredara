/**
 * Media URL helpers.
 *
 * The app's CSP allows `blob:` but not `data:` in `media-src`, so media that arrives
 * as a base64 `data:` URL must be turned into an object URL before an <audio>
 * element can play it. (The portal now sends audio as a signed https URL, which
 * passes through unchanged.)
 */

/**
 * Convert a base64 `data:` URL to a `blob:` object URL. Any other URL is returned
 * unchanged with `revoke` a no-op. Call `revoke` when the media is no longer needed.
 */
export function toObjectUrlIfData(url: string): { url: string; revoke: () => void } {
    const match = /^data:([^;,]*)(;[^,]*)?;base64,([A-Za-z0-9+/=]*)$/.exec(url);
    if (!match) return { url, revoke: () => {} };

    const mimeType = match[1] || 'application/octet-stream';
    const binary = atob(match[3]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
    return { url: objectUrl, revoke: () => URL.revokeObjectURL(objectUrl) };
}

/**
 * Tests for toObjectUrlIfData (legacy-portal audio: data: → blob: for the CSP)
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { toObjectUrlIfData } from '../../services/utils';

describe('toObjectUrlIfData', () => {
    const created: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
        created.push(blob);
        return `blob:http://localhost/${created.length}`;
    });
    const revokeObjectURL = vi.fn();

    afterEach(() => {
        created.length = 0;
        createObjectURL.mockClear();
        revokeObjectURL.mockClear();
        vi.unstubAllGlobals();
    });

    function stubUrl() {
        vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
    }

    it('turns a base64 data: URL into a blob: URL with the same bytes and type', async () => {
        stubUrl();
        const bytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0xff]);
        const b64 = btoa(String.fromCharCode(...bytes));

        const result = toObjectUrlIfData(`data:audio/webm;base64,${b64}`);

        expect(result.url).toBe('blob:http://localhost/1');
        expect(created[0].type).toBe('audio/webm');
        // jsdom's Blob has no arrayBuffer(); read it with FileReader.
        const buffer = await new Promise<ArrayBuffer>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as ArrayBuffer);
            reader.readAsArrayBuffer(created[0]);
        });
        const roundTrip = new Uint8Array(buffer);
        expect(Array.from(roundTrip)).toEqual(Array.from(bytes));

        result.revoke();
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/1');
    });

    it('keeps the base MIME type when the data: URL has parameters', () => {
        stubUrl();
        toObjectUrlIfData('data:audio/webm;codecs=opus;base64,AAAA');
        expect(created[0].type).toBe('audio/webm');
    });

    it('leaves https: and blob: URLs alone', () => {
        stubUrl();
        for (const url of ['https://storage.googleapis.com/x?sig=1', 'blob:http://localhost/9']) {
            const result = toObjectUrlIfData(url);
            expect(result.url).toBe(url);
            result.revoke();
        }
        expect(createObjectURL).not.toHaveBeenCalled();
        expect(revokeObjectURL).not.toHaveBeenCalled();
    });
});

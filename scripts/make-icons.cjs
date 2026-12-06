// Renders the placeholder PWA icons (brand-coloured square, white microphone).
// Node built-ins only. Run: node scripts/make-icons.cjs
// Replace public/icons/* (and public/favicon.svg) with real artwork when a logo exists.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BRAND = [0x72, 0x55, 0x48]; // --brand-700
const WHITE = [255, 255, 255];

// Signed distance helpers, unit square coordinates.
const sdRoundRect = (x, y, cx, cy, hw, hh, r) => {
    const qx = Math.abs(x - cx) - (hw - r);
    const qy = Math.abs(y - cy) - (hh - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};

// Microphone glyph, centred on (0.5, 0.5) before scaling.
const inMic = (x, y) => {
    if (sdRoundRect(x, y, 0.5, 0.4, 0.09, 0.14, 0.09) <= 0) return true; // capsule
    const d = Math.hypot(x - 0.5, y - 0.4);
    if (y >= 0.4 && d >= 0.15 && d <= 0.18) return true; // cradle arc
    if (x >= 0.485 && x <= 0.515 && y >= 0.58 && y <= 0.66) return true; // stem
    return sdRoundRect(x, y, 0.5, 0.67, 0.1, 0.015, 0.015) <= 0; // base
};

function render(size, { glyphScale, rounded }) {
    const SS = 3;
    const raw = Buffer.alloc((size * 4 + 1) * size);
    for (let py = 0; py < size; py++) {
        raw[py * (size * 4 + 1)] = 0; // filter: none
        for (let px = 0; px < size; px++) {
            let r = 0,
                g = 0,
                b = 0,
                a = 0;
            for (let sy = 0; sy < SS; sy++) {
                for (let sx = 0; sx < SS; sx++) {
                    const x = (px + (sx + 0.5) / SS) / size;
                    const y = (py + (sy + 0.5) / SS) / size;
                    if (rounded && sdRoundRect(x, y, 0.5, 0.5, 0.5, 0.5, 0.22) > 0) continue;
                    const gx = (x - 0.5) / glyphScale + 0.5;
                    const gy = (y - 0.5) / glyphScale + 0.5;
                    const c = inMic(gx, gy + 0.03) ? WHITE : BRAND;
                    r += c[0];
                    g += c[1];
                    b += c[2];
                    a += 255;
                }
            }
            const n = SS * SS;
            const o = py * (size * 4 + 1) + 1 + px * 4;
            const cov = a / 255; // covered sub-samples
            raw[o] = cov ? Math.round(r / cov) : 0;
            raw[o + 1] = cov ? Math.round(g / cov) : 0;
            raw[o + 2] = cov ? Math.round(b / cov) : 0;
            raw[o + 3] = Math.round((cov / n) * 255);
        }
    }
    return raw;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
};
const png = (size, opts) => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(render(size, opts), { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
};

const outDir = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });
const targets = [
    ['icon-192.png', 192, { glyphScale: 1.15, rounded: true }],
    ['icon-512.png', 512, { glyphScale: 1.15, rounded: true }],
    // Maskable: full bleed, glyph kept inside the central 80% safe zone.
    ['icon-maskable-512.png', 512, { glyphScale: 0.8, rounded: false }],
    // iOS rounds the corners itself, so it wants an opaque square.
    ['apple-touch-icon.png', 180, { glyphScale: 1.0, rounded: false }],
];
for (const [name, size, opts] of targets) {
    fs.writeFileSync(path.join(outDir, name), png(size, opts));
    console.log('wrote', name);
}

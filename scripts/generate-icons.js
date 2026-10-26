#!/usr/bin/env node
"use strict";

// Renders the app icons (PWA manifest + iOS apple-touch-icon) from the same
// geometry as components/common/BrandMark.vue, without any image dependency.
// Usage: node scripts/generate-icons.js

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const OUT_DIR = path.resolve(__dirname, "../public/icons");
const TOP = [0xf3, 0x80, 0x20];
const BOTTOM = [0xf6, 0x8c, 0x22];

// BrandMark glyph in a 24-unit box: two stroked rounded squares.
const GLYPH = [
  { cx: 12, cy: 12, half: 9, radius: 6, stroke: 1.8 },
  { cx: 12, cy: 12, half: 3.5, radius: 2.6, stroke: 1.8 }
];

function roundedRectDistance(px, py, rect) {
  const qx = Math.abs(px - rect.cx) - rect.half + rect.radius;
  const qy = Math.abs(py - rect.cy) - rect.half + rect.radius;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - rect.radius;
}

function renderIcon(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const glyphSize = size * 0.53;
  const unit = glyphSize / 24;
  const origin = (size - glyphSize) / 2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const t = (x + y) / (2 * size);
      let r = TOP[0] + (BOTTOM[0] - TOP[0]) * t;
      let g = TOP[1] + (BOTTOM[1] - TOP[1]) * t;
      let b = TOP[2] + (BOTTOM[2] - TOP[2]) * t;

      const gx = (x + 0.5 - origin) / unit;
      const gy = (y + 0.5 - origin) / unit;
      let coverage = 0;
      for (const rect of GLYPH) {
        const distance = (Math.abs(roundedRectDistance(gx, gy, rect)) - rect.stroke / 2) * unit;
        coverage = Math.max(coverage, Math.min(1, Math.max(0, 0.5 - distance)));
      }
      r += (255 - r) * coverage;
      g += (255 - g) * coverage;
      b += (255 - b) * coverage;

      const offset = (y * size + x) * 4;
      pixels[offset] = Math.round(r);
      pixels[offset + 1] = Math.round(g);
      pixels[offset + 2] = Math.round(b);
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    rows[y * (size * 4 + 1)] = 0;
    pixels.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f38020"/><stop offset="1" stop-color="#f68c22"/></linearGradient></defs>
  <rect width="64" height="64" rx="16" fill="url(#g)"/>
  <g transform="translate(15.04 15.04) scale(1.413)" fill="none" stroke="#fff" stroke-width="1.8">
    <rect x="3" y="3" width="18" height="18" rx="6"/>
    <rect x="8.5" y="8.5" width="7" height="7" rx="2.6"/>
  </g>
</svg>
`;

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const [name, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]]) {
  fs.writeFileSync(path.join(OUT_DIR, name), encodePng(size, renderIcon(size)));
}
fs.writeFileSync(path.join(OUT_DIR, "icon.svg"), SVG);
console.log(`Icons written to ${path.relative(process.cwd(), OUT_DIR)}`);

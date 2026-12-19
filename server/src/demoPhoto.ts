// Tiny PNG generator for demo before/after photos (no image libraries needed).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { UPLOAD_DIR } from './db.js';

function crc32(buf: Buffer) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** A 480×320 picture of a solar panel array – dusty (`dirty`) or clean. */
export function panelPng(dirty: boolean, seed: number) {
  const W = 480, H = 320;
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const raw = Buffer.alloc((W * 3 + 1) * H);
  const spots = Array.from({ length: dirty ? 60 : 0 }, () => [rnd() * W, rnd() * H, 8 + rnd() * 40]);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      let r: number, g: number, b: number;
      const sky = y < 60;
      if (sky) { r = 135; g = 190 + (y / 3); b = 235; }
      else {
        const px = (x - 30) % 70, py = (y - 70) % 45;
        const inPanel = x > 30 && x < 450 && y > 70 && y < 300;
        const grid = px < 3 || py < 3;
        if (!inPanel) { r = 190; g = 170; b = 140; }
        else if (grid) { r = 220; g = 225; b = 230; }
        else {
          const shine = Math.max(0, 1 - Math.abs((x + y) % 160 - 80) / 80) * 40;
          r = 20 + shine; g = 50 + shine; b = 120 + shine;
          if (dirty) {
            let dust = 0.45;
            for (const [sx, sy, sr] of spots) { const d = Math.hypot(x - sx, y - sy); if (d < sr) dust += 0.4 * (1 - d / sr); }
            dust = Math.min(0.92, dust + rnd() * 0.08);
            r = r * (1 - dust) + 170 * dust; g = g * (1 - dust) + 140 * dust; b = b * (1 - dust) + 95 * dust;
          }
        }
      }
      const o = y * (W * 3 + 1) + 1 + x * 3;
      raw[o] = Math.min(255, r); raw[o + 1] = Math.min(255, g); raw[o + 2] = Math.min(255, b);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Writes a named demo photo once (used by the seed). */
export function demoPhoto(name: string, dirty: boolean, seed: number) {
  const f = path.join(UPLOAD_DIR, name);
  if (!fs.existsSync(f)) fs.writeFileSync(f, panelPng(dirty, seed));
  return `/files/${name}`;
}

/** Creates a fresh sample photo for the "Sample photo (demo)" button. */
export function newSamplePhoto(dirty: boolean) {
  const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-sample-${dirty ? 'before' : 'after'}.png`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), panelPng(dirty, crypto.randomInt(1, 1_000_000)));
  return `/files/${name}`;
}

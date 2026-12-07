#!/usr/bin/env node
/* Generates launcher icons (no external deps): rounded green tile + white camera. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res');

function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function writePng(file, w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]));
}

const lerp = (a, b, t) => a + (b - a) * t;
const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r || (x >= x0 + r && x <= x1 - r) || (y >= y0 + r && y <= y1 - r);
};

function sample(fx, fy) {
  // fy/fx in 0..1
  // background: rounded square (squircle-ish)
  const tile = inRoundRect(fx, fy, 0.03, 0.03, 0.97, 0.97, 0.22);
  if (!tile) return [0, 0, 0, 0];

  // gradient background
  const t = (fx + fy) / 2;
  let r = lerp(34, 14, t);
  let g = lerp(197, 165, t);
  let b = lerp(94, 233, t);

  // camera body (white)
  const body = inRoundRect(fx, fy, 0.20, 0.33, 0.80, 0.75, 0.09);
  const bump = inRoundRect(fx, fy, 0.36, 0.24, 0.50, 0.34, 0.035);
  if (body || bump) {
    r = 245; g = 250, (b = 247);
  }

  // lens: dark ring then white core, only inside the body
  const dx = fx - 0.5;
  const dy = fy - 0.545;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist < 0.125 && body) {
    r = 12; g = 30; b = 24;
  }
  if (dist < 0.062 && body) {
    r = 245; g = 250; b = 247;
  }

  return [r, g, b, 255];
}

function render(size) {
  const SS = 2;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rs = 0, gs = 0, bs = 0, as = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          const a = c[3] / 255;
          rs += c[0] * a;
          gs += c[1] * a;
          bs += c[2] * a;
          as += a;
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      if (as > 0) {
        buf[i] = Math.round(rs / as);
        buf[i + 1] = Math.round(gs / as);
        buf[i + 2] = Math.round(bs / as);
      }
      buf[i + 3] = Math.round((as / n) * 255);
    }
  }
  return buf;
}

const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
for (const [density, size] of Object.entries(sizes)) {
  const file = path.join(OUT, `mipmap-${density}`, 'ic_launcher.png');
  writePng(file, size, size, render(size));
  console.log('wrote', file);
}

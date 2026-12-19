/**
 * Generates crisp, antialiased vector-style PNG icons (16, 48, 128px)
 * for the Chrome MV3 extension using zero external dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ICONS_DIR = path.resolve(__dirname, '..', 'public', 'icons');

fs.mkdirSync(ICONS_DIR, { recursive: true });

// CRC32 table for PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Signed distance to rounded box centered at origin
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

// Signed distance to a diamond / compass needle rotated by -45deg
function sdCompassNeedle(px, py, len, width) {
  // Rotate by +45 deg so needle points top-right / bottom-left
  const c = Math.SQRT1_2;
  const rx = px * c - py * c;
  const ry = px * c + py * c;
  // Diamond SDF: |rx|/width + |ry|/len <= 1
  const d = (Math.abs(rx) / width + Math.abs(ry) / len) - 1;
  return d * Math.min(width, len) * 0.7;
}

function blendOver(dst, src) {
  const sa = src[3];
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA,
  ];
}

function sampleIcon(nx, ny) {
  // Coordinates in [-1, 1]
  const bgDist = sdRoundedBox(nx, ny, 0.9, 0.9, 0.36);
  if (bgDist > 0.02) {
    return [0, 0, 0, 0];
  }

  // Deep slate-to-indigo background gradient (#0F172A -> #1E293B with cool blue tint)
  const t = Math.max(0, Math.min(1, (nx + ny + 2) / 4));
  let col = [
    15 + t * 17,   // R: 15 -> 32
    23 + t * 29,   // G: 23 -> 52
    42 + t * 54,   // B: 42 -> 96
    1,
  ];

  // Subtle top-left specular highlight
  const glow = Math.max(0, 1 - Math.hypot(nx + 0.45, ny + 0.55) / 1.15);
  col = blendOver(col, [96, 165, 250, glow * 0.22]);

  // Crisp inner border highlight
  const borderDist = Math.abs(bgDist + 0.045);
  if (borderDist < 0.03) {
    col = blendOver(col, [255, 255, 255, 0.16]);
  }

  // Radar outer ring
  const r = Math.hypot(nx, ny);
  const outerRing = Math.abs(r - 0.54);
  if (outerRing < 0.055) {
    col = blendOver(col, [248, 250, 252, 0.92]);
  }

  // Subtle radar inner ring
  const innerRing = Math.abs(r - 0.28);
  if (innerRing < 0.025) {
    col = blendOver(col, [148, 163, 184, 0.45]);
  }

  // Compass needle pointing top-right (radar sweep / precision compass)
  const needleDist = sdCompassNeedle(nx, ny, 0.44, 0.14);
  if (needleDist <= 0) {
    // Upper-right half is bright emerald-cyan; lower-left is pure white
    const isTopRight = (nx - ny) >= 0;
    const needleColor = isTopRight ? [52, 211, 153, 1] : [255, 255, 255, 0.96];
    col = blendOver(col, needleColor);
  }

  // Center pivot dot
  if (r < 0.095) {
    col = blendOver(col, [15, 23, 42, 1]);
  }
  if (r < 0.05) {
    col = blendOver(col, [248, 250, 252, 1]);
  }

  // Top-right radar blip dot (emerald green)
  const blipDist = Math.hypot(nx - 0.44, ny + 0.44);
  if (blipDist < 0.16) {
    col = blendOver(col, [16, 185, 129, 0.35]);
  }
  if (blipDist < 0.1) {
    col = blendOver(col, [52, 211, 153, 1]);
  }

  // Antialiased outer rounded box mask
  const edgeAlpha = bgDist <= -0.02 ? 1 : Math.max(0, Math.min(1, (0.02 - bgDist) / 0.04));
  return [col[0], col[1], col[2], col[3] * edgeAlpha];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 24 ? 6 : 4; // higher supersampling for 16px

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = x + (sx + 0.5) / ss;
          const py = y + (sy + 0.5) / ss;
          const nx = (px / size) * 2 - 1;
          const ny = (py / size) * 2 - 1;
          const [r, g, b, a] = sampleIcon(nx, ny);
          rAcc += r * a;
          gAcc += g * a;
          bAcc += b * a;
          aAcc += a;
        }
      }

      const samples = ss * ss;
      const outA = aAcc / samples;
      const idx = (y * size + x) * 4;
      if (outA > 0.001) {
        rgba[idx] = Math.round(Math.min(255, rAcc / aAcc));
        rgba[idx + 1] = Math.round(Math.min(255, gAcc / aAcc));
        rgba[idx + 2] = Math.round(Math.min(255, bAcc / aAcc));
        rgba[idx + 3] = Math.round(Math.min(255, outA * 255));
      } else {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      }
    }
  }

  return encodePng(size, size, rgba);
}

for (const size of [16, 48, 128]) {
  const outPath = path.join(ICONS_DIR, `icon${size}.png`);
  fs.writeFileSync(outPath, renderIcon(size));
  console.log(`Generated ${outPath}`);
}

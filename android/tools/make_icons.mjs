// 生成安卓启动图标 PNG（纯 Node，无第三方依赖）：node tools/make_icons.mjs
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RES = path.resolve(HERE, '../app/src/main/res');

/* ---------- 最小 PNG 编码器 ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------- 绘制（在 4x 超采样画布上做硬边绘制，最后盒式降采样） ---------- */
function makeCanvas(S) {
  return new Float32Array(S * S * 4); // premultiplied rgba
}
function blend(px, S, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= S || y >= S) return;
  const i = (y * S + x) * 4;
  const ia = 1 - a;
  px[i] = r * a + px[i] * ia;
  px[i + 1] = g * a + px[i + 1] * ia;
  px[i + 2] = b * a + px[i + 2] * ia;
  px[i + 3] = a + px[i + 3] * ia;
}
function fillRoundedRect(px, S, x0, y0, x1, y1, rad, col) {
  const [r, g, b, a] = col;
  const mx = ((x0 + x1) / 2) * S, my = ((y0 + y1) / 2) * S;
  const hw = ((x1 - x0) / 2) * S, hh = ((y1 - y0) / 2) * S, rr = rad * S;
  const X0 = Math.max(0, Math.floor(x0 * S) - 1), X1 = Math.min(S - 1, Math.ceil(x1 * S) + 1);
  const Y0 = Math.max(0, Math.floor(y0 * S) - 1), Y1 = Math.min(S - 1, Math.ceil(y1 * S) + 1);
  for (let y = Y0; y <= Y1; y++) {
    for (let x = X0; x <= X1; x++) {
      const qx = Math.abs(x + 0.5 - mx) - (hw - rr);
      const qy = Math.abs(y + 0.5 - my) - (hh - rr);
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
      if (d <= 0) blend(px, S, x, y, r, g, b, a);
    }
  }
}
function fillCircle(px, S, cx, cy, rad, col) {
  const [r, g, b, a] = col;
  const X0 = Math.max(0, Math.floor((cx - rad) * S) - 1), X1 = Math.min(S - 1, Math.ceil((cx + rad) * S) + 1);
  const Y0 = Math.max(0, Math.floor((cy - rad) * S) - 1), Y1 = Math.min(S - 1, Math.ceil((cy + rad) * S) + 1);
  for (let y = Y0; y <= Y1; y++) {
    for (let x = X0; x <= X1; x++) {
      const dx = x + 0.5 - cx * S, dy = y + 0.5 - cy * S;
      if (dx * dx + dy * dy <= (rad * S) * (rad * S)) blend(px, S, x, y, r, g, b, a);
    }
  }
}
function fillRect(px, S, x0, y0, x1, y1, col) {
  const [r, g, b, a] = col;
  const X0 = Math.max(0, Math.floor(x0 * S)), X1 = Math.min(S - 1, Math.ceil(x1 * S) - 1);
  const Y0 = Math.max(0, Math.floor(y0 * S)), Y1 = Math.min(S - 1, Math.ceil(y1 * S) - 1);
  for (let y = Y0; y <= Y1; y++) {
    for (let x = X0; x <= X1; x++) blend(px, S, x, y, r, g, b, a);
  }
}

function renderIcon(size) {
  const SS = 4;
  const S = size * SS;
  const px = makeCanvas(S);
  // 圆角底板 + 描边
  fillRoundedRect(px, S, 0.02, 0.02, 0.98, 0.98, 0.22, [0x33, 0x36, 0x44, 1]);
  fillRoundedRect(px, S, 0.038, 0.038, 0.962, 0.962, 0.205, [0x19, 0x1b, 0x21, 1]);
  // 六根弦
  const ys = [0.27, 0.362, 0.454, 0.546, 0.638, 0.73];
  const th = [0.034, 0.03, 0.026, 0.022, 0.018, 0.015];
  for (let i = 0; i < 6; i++) {
    fillRect(px, S, 0.165, ys[i] - th[i] / 2, 0.835, ys[i] + th[i] / 2, [0x52, 0x57, 0x6a, 1]);
  }
  // 琥珀色音点（从低音弦到高音弦的一个小旋律）
  const dots = [
    [0.335, 0.27], [0.475, 0.454], [0.62, 0.546], [0.755, 0.73],
  ];
  for (const [cx, cy] of dots) {
    fillCircle(px, S, cx, cy, 0.066, [0xff, 0xb3, 0x47, 1]);
    fillCircle(px, S, cx - 0.018, cy - 0.02, 0.02, [0xff, 0xd9, 0x9a, 0.55]);
  }
  // 降采样
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * S + (x * SS + dx)) * 4;
          r += px[i]; g += px[i + 1]; b += px[i + 2]; a += px[i + 3];
        }
      }
      const n = SS * SS;
      a /= n; r /= n; g /= n; b /= n;
      const o = (y * size + x) * 4;
      if (a > 1e-4) {
        out[o] = Math.round(Math.min(255, r / a));
        out[o + 1] = Math.round(Math.min(255, g / a));
        out[o + 2] = Math.round(Math.min(255, b / a));
        out[o + 3] = Math.round(Math.min(255, a * 255));
      } else {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
      }
    }
  }
  return encodePNG(size, size, out);
}

const targets = [
  ['mipmap-mdpi', 48],
  ['mipmap-hdpi', 72],
  ['mipmap-xhdpi', 96],
  ['mipmap-xxhdpi', 144],
  ['mipmap-xxxhdpi', 192],
];
for (const [dir, size] of targets) {
  const outDir = path.join(RES, dir);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'ic_launcher.png'), renderIcon(size));
  console.log('wrote', dir + '/ic_launcher.png', size + 'px');
}

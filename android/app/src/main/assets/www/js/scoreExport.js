// 谱面导出：alphaTab 分页渲染 (SVG) → 内嵌 Bravura 字体 → canvas → JPEG 页；
// 文本谱 → 排版成页；图片谱 → 多图/长图切片成页。产出都交给 buildMultiPagePdf 拼 PDF。
import { canvasToJpegBytes } from './sheet.js';

let atPromise = null;
function loadAlphaTab() {
  if (!atPromise) atPromise = import('../../vendor/alphatab/alphaTab.min.mjs');
  return atPromise;
}

let fontCssPromise = null;
function getFontCss() {
  if (!fontCssPromise) {
    fontCssPromise = (async () => {
      const buf = await (await fetch('/vendor/alphatab/font/Bravura.woff2')).arrayBuffer();
      const u8 = new Uint8Array(buf);
      let bin = '';
      const CH = 0x8000;
      for (let i = 0; i < u8.length; i += CH) bin += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
      const b64 = btoa(bin);
      return `@font-face{font-family:'alphaTab';src:url(data:font/woff2;base64,${b64}) format('woff2');}`
        + `.at{font-family:'alphaTab';font-style:normal;font-weight:normal;font-variant:normal;text-transform:none;line-height:1;font-size:36px;}`;
    })();
  }
  return fontCssPromise;
}

function svgSurfaceToJpegs(surface, pr, fontCss) {
  const W = Math.max(1, Math.round(pr.width));
  const H = Math.max(1, Math.round(pr.height));
  const svgs = Array.from(surface.querySelectorAll('svg'));
  let inner = '';
  for (const s of svgs) {
    const r = s.getBoundingClientRect();
    const x = Math.round((r.x - pr.x) * 100) / 100;
    const y = Math.round((r.y - pr.y) * 100) / 100;
    inner += `<g transform="translate(${x},${y})">${s.innerHTML}</g>`;
  }
  const full = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">`
    + `<style>${fontCss}</style><rect width="100%" height="100%" fill="#ffffff"/>${inner}</svg>`;
  const blob = new Blob([full], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const PAGE_MAX_H = 1500; // 约 A4 比例（800 宽 × 1500 高），长谱自动切成多页
        const slices = Math.max(1, Math.ceil(H / PAGE_MAX_H));
        const srcPer = H / slices;
        const scale = 2;
        const pages = [];
        for (let s = 0; s < slices; s++) {
          const partH = Math.min(srcPer, H - s * srcPer);
          if (partH < 1) continue;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(W * scale);
          canvas.height = Math.round(partH * scale);
          const g = canvas.getContext('2d');
          g.fillStyle = '#ffffff';
          g.fillRect(0, 0, canvas.width, canvas.height);
          g.drawImage(img, 0, s * srcPer, W, partH, 0, 0, canvas.width, canvas.height);
          pages.push(canvas);
        }
        URL.revokeObjectURL(url);
        const out = new Array(pages.length);
        let pending = pages.length;
        let failed = false;
        pages.forEach((canvas, idx) => {
          canvas.toBlob(async (b) => {
            if (failed) return;
            if (!b) { failed = true; reject(new Error('谱面转图片失败')); return; }
            try {
              out[idx] = { jpegBytes: new Uint8Array(await b.arrayBuffer()), w: canvas.width, h: canvas.height };
              pending--;
              if (pending === 0) resolve(out);
            } catch (e) { failed = true; reject(e); }
          }, 'image/jpeg', 0.92);
        });
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('谱面 SVG 转图片失败')); };
    img.src = url;
  });
}

/**
 * 把 alphaTex 文本 或 Guitar Pro / MusicXML 字节 渲染成按页排列的 JPEG 页（分页模式）。
 * 返回 [{ jpegBytes, w, h }]。
 */
export async function exportScoreToJpegPages({ tex, bytes, staveProfile = 'tab', scale = 1.0 } = {}) {
  const at = await loadAlphaTab();
  const fontCss = await getFontCss();
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;left:-99999px;top:0;width:800px;background:#ffffff;';
  document.body.appendChild(holder);
  let api = null;
  try {
    api = new at.AlphaTabApi(holder, {
      core: { fontDirectory: '/vendor/alphatab/font/', enableLazyLoading: false },
      display: { layoutMode: 'page', staveProfile, scale },
      player: { enablePlayer: false },
    });
    let errMsg = '';
    api.error.on((e) => { errMsg = String((e && e.message) || e); });
    const rendered = new Promise((resolve) => {
      let settled = false;
      const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
      api.renderFinished.on(() => finish('ok'));
      setTimeout(() => finish('timeout'), 15000);
    });
    if (tex) api.tex(tex);
    else if (bytes) api.load(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    else throw new Error('没有可导出的谱面');
    const st = await rendered;
    await new Promise((r) => setTimeout(r, 450));
    if (errMsg) throw new Error('谱面解析失败：' + errMsg);
    const surfaces = Array.from(holder.querySelectorAll('.at-surface'));
    if (!surfaces.length) throw new Error(st === 'timeout' ? '谱面渲染超时' : '没有渲染出谱面页');
    const pages = [];
    for (const s of surfaces) {
      const pr = s.getBoundingClientRect();
      if (pr.width < 10 || pr.height < 10) continue;
      pages.push(...await svgSurfaceToJpegs(s, pr, fontCss));
    }
    if (!pages.length) throw new Error('谱面页为空');
    return pages;
  } finally {
    try { if (api) api.destroy(); } catch (e) { /* ignore */ }
    try { holder.remove(); } catch (e) { /* ignore */ }
  }
}

/** 纯文本谱 → 分页排版 → JPEG 页（A4 比例 1240×1754） */
export async function exportTextToJpegPages(text, opts = {}) {
  const title = opts.title || '';
  const W = 1240;
  const H = 1754;
  const margin = 64;
  const lineH = 34;
  const fontSize = 22;
  const fontFamily = 'Consolas, Menlo, "Courier New", "Microsoft YaHei", monospace';
  const g0 = document.createElement('canvas').getContext('2d');
  g0.font = `${fontSize}px ${fontFamily}`;
  const maxW = W - margin * 2;
  const rawLines = String(text || '').replace(/\r/g, '').split('\n');
  const lines = [];
  for (const ln of rawLines) {
    if (!ln) { lines.push(''); continue; }
    let cur = '';
    for (const ch of ln) {
      if (cur && g0.measureText(cur + ch).width > maxW) { lines.push(cur); cur = ch; } else cur += ch;
    }
    lines.push(cur);
  }
  const topPad = title ? 120 : 64;
  const bottomPad = 76;
  const perPage = Math.max(1, Math.floor((H - topPad - bottomPad) / lineH));
  const totalPages = Math.max(1, Math.ceil(lines.length / perPage));
  const pages = [];
  for (let p = 0; p < totalPages; p++) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fbf8f0';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#1c1a16';
    g.textBaseline = 'alphabetic';
    if (title) {
      g.font = 'bold 40px "Microsoft YaHei", "Segoe UI", sans-serif';
      g.textAlign = 'center';
      g.fillText(title, W / 2, 76, W - 120);
      g.strokeStyle = 'rgba(28,26,22,0.3)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(margin, 96);
      g.lineTo(W - margin, 96);
      g.stroke();
    }
    g.textAlign = 'left';
    g.font = `${fontSize}px ${fontFamily}`;
    const slice = lines.slice(p * perPage, (p + 1) * perPage);
    slice.forEach((ln, i) => g.fillText(ln, margin, topPad + i * lineH));
    g.fillStyle = '#6b6659';
    g.font = '16px "Microsoft YaHei", "Segoe UI", sans-serif';
    g.textAlign = 'center';
    g.fillText(`第 ${p + 1} / ${totalPages} 页 · FretLab`, W / 2, H - 34);
    const jpegBytes = await canvasToJpegBytes(canvas);
    pages.push({ jpegBytes, w: W, h: H });
  }
  return pages;
}

/** 图片谱 URL 列表（经 /api/image 代理）→ JPEG 页（长图自动按页切片） */
export async function exportImagesToJpegPages(urls) {
  const W = 1240;
  const margin = 40;
  const sliceH = 1600;
  const pages = [];
  for (const url of urls || []) {
    let img;
    let objUrl = '';
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      objUrl = URL.createObjectURL(blob);
      img = new Image();
      img.src = objUrl;
      await img.decode();
    } catch (e) {
      try { if (objUrl) URL.revokeObjectURL(objUrl); } catch (e2) { /* ignore */ }
      continue;
    }
    const nw = img.naturalWidth || 1;
    const nh = img.naturalHeight || 1;
    const dw = Math.min(W - margin * 2, nw);
    const dh = Math.max(1, Math.round(nh * (dw / nw)));
    const slices = Math.max(1, Math.ceil(dh / sliceH));
    const srcPerSlice = nh / slices;
    for (let s = 0; s < slices; s++) {
      const partH = Math.min(sliceH, dh - s * sliceH);
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = partH + margin * 2;
      const g = canvas.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(
        img,
        0, s * srcPerSlice, nw, srcPerSlice,
        Math.round((W - dw) / 2), margin, dw, partH,
      );
      const jpegBytes = await canvasToJpegBytes(canvas);
      pages.push({ jpegBytes, w: canvas.width, h: canvas.height });
    }
    try { URL.revokeObjectURL(objUrl); } catch (e) { /* ignore */ }
  }
  if (!pages.length) throw new Error('没有可转换的图片（可能图源加载失败）');
  return pages;
}

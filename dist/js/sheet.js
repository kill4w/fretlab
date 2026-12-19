// 乐谱图：把六线谱数据（音符 + 和弦）直接画到 canvas；并导出 PNG / PDF（PDF 内嵌 JPEG 谱面）
// 纯 canvas 绘制，不依赖 alphaTab 的 DOM，Android WebView 与桌面浏览器都可用。

const PAPER = '#fbf8f0';
const INK = '#1c1a16';
const MUTED = '#6b6659';
const ACCENT = '#b45309';

function font(size, weight, mono) {
  return `${weight || ''} ${size}px ${mono ? 'Consolas, Menlo, "Courier New", monospace' : '"Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif'}`;
}

/**
 * 画一张六线谱乐谱图。
 * opts: { title, subtitle, bpm, keyName, beatsPerBar=4, chords: string[]|null, notes: [{beat, string, fret, bend?}] }
 *   beat: 从 0 开始的拍号（0 = 第一小节第一拍），string: 0 低音 E ~ 5 高音 e
 * 返回 HTMLCanvasElement。
 */
export function renderSheetCanvas(opts = {}) {
  const title = opts.title || '乐谱';
  const subtitle = opts.subtitle || '';
  const bpm = opts.bpm || 96;
  const keyName = opts.keyName || '';
  const beatsPerBar = opts.beatsPerBar || 4;
  const chords = opts.chords || null;
  const notes = (opts.notes || []).filter((n) => Number.isFinite(n.beat) && Number.isFinite(n.fret) && n.string >= 0 && n.string <= 5);

  const maxBeat = notes.reduce((m, n) => Math.max(m, n.beat), 0);
  const totalBars = Math.max(chords ? chords.length : 0, Math.floor(maxBeat / beatsPerBar) + 1, 1);
  const barsPerRow = 2;
  const rows = Math.ceil(totalBars / barsPerRow);

  const W = 1240;
  const marginX = 56;
  const gapX = 30;
  const headH = 158;
  const rowH = 150;
  const footH = 54;
  const H = headH + rows * rowH + footH;
  const barW = (W - marginX * 2 - gapX * (barsPerRow - 1)) / barsPerRow;
  const STRGAP = 15;
  const tabH = 5 * STRGAP;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');

  // 纸张底色 + 细边
  g.fillStyle = PAPER;
  g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(28,26,22,0.18)';
  g.lineWidth = 2;
  g.strokeRect(14, 14, W - 28, H - 28);

  // 标题区
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.fillStyle = INK;
  g.font = font(46, 'bold');
  g.fillText(title, W / 2, 76, W - 140);
  g.font = font(20);
  g.fillStyle = MUTED;
  const meta = [subtitle, keyName, `♩= ${bpm}`, `${beatsPerBar}/4 拍`].filter(Boolean).join('   ·   ');
  g.fillText(meta, W / 2, 116, W - 140);
  g.strokeStyle = 'rgba(28,26,22,0.35)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(marginX, 134);
  g.lineTo(W - marginX, 134);
  g.stroke();

  for (let r = 0; r < rows; r++) {
    const top = headH + r * rowH + 46; // 高音 e 弦 y
    const bottom = top + tabH;
    for (let b = 0; b < barsPerRow; b++) {
      const barIdx = r * barsPerRow + b;
      if (barIdx >= totalBars) break;
      const x0 = marginX + b * (barW + gapX);
      const x1 = x0 + barW;

      // 小节号
      g.fillStyle = MUTED;
      g.font = font(15, 'bold', true);
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      g.fillText(String(barIdx + 1), x0, top - 30);

      // 和弦名（小节左上）
      if (chords && chords[barIdx]) {
        g.fillStyle = ACCENT;
        g.font = font(23, 'bold', true);
        g.fillText(String(chords[barIdx]), x0 + 26, top - 24);
      }

      // 拍位浅导引线
      g.strokeStyle = 'rgba(28,26,22,0.08)';
      g.lineWidth = 1;
      for (let k = 1; k < beatsPerBar; k++) {
        const x = x0 + (k / beatsPerBar) * barW;
        g.beginPath();
        g.moveTo(x, top - 10);
        g.lineTo(x, bottom + 10);
        g.stroke();
      }

      // 六条弦线（高音 e 在上）
      for (let s = 0; s < 6; s++) {
        const y = top + (5 - s) * STRGAP;
        g.strokeStyle = `rgba(40,36,28,${(0.82 - s * 0.06).toFixed(2)})`;
        g.lineWidth = 1 + s * 0.3;
        g.beginPath();
        g.moveTo(x0, y);
        g.lineTo(x1, y);
        g.stroke();
      }

      // 小节线
      g.strokeStyle = '#2a251c';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x0, top);
      g.lineTo(x0, bottom);
      g.stroke();
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(x1, top);
      g.lineTo(x1, bottom);
      g.stroke();

      // 音符
      const padL = 38;
      const usable = barW - padL - 24;
      const barNotes = notes
        .filter((n) => Math.floor(n.beat / beatsPerBar) === barIdx)
        .sort((a, b) => a.beat - b.beat || a.string - b.string);
      // 同一时刻不同弦错开 1px 以内即可；按 (beat, string) 定位
      for (const n of barNotes) {
        const beatInBar = n.beat - barIdx * beatsPerBar;
        const x = x0 + padL + (Math.max(0, Math.min(beatsPerBar, beatInBar)) / beatsPerBar) * usable;
        const y = top + (5 - n.string) * STRGAP;
        const label = String(n.fret) + (n.bend ? 'b' + n.bend : '');
        g.font = font(19, 'bold', true);
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const tw = g.measureText(label).width + 8;
        // 擦掉弦线的白底，再写品位数字
        g.fillStyle = PAPER;
        g.fillRect(x - tw / 2, y - 9, tw, 18);
        g.fillStyle = INK;
        g.fillText(label, x, y + 1);
        // 弦上小彩点表示起拍（放在谱表下方）
        // 位置按拍细化：整拍=实心圆，半拍=空心圆
        const offBeat = Math.abs(beatInBar - Math.round(beatInBar)) > 0.01;
        g.beginPath();
        g.arc(x, bottom + 18, offBeat ? 4.6 : 3.4, 0, Math.PI * 2);
        if (offBeat) {
          g.strokeStyle = ACCENT;
          g.lineWidth = 1.6;
          g.stroke();
        } else {
          g.fillStyle = ACCENT;
          g.fill();
        }
      }
    }
    // 行首“TAB”竖标
    g.save();
    g.translate(24, top + tabH / 2);
    g.rotate(-Math.PI / 2);
    g.fillStyle = MUTED;
    g.font = font(13, 'bold', true);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('TAB', 0, 0);
    g.restore();
  }

  // 页脚
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.fillStyle = MUTED;
  g.font = font(16);
  g.fillText('FretLab 自动扒谱草稿 · 逐音识别结果仅供参考，可按实际听感微调', W / 2, H - 30);

  return canvas;
}

function canvasToBytes(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error('canvas.toBlob 失败')); return; }
      blob.arrayBuffer().then((ab) => resolve(new Uint8Array(ab)), reject);
    }, type, quality);
  });
}

export function canvasToPngBytes(canvas) {
  return canvasToBytes(canvas, 'image/png');
}

export function canvasToJpegBytes(canvas) {
  return canvasToBytes(canvas, 'image/jpeg', 0.92);
}

/**
 * 把若干张 JPEG 页面包成多页 PDF（每页宽 595.28pt，按图比例定高）。
 * pages: [{ jpegBytes, w, h }]
 */
export function buildMultiPagePdf(pages) {
  const list = (pages || []).filter((p) => p && p.jpegBytes && p.jpegBytes.length);
  if (!list.length) throw new Error('没有可导出的页面');
  const pageW = 595.28;
  const enc = new TextEncoder();
  const parts = [];
  let len = 0;
  const push = (u8) => { parts.push(u8); len += u8.length; };
  const pushStr = (s) => push(enc.encode(s));
  pushStr('%PDF-1.4\n');
  const totalObjs = 2 + list.length * 3;
  const offsets = new Array(totalObjs + 1).fill(0);
  const startObj = (n) => { offsets[n] = len; pushStr(`${n} 0 obj\n`); };
  const endObj = () => pushStr('\nendobj\n');

  startObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();
  const kids = list.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  startObj(2);
  pushStr(`<< /Type /Pages /Kids [${kids}] /Count ${list.length} >>`);
  endObj();
  list.forEach((p, i) => {
    const pageObj = 3 + i * 3;
    const imgObj = 4 + i * 3;
    const contObj = 5 + i * 3;
    const pageH = Math.round(pageW * (p.h / p.w) * 100) / 100;
    startObj(pageObj);
    pushStr(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ${contObj} 0 R >>`);
    endObj();
    startObj(imgObj);
    pushStr(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`);
    push(p.jpegBytes);
    pushStr('\nendstream');
    endObj();
    const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
    startObj(contObj);
    pushStr(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    endObj();
  });

  const xrefPos = len;
  let xref = `xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= totalObjs; i++) xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  pushStr(xref);
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/**
 * 把一张 JPEG 图片包成单页 PDF（页面宽 595pt，按图比例定高）。
 * 最小 PDF 1.4：Catalog / Pages / Page / Image XObject(DCTDecode) / Contents。
 */
export function buildImagePdf(jpegBytes, imgW, imgH) {
  return buildMultiPagePdf([{ jpegBytes, w: imgW, h: imgH }]);
}

/** 把听写/自动扒出来的音符事件（含 t 秒）量化到拍网格，给乐谱图用 */
export function quantizeNotesToBeats(notes, { bpm, offset = 0, grid = 0.25 }) {
  const spb = 60 / (bpm || 96);
  const out = [];
  for (const n of notes) {
    if (!Number.isFinite(n.t) || !(n.midi >= 0)) continue;
    const raw = (n.t - offset) / spb;
    if (raw < -0.01) continue;
    const beat = Math.max(0, Math.round(raw / grid) * grid);
    out.push({ beat, string: n.string, fret: n.fret, dur: n.dur, midi: n.midi });
  }
  return out;
}

// SVG 指板 & 和弦指法图
import { openMidi, midiToPitchClass, pcName, STRING_NAMES } from './theory.js';
import { esc } from './util.js';

/**
 * 横向指板 SVG：高音 e 在上、低音 E 在下；0 品（空弦）在琴枕左侧。
 * 返回 SVG 字符串；点击代理用 bindFretboardClicks()。
 */
export function fretboardSVG(opts = {}) {
  const {
    frets = 15,
    tuning = 'standard',
    scaleSet = null,
    rootPc = 9,
    showNames = true,
    useSolfege = false,
    compact = false,
  } = opts;
  const W = 1000;
  const H = compact ? 158 : 196;
  const padL = 46;
  const padR = 992;
  const nutX = padL;
  const topY = compact ? 26 : 30;
  const bottomY = H - (compact ? 26 : 30);
  const gapY = (bottomY - topY) / 5;
  const denom = 1 - Math.pow(2, -frets / 12);
  const xOf = (f) => nutX + ((padR - nutX) * (1 - Math.pow(2, -f / 12))) / denom;
  const yOf = (s) => topY + (5 - s) * gapY;

  let out = `<svg viewBox="0 0 ${W} ${H}" class="fb-svg${compact ? ' fb-svg--compact' : ''}" role="img" aria-label="吉他指板（${esc(tuning)} 定弦）">`;

  // 品位标记（3/5/7/9/12/15）
  for (const f of [3, 5, 7, 9, 12, 15]) {
    if (f > frets) continue;
    const cx = (xOf(f - 1) + xOf(f)) / 2;
    const cy = (topY + bottomY) / 2;
    out += `<circle cx="${cx}" cy="${cy}" r="7" class="fb-inlay"/>`;
    if (f === 12) {
      out += `<circle cx="${cx}" cy="${cy - gapY}" r="7" class="fb-inlay"/><circle cx="${cx}" cy="${cy + gapY}" r="7" class="fb-inlay"/>`;
    }
  }

  // 点击区域：空弦 + 各品格
  for (let s = 0; s < 6; s++) {
    out += `<rect class="fb-cell" data-s="${s}" data-f="0" x="${padL - 28}" y="${yOf(s) - gapY / 2 + 2}" width="26" height="${gapY - 4}" rx="4"/>`;
  }
  for (let f = 1; f <= frets; f++) {
    const x1 = xOf(f - 1);
    const x2 = xOf(f);
    for (let s = 0; s < 6; s++) {
      out += `<rect class="fb-cell" data-s="${s}" data-f="${f}" x="${x1}" y="${yOf(s) - gapY / 2 + 2}" width="${x2 - x1}" height="${gapY - 4}" rx="3"/>`;
    }
  }

  // 琴弦（低音弦更粗）
  for (let s = 0; s < 6; s++) {
    out += `<line x1="${nutX}" y1="${yOf(s)}" x2="${padR}" y2="${yOf(s)}" class="fb-string" stroke-width="${(1 + s * 0.32).toFixed(2)}"/>`;
  }
  // 琴枕
  out += `<rect x="${nutX - 5}" y="${topY - 5}" width="6" height="${bottomY - topY + 10}" rx="2" class="fb-nut"/>`;
  // 品丝
  for (let f = 1; f <= frets; f++) {
    out += `<line x1="${xOf(f)}" y1="${topY - 4}" x2="${xOf(f)}" y2="${bottomY + 4}" class="fb-fret"/>`;
  }
  // 品格数字
  for (let f = 1; f <= frets; f++) {
    const cx = (xOf(f - 1) + xOf(f)) / 2;
    out += `<text x="${cx}" y="${H - 6}" class="fb-fretnum" text-anchor="middle">${f}</text>`;
  }
  // 弦名
  for (let s = 0; s < 6; s++) {
    out += `<text x="10" y="${yOf(s) + 4}" class="fb-stringname">${esc(STRING_NAMES[s])}</text>`;
  }

  // 音阶圆点
  if (scaleSet && scaleSet.size) {
    for (let s = 0; s < 6; s++) {
      for (let f = 0; f <= frets; f++) {
        const midi = openMidi(tuning, s) + f;
        const pc = midiToPitchClass(midi);
        if (!scaleSet.has(pc)) continue;
        const isRoot = pc === rootPc;
        const cx = f === 0 ? padL - 15 : (xOf(f - 1) + xOf(f)) / 2;
        const cy = yOf(s);
        const r = compact ? 10 : 11.5;
        out += `<g class="fb-dot${isRoot ? ' is-root' : ''}"><circle cx="${cx}" cy="${cy}" r="${r}"/>`;
        if (showNames) {
          out += `<text x="${cx}" y="${cy + 3.6}" text-anchor="middle" class="fb-dot-label">${esc(pcName(pc, useSolfege))}</text>`;
        }
        out += '</g>';
      }
    }
  }

  out += '</svg>';
  return out;
}

export function bindFretboardClicks(svgEl, handler) {
  if (!svgEl) return;
  svgEl.addEventListener('click', (e) => {
    const cell = e.target.closest('.fb-cell');
    if (!cell) return;
    handler(Number(cell.dataset.s), Number(cell.dataset.f));
  });
}

/** 和弦指法图（竖向：左低音 E → 右高音 e） */
export function chordDiagramSVG(chord) {
  const frets = chord.frets;
  const W = 150;
  const H = 168;
  const left = 28;
  const right = 128;
  const top = 34;
  const bottom = 142;
  const fretCount = 4;
  const sGap = (right - left) / 5;
  const fGap = (bottom - top) / fretCount;
  const positive = frets.filter((f) => f > 0);
  const minFret = positive.length ? Math.min(...positive) : 1;
  const baseFret = minFret > 1 ? minFret : 1;
  const barre = chord.barre || null;

  let out = `<svg viewBox="0 0 ${W} ${H}" class="chord-svg" role="img" aria-label="${esc(chord.name)} 和弦指法图">`;
  for (let i = 0; i <= fretCount; i++) {
    out += `<line x1="${left}" y1="${top + i * fGap}" x2="${right}" y2="${top + i * fGap}" class="cd-fret${i === 0 && baseFret === 1 ? ' cd-nut' : ''}"/>`;
  }
  for (let s = 0; s < 6; s++) {
    const x = left + s * sGap;
    out += `<line x1="${x}" y1="${top}" x2="${x}" y2="${bottom}" class="cd-string"/>`;
  }
  if (baseFret > 1) {
    out += `<text x="${left - 6}" y="${top + fGap * 0.7}" class="cd-fretlabel" text-anchor="end">${baseFret}品</text>`;
  }
  if (barre) {
    const x1 = left + barre.from * sGap - 7;
    const x2 = left + barre.to * sGap + 7;
    const cy = top + (barre.fret - baseFret + 0.5) * fGap;
    out += `<rect x="${x1}" y="${cy - 6}" width="${x2 - x1}" height="12" rx="6" class="cd-barre"/>`;
  }
  for (let s = 0; s < 6; s++) {
    const x = left + s * sGap;
    const f = frets[s];
    if (f === -1) {
      out += `<text x="${x}" y="${top - 12}" text-anchor="middle" class="cd-mute">×</text>`;
    } else if (f === 0) {
      out += `<circle cx="${x}" cy="${top - 16}" r="5" class="cd-open"/>`;
    } else if (barre && f === barre.fret) {
      // 被横按盖住，不重复画点
    } else {
      const cy = top + (f - baseFret + 0.5) * fGap;
      out += `<circle cx="${x}" cy="${cy}" r="6.5" class="cd-dot"/>`;
    }
  }
  out += '</svg>';
  return out;
}

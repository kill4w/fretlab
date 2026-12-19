// 纯 DSP 工具箱（无浏览器依赖，Node 里可直接跑测试）
import { midiToFreq } from './theory.js';

// ---------- 拨弦合成（Karplus-Strong）----------
// 自然衰减：到 sustainTime 秒时约剩 4% 振幅，最后一段用余弦平滑收到 0，避免“咔”一下断掉
export function karplusStrong(freq, sampleRate, duration = 4.0, opts = {}) {
  const total = Math.max(32, Math.floor(sampleRate * duration));
  const out = new Float32Array(total);
  if (!(freq > 20) || freq > sampleRate / 3) return out;
  const n = Math.max(2, Math.round(sampleRate / freq));
  const line = new Float32Array(n);
  const bright = opts.brightness == null ? 0.5 : opts.brightness; // 0 暗 ~ 1 亮
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    prev = prev * (1 - bright) + w * bright;
    line[i] = prev;
  }
  let mean = 0;
  for (let i = 0; i < n; i++) mean += line[i];
  mean /= n;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    line[i] -= mean;
    if (Math.abs(line[i]) > peak) peak = Math.abs(line[i]);
  }
  if (peak > 0) for (let i = 0; i < n; i++) line[i] /= peak;

  const sustainTime = Math.min(duration * 0.85, opts.sustainTime == null ? duration * 0.78 : opts.sustainTime);
  const targetAmp = opts.tailAmp == null ? 0.04 : opts.tailAmp; // sustainTime 时刻剩余振幅（约 -28dB）
  const damping = Math.pow(targetAmp, 1 / (sustainTime * sampleRate));
  let idx = 0;
  for (let i = 0; i < total; i++) {
    const cur = line[idx];
    const next = line[(idx + 1) % n];
    out[i] = cur;
    line[idx] = (cur + next) * 0.5 * damping;
    idx++;
    if (idx === n) idx = 0;
  }

  // 尾部余弦释放（叠加在自然衰减上），保证声音是“渐小到没”，不是陡然掐断
  const releaseS = Math.min(duration * 0.5, Math.max(0.9, duration - sustainTime));
  const releaseStart = Math.max(0, total - Math.floor(releaseS * sampleRate));
  const relLen = Math.max(1, total - releaseStart);
  for (let i = releaseStart; i < total; i++) {
    const x = (i - releaseStart) / relLen;
    out[i] *= 0.5 * (1 + Math.cos(Math.PI * x));
  }
  // 开头 2ms 淡入，防止起音咔哒
  const inLen = Math.min(total, Math.max(1, Math.floor(sampleRate * 0.002)));
  for (let i = 0; i < inLen; i++) out[i] *= i / inLen;

  // 归一化
  let pk = 0;
  for (let i = 0; i < total; i++) if (Math.abs(out[i]) > pk) pk = Math.abs(out[i]);
  if (pk > 0) {
    const g = 0.85 / pk;
    for (let i = 0; i < total; i++) out[i] *= g;
  }
  return out;
}

// ---------- 通用工具 ----------
export function rmsOf(buf, start = 0, end = buf.length) {
  let sum = 0;
  const len = Math.max(1, end - start);
  for (let i = start; i < end; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / len);
}

export function decimate(buf, factor = 2) {
  const n = Math.floor(buf.length / factor);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < factor; k++) s += buf[i * factor + k];
    out[i] = s / factor;
  }
  return out;
}

// ---------- YIN 单音音高检测 ----------
export function detectPitch(buf, sampleRate, opts = {}) {
  const n = buf.length;
  const minFreq = opts.minFreq || 60;
  const maxFreq = opts.maxFreq || 1200;
  const threshold = opts.threshold || 0.15;
  const silenceRms = opts.silenceRms || 0.008;

  let rms = 0;
  for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / n);
  if (rms < silenceRms) return { freq: 0, clarity: 0, rms };

  const maxLag = Math.min(n - 3, Math.floor(sampleRate / minFreq));
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  if (maxLag <= minLag) return { freq: 0, clarity: 0, rms };

  const d = new Float32Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    const limit = n - tau;
    for (let i = 0; i < limit; i++) {
      const diff = buf[i] - buf[i + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }
  const cmnd = new Float32Array(maxLag + 1);
  let running = 0;
  cmnd[0] = 1;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += d[tau];
    cmnd[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }

  let tauEstimate = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmnd[tau] < threshold) {
      while (tau + 1 <= maxLag && cmnd[tau + 1] < cmnd[tau]) tau++;
      tauEstimate = tau;
      break;
    }
  }
  if (tauEstimate === -1) {
    let best = -1;
    let bestVal = Infinity;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmnd[tau] < bestVal) {
        bestVal = cmnd[tau];
        best = tau;
      }
    }
    if (best === -1 || bestVal > 0.35) return { freq: 0, clarity: Math.max(0, 1 - bestVal), rms };
    tauEstimate = best;
  }

  let betterTau = tauEstimate;
  if (tauEstimate > 1 && tauEstimate < maxLag) {
    const s0 = cmnd[tauEstimate - 1];
    const s1 = cmnd[tauEstimate];
    const s2 = cmnd[tauEstimate + 1];
    const denom = s0 - 2 * s1 + s2;
    if (Math.abs(denom) > 1e-9) betterTau = tauEstimate + (0.5 * (s0 - s2)) / denom;
  }
  const freq = sampleRate / betterTau;
  return { freq, clarity: Math.max(0, 1 - cmnd[tauEstimate]), rms };
}

// ---------- FFT ----------
export function fft(re, im) {
  const n = re.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

// ---------- 色度（chroma）与和弦识别 ----------
const PITCH_CLASS_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function addFrameChroma(chroma, frame, sampleRate, fftSize) {
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  for (let i = 0; i < fftSize && i < frame.length; i++) re[i] = frame[i];
  // Hann 窗
  for (let i = 0; i < fftSize; i++) re[i] *= 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  fft(re, im);
  const minBin = Math.max(1, Math.floor((60 / sampleRate) * fftSize));
  const maxBin = Math.min(fftSize / 2 - 1, Math.ceil((1500 / sampleRate) * fftSize));
  for (let bin = minBin; bin <= maxBin; bin++) {
    const mag = Math.hypot(re[bin], im[bin]);
    const freq = (bin * sampleRate) / fftSize;
    const midi = Math.round(69 + 12 * Math.log2(freq / 440));
    const pc = ((midi % 12) + 12) % 12;
    chroma[pc] += mag;
  }
}

export function chromaForRange(samples, sampleRate, startSec, endSec, fftSize = 4096, hop = 2048) {
  const chroma = new Float32Array(12);
  const start = Math.max(0, Math.floor(startSec * sampleRate));
  const end = Math.min(samples.length, Math.floor(endSec * sampleRate));
  for (let pos = start; pos + fftSize <= end; pos += hop) {
    addFrameChroma(chroma, samples.subarray(pos, pos + fftSize), sampleRate, fftSize);
  }
  return chroma;
}

function normalizeVec(v) {
  let norm = 0;
  for (let i = 0; i < v.length; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm);
  const out = new Float32Array(v.length);
  if (norm > 0) for (let i = 0; i < v.length; i++) out[i] = v[i] / norm;
  return out;
}

function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot; // 假设已归一
}

export const CHORD_QUALITIES = ['maj', 'min', '5'];
const QUALITY_INTERVALS = { maj: [0, 4, 7], min: [0, 3, 7], '5': [0, 7] };
const QUALITY_WEIGHTS = { maj: [1.0, 0.86, 0.92], min: [1.0, 0.86, 0.92], '5': [1.0, 0.95] };

export function chordTemplateVector(rootPc, quality) {
  const v = new Float32Array(12);
  const ivs = QUALITY_INTERVALS[quality];
  const ws = QUALITY_WEIGHTS[quality];
  for (let i = 0; i < ivs.length; i++) v[(rootPc + ivs[i]) % 12] = ws[i];
  return normalizeVec(v);
}

const TEMPLATES = [];
for (let root = 0; root < 12; root++) {
  for (const q of CHORD_QUALITIES) {
    TEMPLATES.push({ root, quality: q, vec: chordTemplateVector(root, q) });
  }
}

export function chordNameOf(root, quality) {
  return PITCH_CLASS_NAMES[root] + (quality === 'min' ? 'm' : quality === '5' ? '5' : '');
}

export function matchChord(chromaVec) {
  const c = normalizeVec(chromaVec);
  let energy = 0;
  for (let i = 0; i < 12; i++) energy += chromaVec[i];
  const scored = TEMPLATES.map((t) => ({ root: t.root, quality: t.quality, name: chordNameOf(t.root, t.quality), score: cosine(c, t.vec) }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  return {
    chord: { root: best.root, quality: best.quality },
    name: best.name,
    score: best.score,
    confidence: Math.max(0, Math.min(1, (best.score - 0.62) / 0.3)),
    alternatives: scored.slice(1, 4).map((s) => s.name),
    energy,
  };
}

const KEY_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KEY_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(a, b) {
  let ma = 0, mb = 0;
  for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; }
  ma /= 12; mb /= 12;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  const den = Math.sqrt(da * db);
  return den > 0 ? num / den : 0;
}

export function estimateKey(chromaVec) {
  const majors = [];
  const minors = [];
  for (let root = 0; root < 12; root++) {
    const profM = new Array(12);
    const profm = new Array(12);
    for (let i = 0; i < 12; i++) {
      profM[(root + i) % 12] = KEY_MAJOR[i];
      profm[(root + i) % 12] = KEY_MINOR[i];
    }
    majors.push({ root, score: pearson(chromaVec, profM) });
    minors.push({ root, score: pearson(chromaVec, profm) });
  }
  majors.sort((a, b) => b.score - a.score);
  minors.sort((a, b) => b.score - a.score);
  const topMajor = majors[0];
  const topMinor = minors[0];
  const bestIsMajor = topMajor.score >= topMinor.score;
  const best = bestIsMajor
    ? { root: topMajor.root, mode: 'major', name: PITCH_CLASS_NAMES[topMajor.root] + ' 大调', score: topMajor.score }
    : { root: topMinor.root, mode: 'minor', name: PITCH_CLASS_NAMES[topMinor.root] + ' 小调', score: topMinor.score };
  const relative = bestIsMajor
    ? { root: (topMajor.root + 9) % 12, mode: 'minor', name: PITCH_CLASS_NAMES[(topMajor.root + 9) % 12] + ' 小调', score: topMinor.score }
    : { root: (topMinor.root + 3) % 12, mode: 'major', name: PITCH_CLASS_NAMES[(topMinor.root + 3) % 12] + ' 大调', score: topMajor.score };
  return { best, relative };
}

/**
 * 按小节切分 + 每小节匹配和弦模板，得到“和弦草稿”。
 * bpm 决定小节长度；offsetSec 是第一小节起点（默认 0）。
 */
export function analyzeBars(samples, sampleRate, { bpm = 96, beatsPerBar = 4, offsetSec = 0, chordsPerBar = 1 } = {}) {
  const duration = samples.length / sampleRate;
  const barDur = (60 / bpm) * beatsPerBar;
  const segs = Math.max(1, Math.min(4, Math.round(chordsPerBar) || 1));
  const segDur = barDur / segs;
  const usable = Math.max(0, duration - offsetSec);
  let totalBars = Math.floor(usable / barDur + 0.04);
  if (totalBars < 1 && usable > 0.3) totalBars = 1;
  const bars = [];
  const chromaSum = new Float32Array(12);
  for (let i = 0; i < totalBars * segs; i++) {
    const start = offsetSec + i * segDur;
    const end = start + segDur;
    const chroma = chromaForRange(samples, sampleRate, start, end);
    for (let p = 0; p < 12; p++) chromaSum[p] += chroma[p] / segs;
    const m = matchChord(chroma);
    const silent = m.energy < 0.002 * barDur * 100; // 很安静的小节
    bars.push({
      index: i,
      bar: Math.floor(i / segs),
      seg: i % segs,
      start,
      end,
      chord: silent ? null : m.chord,
      quality: silent ? null : m.chord.quality,
      name: silent ? 'N.C.' : m.name,
      score: m.score,
      confidence: silent ? 0 : m.confidence,
      alternatives: m.alternatives,
    });
  }
  const key = totalBars > 0 ? estimateKey(chromaSum) : null;
  return { key, bars, totalBars, barDur, segs, segDur };
}

// ---------- 自动测速（onset 强度包络 + 自相关 + 拍点相位）----------
/**
 * 从一段音频估计 BPM 与第一拍位置（秒）。适合节奏规律、鼓点/扫弦清晰的伴奏。
 * 返回 {bpm, offsetSec, confidence, candidates} 或 null。
 */
export function estimateTempo(samples, sampleRate, opts = {}) {
  const startSec = opts.startSec == null ? 0 : Math.max(0, opts.startSec);
  const endSec = opts.endSec == null
    ? Math.min(samples.length / sampleRate, startSec + 45)
    : Math.min(samples.length / sampleRate, opts.endSec);
  const minBpm = opts.minBpm || 60;
  const maxBpm = opts.maxBpm || 190;
  const i0 = Math.floor(startSec * sampleRate);
  const i1 = Math.min(samples.length, Math.floor(endSec * sampleRate));
  const N = 1024;
  const hop = 512;
  if (i1 - i0 < N * 8) return null;
  const frameRate = sampleRate / hop;
  const realLen = Math.floor((i1 - i0 - N) / hop) + 1;
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const hann = new Float32Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const binLo = Math.max(1, Math.floor((50 * N) / sampleRate));
  const binHi = Math.min(N / 2, Math.ceil((5000 * N) / sampleRate));
  const prevMag = new Float32Array(binHi + 1);
  const env = new Float32Array(realLen);
  for (let f = 0; f < realLen; f++) {
    const base = i0 + f * hop;
    for (let i = 0; i < N; i++) { re[i] = samples[base + i] * hann[i]; im[i] = 0; }
    fft(re, im);
    let flux = 0;
    for (let b = binLo; b <= binHi; b++) {
      const m = Math.hypot(re[b], im[b]);
      const d = Math.log1p(m * 20) - Math.log1p(prevMag[b] * 20);
      if (d > 0) flux += d;
      prevMag[b] = m;
    }
    env[f] = flux;
  }
  // 减去局部均值（半窗 ~0.15s），只留“突然变响”的起音
  const W = Math.max(2, Math.round(frameRate * 0.15));
  const env2 = new Float32Array(realLen);
  let running = 0;
  for (let f = 0; f < realLen; f++) {
    running += env[f];
    if (f >= 2 * W + 1) running -= env[f - 2 * W - 1];
    if (f >= W) {
      const avg = running / (2 * W + 1);
      const v = env[f - W] - avg;
      env2[f - W] = v > 0 ? v : 0;
    }
  }
  let sumE = 0;
  for (let f = 0; f < realLen; f++) sumE += env2[f];
  if (!(sumE > 1e-6)) return null;
  const lagMin = Math.max(2, Math.floor((frameRate * 60) / maxBpm));
  const lagMax = Math.min(Math.floor(realLen * 0.6), Math.ceil((frameRate * 60) / minBpm));
  if (lagMax <= lagMin + 2) return null;
  const acf = new Float32Array(lagMax + 2);
  let zeroLag = 0;
  for (let f = 0; f < realLen; f++) zeroLag += env2[f] * env2[f];
  if (!(zeroLag > 0)) return null;
  for (let lag = lagMin - 1; lag <= lagMax + 1; lag++) {
    let sum = 0;
    const lim = realLen - lag;
    for (let f = 0; f < lim; f++) sum += env2[f] * env2[f + lag];
    acf[lag] = (sum / zeroLag) * (realLen / Math.max(1, lim));
  }
  const prior = (bpm) => {
    const oct = Math.log2(bpm / 110) / 0.85;
    return Math.exp(-0.5 * oct * oct);
  };
  const cands = [];
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const v = acf[lag];
    if (!(v > acf[lag - 1] && v >= acf[lag + 1] && v > 0.02)) continue;
    const a = acf[lag - 1]; const b = v; const c = acf[lag + 1];
    const denom = a - 2 * b + c;
    const delta = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
    const lagR = lag + Math.max(-0.5, Math.min(0.5, delta));
    const bpm = (60 * frameRate) / lagR;
    if (bpm >= minBpm && bpm <= maxBpm) cands.push({ bpm, score: v, weighted: v * prior(bpm) });
  }
  if (!cands.length) return null;
  cands.sort((x, y) => y.weighted - x.weighted);
  let best = cands[0];
  // 倍速消歧：如果“两倍速”的候选也很强（≥ 70% 分数），优先用倍速（避免把 150 听成 75）
  const dbl = cands.find((c) => c !== best && Math.abs(c.bpm / best.bpm - 2) < 0.05 && c.score >= best.score * 0.55);
  if (dbl) best = dbl;
  // 拍点相位：让拍点网格落在起音最强的位置
  const periodF = (60 * frameRate) / best.bpm;
  const phaseSteps = Math.min(64, Math.max(12, Math.round(periodF)));
  let bestPhase = 0;
  let bestScore = -Infinity;
  for (let k = 0; k < phaseSteps; k++) {
    const ph = (k / phaseSteps) * periodF;
    let s = 0; let cnt = 0;
    for (let pos = ph; pos < realLen - 1; pos += periodF) {
      const p = Math.floor(pos);
      s += env2[p] + 0.5 * env2[Math.min(realLen - 1, p + 1)];
      cnt++;
    }
    s = cnt ? s / cnt : 0;
    if (s > bestScore) { bestScore = s; bestPhase = ph; }
  }
  // 把相位折回到区间开头附近：若再往前推一个整拍仍不早于起点，就前移（拍点网格等价，但不会漏掉开头一句）
  let offsetSec = startSec + bestPhase / frameRate;
  const periodSec = 60 / best.bpm;
  while (offsetSec - periodSec >= startSec - 0.05) offsetSec -= periodSec;
  offsetSec = Math.max(startSec, offsetSec);
  return {
    bpm: Math.round(best.bpm * 10) / 10,
    offsetSec: Math.round(Math.min(endSec, offsetSec) * 1000) / 1000,
    confidence: Math.max(0, Math.min(1, best.score)),
    candidates: [...new Set(cands.slice(0, 4).map((c) => Math.round(c.bpm * 10) / 10))],
  };
}

// ---------- WAV 编码（16-bit PCM 单声道）----------
export function wavEncode(samples, sampleRate) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

// ---------- 内置示范曲（浏览器现场合成，不依赖音频文件）----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEMO_SONG = {
  bpm: 96,
  beatsPerBar: 4,
  bars: 8,
  chords: ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'],
  title: '内置示范曲《Am–F–C–G 八小节》',
};

export function synthesizeDemoSong(sampleRate = 44100) {
  const bpm = DEMO_SONG.bpm;
  const beat = 60 / bpm;
  const barDur = beat * 4;
  const bars = DEMO_SONG.bars;
  const total = Math.floor(barDur * bars * sampleRate);
  const out = new Float32Array(total);
  const rnd = mulberry32(20261218);

  // 每个和弦：低音根音 + 和弦三个音（频率 Hz）
  const VOICING = {
    Am: { bass: 110.0, tones: [220.0, 261.63, 329.63] },    // A2 | A3 C4 E4
    F:  { bass: 87.31, tones: [174.61, 220.0, 261.63] },    // F2 | F3 A3 C4
    C:  { bass: 130.81, tones: [261.63, 329.63, 392.0] },   // C3 | C4 E4 G4
    G:  { bass: 98.0,  tones: [196.0, 246.94, 293.66] },    // G2 | G3 B3 D4
  };

  const addTone = (startIdx, lengthSamples, freq, amp, phase = 0) => {
    const w = (2 * Math.PI * freq) / sampleRate;
    const end = Math.min(total, startIdx + lengthSamples);
    for (let i = startIdx; i < end; i++) {
      const t = (i - startIdx) / sampleRate;
      const s = Math.sin(w * (i - startIdx) + phase) * 0.62 + Math.sin(2 * w * (i - startIdx) + phase) * 0.26 + Math.sin(3 * w * (i - startIdx) + phase) * 0.12;
      const env = Math.min(1, t / 0.04) * Math.min(1, (end - i) / (sampleRate * 0.08));
      out[i] += s * amp * env;
    }
  };

  for (let b = 0; b < bars; b++) {
    const name = DEMO_SONG.chords[b];
    const v = VOICING[name];
    const barStart = Math.floor(b * barDur * sampleRate);
    const barLen = Math.floor(barDur * sampleRate);
    const beatLen = Math.floor(beat * sampleRate);

    // 和弦铺底（持续整小节）
    for (const f of v.tones) addTone(barStart, barLen, f, 0.145);
    // 贝斯：第 1、3 拍
    for (const beatIdx of [0, 2]) {
      const s = barStart + beatIdx * beatLen;
      const len = Math.floor(beatLen * 1.4);
      for (let i = 0; i < len && s + i < total; i++) {
        const t = i / sampleRate;
        const env = Math.min(1, t / 0.01) * Math.exp(-t * 2.6);
        const ph = (2 * Math.PI * v.bass * i) / sampleRate;
        out[s + i] += (Math.sin(ph) * 0.5 + Math.sin(2 * ph) * 0.22 + Math.sin(3 * ph) * 0.1) * 0.42 * env;
      }
    }
    // 鼓：底鼓 1、3 拍；军鼓 2、4 拍；踩镲八分音符
    for (const beatIdx of [0, 2]) {
      const s = barStart + beatIdx * beatLen;
      const len = Math.floor(0.26 * sampleRate);
      for (let i = 0; i < len && s + i < total; i++) {
        const t = i / sampleRate;
        const f = 46 + 120 * Math.exp(-t * 38);
        const env = Math.exp(-t * 11);
        out[s + i] += Math.sin(2 * Math.PI * f * t) * 0.5 * env;
      }
    }
    for (const beatIdx of [1, 3]) {
      const s = barStart + beatIdx * beatLen;
      const len = Math.floor(0.18 * sampleRate);
      let prev = 0;
      for (let i = 0; i < len && s + i < total; i++) {
        const t = i / sampleRate;
        const w = rnd() * 2 - 1;
        const hp = w - prev; prev = w; // 粗糙高通噪声
        out[s + i] += (hp * 0.16 + Math.sin(2 * Math.PI * 190 * t) * 0.1) * Math.exp(-t * 24);
      }
    }
    for (let e = 0; e < 8; e++) {
      const s = barStart + Math.floor(e * beatLen * 0.5);
      const len = Math.floor(0.04 * sampleRate);
      let prev = 0;
      for (let i = 0; i < len && s + i < total; i++) {
        const w = rnd() * 2 - 1;
        const hp = w - prev; prev = w;
        out[s + i] += hp * 0.05 * Math.exp(-(i / sampleRate) * 90);
      }
    }
  }

  // 软削波 + 归一化
  let peak = 0;
  for (let i = 0; i < total; i++) {
    out[i] = Math.tanh(out[i] * 1.15);
    if (Math.abs(out[i]) > peak) peak = Math.abs(out[i]);
  }
  if (peak > 0) for (let i = 0; i < total; i++) out[i] *= 0.86 / peak;
  return out;
}

// 供别处可能用到的常量（比如根据 midi 生成拨弦样本）
export function pluckMidi(midi, sampleRate, duration = 1.8) {
  return karplusStrong(midiToFreq(midi), sampleRate, duration);
}

// ---------- 单音旋律自动扒谱（帧级 YIN 音高追踪 → 音符切分） ----------
/**
 * 从一段音频里逐帧追踪音高并切成音符（适合清晰单音旋律 / solo；多声部混音请先截取旋律清晰的片段）。
 * 返回 [{t: 绝对时间(秒), dur, midi}]，按时间排序。
 */
export function transcribeMelody(samples, sampleRate, opts = {}) {
  const startSec = opts.startSec == null ? 0 : Math.max(0, opts.startSec);
  const endSec = opts.endSec == null ? samples.length / sampleRate : Math.min(samples.length / sampleRate, opts.endSec);
  if (!(endSec > startSec)) return [];
  // 降采样到约 16kHz（旋律 70~1000Hz 足够），减少计算量
  const factor = Math.max(1, Math.round(sampleRate / 16000));
  const sr = sampleRate / factor;
  const i0 = Math.floor(startSec * sampleRate);
  const i1 = Math.min(samples.length, Math.floor(endSec * sampleRate));
  const len = Math.floor((i1 - i0) / factor);
  if (len < 2048) return [];
  const dec = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let s = 0;
    const base = i0 + i * factor;
    for (let k = 0; k < factor; k++) s += samples[base + k];
    dec[i] = s / factor;
  }
  const win = 1024;
  const hop = 128;
  const frameDur = hop / sr;
  const frames = [];
  const minClarity = opts.minClarity == null ? 0.6 : opts.minClarity;
  const minFreq = opts.minFreq == null ? 70 : opts.minFreq;
  const maxFreq = opts.maxFreq == null ? 1000 : opts.maxFreq;
  for (let pos = 0; pos + win <= len; pos += hop) {
    const res = detectPitch(dec.subarray(pos, pos + win), sr, {
      minFreq, maxFreq, threshold: opts.yinThreshold == null ? 0.12 : opts.yinThreshold,
      silenceRms: opts.silenceRms == null ? 0.006 : opts.silenceRms,
    });
    const t = startSec + pos / sr;
    if (res.freq > 0 && res.clarity > minClarity) {
      frames.push({ t, midi: 69 + 12 * Math.log2(res.freq / 440) });
    } else {
      frames.push({ t, midi: null });
    }
  }
  if (frames.length < 4) return [];
  // 5 帧中位数平滑，压掉抖动
  const smoothed = frames.map((f, i) => {
    if (f.midi == null) return { t: f.t, midi: null };
    const vals = [];
    for (let k = -2; k <= 2; k++) {
      const g = frames[i + k];
      if (g && g.midi != null) vals.push(g.midi);
    }
    vals.sort((a, b) => a - b);
    return { t: f.t, midi: vals[Math.floor(vals.length / 2)] };
  });
  // 分段成音符：连续 3 帧稳定在新音高才换音，≤3 帧的空隙算同一个音
  const notes = [];
  const minDur = opts.minDurSec == null ? 0.08 : opts.minDurSec;
  const n = smoothed.length;
  let i = 0;
  while (i < n) {
    if (smoothed[i].midi == null) { i++; continue; }
    const startIdx = i;
    const vals = [smoothed[i].midi];
    let j = i + 1;
    let gap = 0;
    while (j < n) {
      const f = smoothed[j];
      if (f.midi == null) {
        gap++;
        if (gap > 3) break;
        j++;
        continue;
      }
      gap = 0;
      vals.sort((a, b) => a - b);
      const med = vals[Math.floor(vals.length / 2)];
      if (Math.abs(f.midi - med) > 0.75) {
        const next1 = smoothed[j + 1];
        const next2 = smoothed[j + 2];
        const stable = next1 && next1.midi != null && Math.abs(next1.midi - f.midi) <= 0.75
          && next2 && next2.midi != null && Math.abs(next2.midi - f.midi) <= 0.75;
        if (stable) break;
        j++;
        continue;
      }
      vals.push(f.midi);
      j++;
    }
    let endIdx = Math.min(j - 1, n - 1);
    while (endIdx > startIdx && smoothed[endIdx].midi == null) endIdx--;
    const startT = smoothed[startIdx].t;
    const endT = smoothed[endIdx].t + frameDur;
    const dur = endT - startT;
    if (dur >= minDur && vals.length >= 4) {
      const sorted = [...vals].sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      notes.push({
        t: Math.round(startT * 1000) / 1000,
        dur: Math.round(dur * 1000) / 1000,
        midi: Math.max(40, Math.min(84, Math.round(med))),
      });
    }
    i = j;
  }
  // 清理音符切换瞬间的八度鬼音：很短（<0.2s）且紧挨着前/后同音名高/低八度的音符 → 丢弃
  const cleaned = [];
  for (let k = 0; k < notes.length; k++) {
    const cur = notes[k];
    if (cur.dur < 0.2) {
      const prev = notes[k - 1];
      const nxt = notes[k + 1];
      const octaveGhost = (prev && Math.abs(cur.midi - prev.midi) === 12 && cur.t - (prev.t + prev.dur) < 0.06)
        || (nxt && Math.abs(nxt.midi - cur.midi) === 12 && nxt.t - (cur.t + cur.dur) < 0.06);
      if (octaveGhost) continue;
    }
    cleaned.push(cur);
  }
  return cleaned;
}

/** 把一串单音（midi）分配成标准调弦下的 弦/品（动态规划：少移动 + 偏好低品位） */
export function melodyToTabEvents(notes, opts = {}) {
  const minFret = opts.minFret == null ? 0 : opts.minFret;
  const maxFret = opts.maxFret == null ? 15 : opts.maxFret;
  const OPEN = [40, 45, 50, 55, 59, 64];
  if (!notes || !notes.length) return [];
  const cands = notes.map((nt) => {
    const list = [];
    for (let s = 0; s < 6; s++) {
      const fret = nt.midi - OPEN[s];
      if (fret >= minFret && fret <= maxFret) list.push({ s, fret });
    }
    if (!list.length) {
      for (let s = 0; s < 6; s++) {
        const fret = nt.midi - OPEN[s];
        if (fret >= 0 && fret <= 22) list.push({ s, fret });
      }
    }
    if (!list.length) {
      let bestS = 5;
      let bestF = 24;
      for (let s = 0; s < 6; s++) {
        const fret = nt.midi - OPEN[s];
        if (fret >= 0 && fret < bestF) { bestF = fret; bestS = s; }
      }
      list.push({ s: bestS, fret: Math.max(0, Math.min(24, bestF)) });
    }
    return list;
  });
  let dp = cands[0].map((c) => ({ cost: c.fret * 0.4 + Math.abs(c.s - 3) * 0.3, prev: -1 }));
  const parents = [];
  for (let i = 1; i < notes.length; i++) {
    parents.push(dp);
    const next = cands[i].map((c) => {
      let best = Infinity;
      let bp = 0;
      for (let k = 0; k < cands[i - 1].length; k++) {
        const p = cands[i - 1][k];
        const move = Math.abs(c.s - p.s) * 2.2 + Math.abs(c.fret - p.fret) * 0.5 + (c.s !== p.s ? 0.6 : 0);
        const cost = dp[k].cost + move;
        if (cost < best) { best = cost; bp = k; }
      }
      return { cost: best + c.fret * 0.1, prev: bp };
    });
    dp = next;
  }
  let bi = 0;
  for (let k = 1; k < dp.length; k++) if (dp[k].cost < dp[bi].cost) bi = k;
  const picks = new Array(notes.length);
  for (let i = notes.length - 1; i >= 0; i--) {
    picks[i] = cands[i][bi];
    if (i > 0) {
      const prevIdx = dp[bi].prev;
      dp = parents[i - 1];
      bi = prevIdx;
    }
  }
  return notes.map((nt, idx) => ({ ...nt, string: picks[idx].s, fret: picks[idx].fret }));
}

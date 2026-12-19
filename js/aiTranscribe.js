// AI 扒谱：Basic Pitch（Spotify 开源复音转录，Apache-2.0）离线推理 + 后处理 + 复音转六线谱
// 纯函数部分（resampleLinear / postProcessBpNotes / polyToTabEvents）无浏览器依赖，Node 可直接测。
// 浏览器部分（runBasicPitch）动态加载 /vendor/basicpitch/basicpitch.min.mjs 与模型，不联网。

const OPEN = [40, 45, 50, 55, 59, 64];
export const BP_SAMPLE_RATE = 22050;

/** 线性插值重采样指定区间 [startSec, endSec) 到目标采样率；带 0.5 增益归一防削波 */
export function resampleLinear(samples, srIn, srOut, startSec = 0, endSec = null) {
  const a = Math.max(0, Math.floor(startSec * srIn));
  const b = Math.min(samples.length, Math.floor((endSec == null ? samples.length / srIn : endSec) * srIn));
  const lenIn = Math.max(0, b - a);
  if (!lenIn) return new Float32Array(0);
  const n = Math.max(1, Math.floor(lenIn * srOut / srIn));
  const out = new Float32Array(n);
  const ratio = srIn / srOut;
  for (let i = 0; i < n; i++) {
    const pos = a + i * ratio;
    const i0 = Math.floor(pos);
    const fr = pos - i0;
    const x0 = samples[Math.min(b - 1, Math.max(0, i0))];
    const x1 = samples[Math.min(b - 1, i0 + 1)];
    out[i] = x0 + (x1 - x0) * fr;
  }
  return out;
}

/**
 * 后处理 Basic Pitch 音符：去低置信度/超音域/碎片、合并同音碎片、压掉高八度泛音鬼音。
 * raw: [{startTimeSeconds, durationSeconds, pitchMidi, amplitude}]，t 为相对片段的秒数。
 * 返回 [{t, dur, midi, amp}]（按时间排序）。
 */
export function postProcessBpNotes(raw, opts = {}) {
  const ampThresh = opts.ampThresh == null ? 0.3 : opts.ampThresh;
  const minDur = opts.minDur == null ? 0.08 : opts.minDur;
  const minMidi = opts.minMidi == null ? 40 : opts.minMidi; // E2 空弦
  const maxMidi = opts.maxMidi == null ? 88 : opts.maxMidi; // E6 = 1 弦 24 品
  const mergeGap = opts.mergeGap == null ? 0.08 : opts.mergeGap;
  const offset = opts.offset || 0;
  const list = [];
  for (const r of raw || []) {
    const t = Number(r.startTimeSeconds) + offset;
    const dur = Number(r.durationSeconds);
    const midi = Math.round(Number(r.pitchMidi));
    const amp = Number(r.amplitude) || 0;
    if (!Number.isFinite(t) || !Number.isFinite(dur) || !Number.isFinite(midi)) continue;
    if (amp < ampThresh || dur < minDur || midi < minMidi || midi > maxMidi) continue;
    list.push({ t, dur, midi, amp });
  }
  // 同音（同 midi）碎片合并：时间重叠或间隔很小的，合成一个音
  list.sort((x, y) => x.t - y.t || x.midi - y.midi);
  const byPitch = new Map();
  for (const n of list) {
    if (!byPitch.has(n.midi)) byPitch.set(n.midi, []);
    byPitch.get(n.midi).push(n);
  }
  const merged = [];
  for (const arr of byPitch.values()) {
    let cur = null;
    for (const n of arr) {
      if (cur && n.t <= cur.t + cur.dur + mergeGap) {
        cur.dur = Math.max(cur.t + cur.dur, n.t + n.dur) - cur.t;
        cur.amp = Math.max(cur.amp, n.amp);
      } else {
        cur = { ...n };
        merged.push(cur);
      }
    }
  }
  // 泛音鬼音压制：明显更弱（不到低八度音强度一半）的高八度音，若与低八度音大幅重叠 → 丢弃；
  // 阈值用相对比例，避免误杀和弦里真实的八度重叠音（如 A2+A3 同响）
  merged.sort((x, y) => y.amp - x.amp || y.midi - x.midi);
  const kept = [];
  for (const c of merged) {
    let ghost = false;
    for (const s of kept) {
      if (s.midi >= c.midi) continue;
      if ((c.midi - s.midi) % 12 !== 0) continue;
      if (s.amp < c.amp * 2.3) continue;
      const ov = Math.min(s.t + s.dur, c.t + c.dur) - Math.max(s.t, c.t);
      if (ov >= c.dur * 0.5) { ghost = true; break; }
    }
    if (!ghost) kept.push(c);
  }
  kept.sort((x, y) => x.t - y.t || x.midi - y.midi);
  return kept.map((n) => ({ t: Math.round(n.t * 1000) / 1000, dur: Math.round(n.dur * 1000) / 1000, midi: n.midi, amp: Math.round(n.amp * 100) / 100 }));
}

/**
 * 复音转六线谱：按起音聚成“拍点组”（同时响的音 = 一组），组内各音分到不同弦，优先低品位 + 少换把位。
 * notes: [{t, dur, midi, amp}] → [{t, dur, midi, amp, string, fret}]（按时间、弦排序）
 */
export function polyToTabEvents(notes, opts = {}) {
  const maxFret = opts.maxFret == null ? 15 : opts.maxFret;
  const onsetGap = opts.onsetGap == null ? 0.085 : opts.onsetGap;
  const sorted = [...(notes || [])].filter((n) => Number.isFinite(n.t) && Number.isFinite(n.midi))
    .sort((a, b) => a.t - b.t || a.midi - b.midi);
  const groups = [];
  for (const n of sorted) {
    const g = groups[groups.length - 1];
    if (g && n.t - g.t <= onsetGap) g.notes.push(n);
    else groups.push({ t: n.t, notes: [n] });
  }
  let prev = new Map(); // 上一组用过的弦 → 品位（手型位置记忆）
  const out = [];
  for (const g of groups) {
    // 组内同音去重（保留更长的）
    const uniq = new Map();
    for (const n of g.notes) {
      const key = Math.round(n.midi);
      const old = uniq.get(key);
      if (!old || (n.dur || 0) > (old.dur || 0)) uniq.set(key, n);
    }
    const cand = [];
    for (const n of uniq.values()) {
      const midi = Math.max(40, Math.min(88, Math.round(n.midi)));
      const list = [];
      for (let s = 0; s < 6; s++) {
        const fret = midi - OPEN[s];
        if (fret >= 0 && fret <= maxFret) {
          let cost = fret * 0.35 + Math.abs(s - 3) * 0.2;
          if (prev.has(s)) cost += Math.abs(fret - prev.get(s)) * 0.5;
          else cost += 3.0;
          list.push({ s, fret, cost });
        }
      }
      if (!list.length) {
        for (let s = 0; s < 6; s++) {
          const fret = midi - OPEN[s];
          if (fret >= 0 && fret <= 22) list.push({ s, fret, cost: 5 + fret * 0.3 });
        }
      }
      if (!list.length) {
        // 极低音：放到 6 弦最低可弹品位
        list.push({ s: 0, fret: Math.max(0, Math.min(24, midi - OPEN[0])), cost: 99 });
      }
      list.sort((a, b) => a.cost - b.cost);
      cand.push({ n, list });
    }
    // 候选最少的音先挑弦，减少冲突
    cand.sort((a, b) => a.list.length - b.list.length || a.n.midi - b.n.midi);
    const used = new Set();
    const picks = [];
    for (const c of cand) {
      let pick = null;
      for (const o of c.list) { if (!used.has(o.s)) { pick = o; break; } }
      if (!pick) pick = c.list[0];
      used.add(pick.s);
      picks.push({ ...c.n, t: g.t, midi: Math.max(40, Math.min(88, Math.round(c.n.midi))), string: pick.s, fret: Math.max(0, Math.min(24, pick.fret)) });
    }
    out.push(...picks);
    prev = new Map(picks.map((p) => [p.string, p.fret]));
  }
  out.sort((a, b) => a.t - b.t || a.string - b.string);
  return out;
}

/** 把原始模型输出一步处理成可用的音符（去噪 + 转谱） */
export function bpNotesToTab(rawNotes, opts = {}) {
  const cleaned = postProcessBpNotes(rawNotes, opts);
  return { notes: cleaned, tabEvents: polyToTabEvents(cleaned, opts) };
}

let bpPromise = null;
let bpClass = null;
let bpModelUrl = null;
let bpInst = null;

async function ensureBp() {
  if (!bpPromise) {
    bpPromise = import('../../vendor/basicpitch/basicpitch.min.mjs').then((mod) => {
      bpClass = mod.BasicPitch;
      bpModelUrl = new URL('../../vendor/basicpitch/model/model.json', import.meta.url).href;
      return mod;
    }).catch((err) => {
      bpPromise = null;
      throw new Error('AI 模型加载失败：' + (err && err.message ? err.message : err));
    });
  }
  const mod = await bpPromise;
  if (!bpInst) bpInst = new bpClass(bpModelUrl);
  return mod;
}

/** 空闲时预热（提前加载 TFJS + 模型；第一次点“AI 扒谱”就不用干等十来秒） */
export async function warmupBasicPitch() {
  await ensureBp();
}

/** 浏览器端：加载离线 Basic Pitch 模块、模型并识别一段音频。返回原始音符数组（相对片段秒数）。 */
export async function runBasicPitch(samples, sampleRate, opts = {}) {
  const startSec = opts.startSec == null ? 0 : Math.max(0, opts.startSec);
  const endSec = opts.endSec == null ? samples.length / sampleRate : Math.min(samples.length / sampleRate, opts.endSec);
  if (!(endSec > startSec + 0.1)) throw new Error('片段太短（至少 0.3 秒）');
  const mod = await ensureBp();
  const resampled = resampleLinear(samples, sampleRate, BP_SAMPLE_RATE, startSec, endSec);
  const frames = [];
  const onsets = [];
  const contours = [];
  await bpInst.evaluateModel(
    resampled,
    (f, o, c) => { frames.push(...f); onsets.push(...o); contours.push(...c); },
    (pct) => { if (opts.onProgress) { try { opts.onProgress(Math.max(0, Math.min(1, pct))); } catch (e) { /* ignore */ } } },
  );
  const raw = mod.noteFramesToTime(
    mod.addPitchBendsToNoteEvents(contours, mod.outputToNotesPoly(frames, onsets, 0.25, 0.25, 5)),
  );
  return { raw, duration: endSec - startSec };
}

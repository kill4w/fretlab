// 浏览器音频引擎：拨弦音色、节拍器、麦克风、迷你效果器
import { karplusStrong, decimate, rmsOf } from './dsp.js';
import { midiToFreq, openMidi } from './theory.js';

let ctx = null;
let master = null;

export function getCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 22;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(comp);
    comp.connect(ctx.destination);
  }
  return ctx;
}

export function resumeAudio() {
  const c = getCtx();
  if (c.state === 'suspended') c.resume();
  return c;
}

/* ---------- 拨弦音色（Karplus-Strong 采样，按音高缓存） ---------- */
const pluckBuffers = new Map();

export function getPluckBuffer(midi) {
  const c = getCtx();
  const key = midi + '@' + c.sampleRate;
  if (!pluckBuffers.has(key)) {
    // 以 24kHz 生成 4 秒拨弦样本：自然衰减 + 长尾余弦释放（省一半内存，低音也够长）
    const sr = 24000;
    const data = karplusStrong(midiToFreq(midi), sr, 4.0, { brightness: 0.55, sustainTime: 3.1 });
    const buf = c.createBuffer(1, data.length, sr);
    buf.getChannelData(0).set(data);
    pluckBuffers.set(key, buf);
  }
  return pluckBuffers.get(key);
}

export function pluck(midi, { when = 0, gain = 0.8 } = {}) {
  const c = getCtx();
  const src = c.createBufferSource();
  src.buffer = getPluckBuffer(midi);
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(g);
  g.connect(master);
  src.start(Math.max(c.currentTime, c.currentTime + when));
}

export function pluckFret(stringIdx, fret, { tuning = 'standard', when = 0, gain = 0.8 } = {}) {
  pluck(openMidi(tuning, stringIdx) + fret, { when, gain });
}

export function strumFrets(frets, { when = 0, gain = 0.72, strum = 0.03, up = false } = {}) {
  const c = getCtx();
  const idxs = [];
  for (let s = 0; s < 6; s++) if (frets[s] >= 0) idxs.push(s);
  if (up) idxs.reverse();
  const base = Math.max(c.currentTime, c.currentTime + when);
  idxs.forEach((s, i) => {
    const src = c.createBufferSource();
    src.buffer = getPluckBuffer(openMidi('standard', s) + frets[s]);
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g);
    g.connect(master);
    src.start(base + i * strum);
  });
}

/* ---------- 节拍器咔哒声 ---------- */
export function click(when = 0, { accent = false, sub = false } = {}) {
  const c = getCtx();
  const t = Math.max(c.currentTime, c.currentTime + when);
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'square';
  o.frequency.setValueAtTime(accent ? 1568 : sub ? 620 : 932, t);
  const peak = accent ? 0.22 : sub ? 0.075 : 0.13;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g);
  g.connect(master);
  o.start(t);
  o.stop(t + 0.07);
}

/* ---------- 麦克风 ---------- */
let micStream = null;
let micSource = null;
let micAnalyser = null;
let micScratch = null;
let inputDeviceId = ''; // 输入设备（可选：USB 声卡 / 吉他音频接口）

export function setInputDeviceId(id) {
  inputDeviceId = id || '';
}

export function getInputDeviceId() {
  return inputDeviceId;
}

export async function listInputDevices() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs
      .filter((d) => d.kind === 'audioinput')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `输入设备 ${i + 1}` }));
  } catch (err) {
    return [];
  }
}

export async function enableMic() {
  if (micStream && micSource) return micSource;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('当前浏览器不支持麦克风采集');
  }
  const c = getCtx();
  if (c.state === 'suspended') {
    try { await c.resume(); } catch (err) { /* 稍后再恢复 */ }
  }
  const audioConstraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 1,
  };
  if (inputDeviceId) audioConstraints.deviceId = { exact: inputDeviceId };
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
  } catch (err) {
    // 选中的设备被拔掉时退回默认输入
    if (inputDeviceId) {
      delete audioConstraints.deviceId;
      inputDeviceId = '';
      micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
    } else {
      throw err;
    }
  }
  micSource = c.createMediaStreamSource(micStream);
  micAnalyser = c.createAnalyser();
  micAnalyser.fftSize = 8192; // 约 170ms 窗口：低音弦（82Hz）也有足够周期，音高更准
  micAnalyser.smoothingTimeConstant = 0;
  micSource.connect(micAnalyser);
  return micSource;
}

export function isMicOn() {
  return !!(micStream && micSource && micAnalyser);
}

export function getMicAnalyser() {
  return micAnalyser;
}

export function getMicSampleRate() {
  return getCtx().sampleRate;
}

/** 读取当前一帧麦克风采样（4096 点），无麦克风返回 null */
export function readMicFrame() {
  if (!micAnalyser) return null;
  if (!micScratch || micScratch.length !== micAnalyser.fftSize) micScratch = new Float32Array(micAnalyser.fftSize);
  micAnalyser.getFloatTimeDomainData(micScratch);
  return micScratch;
}

export function getMicRms() {
  const frame = readMicFrame();
  if (!frame) return 0;
  return rmsOf(frame);
}

/** 降采样一半后的麦克风帧（用于音高检测，减少计算量） */
export function readMicFrameDecimated() {
  const frame = readMicFrame();
  if (!frame) return null;
  return decimate(frame, 2);
}

export function stopMic() {
  abortPcmRecording();
  stopMonitor();
  try { if (micSource) micSource.disconnect(); } catch (err) { /* ignore */ }
  try { if (micStream) micStream.getTracks().forEach((t) => t.stop()); } catch (err) { /* ignore */ }
  micStream = null;
  micSource = null;
  micAnalyser = null;
  micScratch = null;
}

/* ---------- 录音（PCM 采集 → WAV，不依赖 MediaRecorder 编码器） ---------- */
let pcmRec = null;

export function isPcmRecording() {
  return !!pcmRec;
}

/** 开始录音：监听开着就录“效果后的湿声”，否则录麦克风原声 */
export function startPcmRecording() {
  const c = getCtx();
  if (!micSource) throw new Error('请先开启麦克风（或开启监听）再录音');
  if (pcmRec) return { wet: pcmRec.wet };
  const useMonitor = !!(monitor && monitor.out);
  const srcNode = useMonitor ? monitor.out : micSource;
  const proc = c.createScriptProcessor(4096, 1, 1);
  const silent = c.createGain();
  silent.gain.value = 0;
  proc.onaudioprocess = (ev) => {
    if (!pcmRec) return;
    const inBuf = ev.inputBuffer.getChannelData(0);
    const copy = new Float32Array(inBuf.length);
    copy.set(inBuf);
    pcmRec.chunks.push(copy);
    pcmRec.total += copy.length;
  };
  srcNode.connect(proc);
  proc.connect(silent);
  silent.connect(c.destination);
  pcmRec = { srcNode, proc, silent, chunks: [], total: 0, sampleRate: c.sampleRate, wet: useMonitor };
  return { wet: useMonitor };
}

export function stopPcmRecording() {
  if (!pcmRec) return null;
  const r = pcmRec;
  pcmRec = null;
  try { r.proc.onaudioprocess = null; } catch (err) { /* ignore */ }
  try { r.srcNode.disconnect(r.proc); } catch (err) { /* ignore */ }
  try { r.proc.disconnect(); r.silent.disconnect(); } catch (err) { /* ignore */ }
  const len = r.total;
  if (!len) return { samples: new Float32Array(0), sampleRate: r.sampleRate, duration: 0, wet: r.wet };
  if (len > r.sampleRate * 600) return { samples: new Float32Array(0), sampleRate: r.sampleRate, duration: 0, wet: r.wet, tooLong: true };
  const out = new Float32Array(len);
  let off = 0;
  for (const ch of r.chunks) { out.set(ch, off); off += ch.length; }
  let pk = 0;
  for (let i = 0; i < len; i++) { const a = Math.abs(out[i]); if (a > pk) pk = a; }
  const gain = pk > 0.001 ? Math.min(24, 0.9 / pk) : 1;
  for (let i = 0; i < len; i++) out[i] = Math.max(-1, Math.min(1, out[i] * gain));
  return { samples: out, sampleRate: r.sampleRate, duration: len / r.sampleRate, wet: r.wet };
}

function abortPcmRecording() {
  if (!pcmRec) return;
  const r = pcmRec;
  pcmRec = null;
  try { r.proc.onaudioprocess = null; r.srcNode.disconnect(r.proc); r.proc.disconnect(); r.silent.disconnect(); } catch (err) { /* ignore */ }
}

/* ---------- 效果器 / 音箱模拟（实时监听，务必戴耳机） ---------- */
let monitor = null;
let monitorVolume = 0.55;

function makeDistCurve(amount) {
  const n = 2048;
  const curve = new Float32Array(n);
  const norm = Math.tanh(amount);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(amount * x) / norm;
  }
  return curve;
}

// 预设：drive 0~1 增益；bass/mid/treble 为 ±9dB；delay 0~60 延迟混入量
export const TONE_PRESETS = [
  { id: 'clean', name: 'Clean', hint: '清音：干净通透 + 一点箱体味，练分解和弦', drive: 0.22, bass: -1, mid: 1, treble: 2, delay: 8 },
  { id: 'crunch', name: 'Crunch', hint: '过载：轻破音，布鲁斯 / 流行摇滚节奏', drive: 0.48, bass: 1, mid: 2, treble: 0, delay: 0 },
  { id: 'rock', name: 'Rock', hint: '失真：经典摇滚失真，适合强力和弦 / 旋律', drive: 0.7, bass: 2, mid: 3, treble: 1, delay: 4 },
  { id: 'metal', name: 'Metal', hint: '重型：高增益、低频收紧，注意护弦', drive: 0.9, bass: 4, mid: -3, treble: 2, delay: 0 },
  { id: 'lead', name: 'Lead', hint: '主音：高增益 + 延迟，适合 solo', drive: 0.78, bass: 1, mid: 4, treble: 2, delay: 34 },
];

const fxParams = { drive: 0.22, bass: -1, mid: 1, treble: 2, delay: 8 };

export function getMonitorParams() {
  return { ...fxParams };
}

export function setMonitorParams(p = {}) {
  if (p.drive != null) fxParams.drive = Math.max(0, Math.min(1, p.drive));
  if (p.bass != null) fxParams.bass = Math.max(-9, Math.min(9, p.bass));
  if (p.mid != null) fxParams.mid = Math.max(-9, Math.min(9, p.mid));
  if (p.treble != null) fxParams.treble = Math.max(-9, Math.min(9, p.treble));
  if (p.delay != null) fxParams.delay = Math.max(0, Math.min(60, p.delay));
  if (monitor) applyMonitorParams();
}

function applyMonitorParams() {
  if (!monitor) return;
  const n = monitor.nodes;
  const drive = fxParams.drive;
  n.pre.gain.value = 0.7 + drive * 3.4;
  n.shaper.curve = makeDistCurve(1 + drive * 15);
  n.bass.gain.value = fxParams.bass;
  n.mid.gain.value = fxParams.mid;
  n.treble.gain.value = fxParams.treble;
  const wet = fxParams.delay / 100; // 0~0.6
  n.delayWet.gain.value = wet;
  n.delayDry.gain.value = 1 - wet * 0.35;
  n.out.gain.value = monitorVolume;
}

// 合成一个 60ms 的“吉他喇叭箱体”脉冲响应：带通噪声 + 指数衰减，用卷积给失真声音染色
let cabIrCache = null;
function getCabIr(c) {
  if (cabIrCache && cabIrCache.sampleRate === c.sampleRate) return cabIrCache;
  const sr = c.sampleRate;
  const len = Math.floor(sr * 0.06);
  const buf = c.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const aLp = Math.exp(-2 * Math.PI * 4300 / sr);
  const aHp = Math.exp(-2 * Math.PI * 110 / sr);
  let lp = 0;
  let hp = 0;
  let peak = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    lp = lp * aLp + w * (1 - aLp);       // 低通 4.3k
    hp = hp * aHp + lp * (1 - aHp);      // 跟踪低频
    const band = lp - hp;                // 带通 110Hz~4.3kHz
    const env = Math.exp(-(i / sr) * 62) * Math.min(1, i / (sr * 0.0015));
    d[i] = band * env;
    if (Math.abs(d[i]) > peak) peak = Math.abs(d[i]);
  }
  if (peak > 0) for (let i = 0; i < len; i++) d[i] *= 0.9 / peak;
  cabIrCache = buf;
  return buf;
}

export function isMonitoring() {
  return !!monitor;
}

export function getMonitorPreset() {
  return monitor ? monitor.preset : null;
}

export function setMonitorVolume(v) {
  monitorVolume = Math.max(0, Math.min(1, v));
  if (monitor && monitor.out) monitor.out.gain.value = monitorVolume;
}

export function getMonitorVolume() {
  return monitorVolume;
}

export async function startMonitor(presetId) {
  await enableMic();
  stopMonitor();
  const c = getCtx();
  const preset = TONE_PRESETS.find((p) => p.id === presetId) || TONE_PRESETS[0];
  // 切预设时参数回到该预设的“甜点值”
  fxParams.drive = preset.drive;
  fxParams.bass = preset.bass;
  fxParams.mid = preset.mid;
  fxParams.treble = preset.treble;
  fxParams.delay = preset.delay;

  const pre = c.createGain();
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 80;
  const shaper = c.createWaveShaper();
  shaper.oversample = '4x';
  const bass = c.createBiquadFilter();
  bass.type = 'lowshelf';
  bass.frequency.value = 120;
  const mid = c.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = 850;
  mid.Q.value = 0.9;
  const treble = c.createBiquadFilter();
  treble.type = 'highshelf';
  treble.frequency.value = 3200;
  const cab = c.createConvolver();
  cab.normalize = true;
  cab.buffer = getCabIr(c);
  const cabTrim = c.createGain();
  cabTrim.gain.value = 1.7;
  const delayDry = c.createGain();
  const delayNode = c.createDelay(1.0);
  delayNode.delayTime.value = 0.33;
  const delayFb = c.createGain();
  delayFb.gain.value = 0.26;
  const delayWet = c.createGain();
  const sum = c.createGain();
  const out = c.createGain();

  micSource.connect(pre);
  pre.connect(hp);
  hp.connect(shaper);
  shaper.connect(bass);
  bass.connect(mid);
  mid.connect(treble);
  treble.connect(cab);
  cab.connect(cabTrim);
  cabTrim.connect(delayDry);
  delayDry.connect(sum);
  cabTrim.connect(delayNode);
  delayNode.connect(delayFb);
  delayFb.connect(delayNode);
  delayNode.connect(delayWet);
  delayWet.connect(sum);
  sum.connect(out);
  out.connect(master);

  const chain = [pre, hp, shaper, bass, mid, treble, cab, cabTrim, delayDry, delayNode, delayFb, delayWet, sum, out];
  monitor = {
    preset: preset.id,
    input: pre,
    out,
    chain,
    nodes: { pre, hp, shaper, bass, mid, treble, cab, cabTrim, delayDry, delayNode, delayFb, delayWet, sum, out },
  };
  applyMonitorParams();
  monitor.preset = preset.id;
}

export function stopMonitor() {
  if (!monitor) return;
  try { if (micSource) micSource.disconnect(monitor.input); } catch (err) { /* ignore */ }
  for (const n of monitor.chain) {
    try { n.disconnect(); } catch (err) { /* ignore */ }
  }
  monitor = null;
}

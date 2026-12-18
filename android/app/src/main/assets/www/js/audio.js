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

/* ---------- 迷你效果器（实时监听，务必戴耳机） ---------- */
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

export const TONE_PRESETS = [
  { id: 'clean', name: 'Clean', hint: '清音：干净通透，练和弦分解/分解和弦' },
  { id: 'rock', name: 'Rock', hint: '过载失真：经典摇滚失真，适合强力和弦/旋律' },
  { id: 'metal', name: 'Metal', hint: '高增益失真：更冲更紧，注意护弦' },
];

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
  const pre = c.createGain();
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 85;
  const nodes = [pre, hp];
  micSource.connect(pre);
  pre.connect(hp);
  let last = hp;

  if (presetId === 'rock' || presetId === 'metal') {
    pre.gain.value = presetId === 'rock' ? 1.7 : 2.3;
    const shaper = c.createWaveShaper();
    shaper.curve = makeDistCurve(presetId === 'rock' ? 4 : 12);
    shaper.oversample = '2x';
    last.connect(shaper);
    last = shaper;
    const mid = c.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = presetId === 'rock' ? 1500 : 850;
    mid.Q.value = 0.9;
    mid.gain.value = presetId === 'rock' ? 3 : -4;
    last.connect(mid);
    last = mid;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = presetId === 'rock' ? 3900 : 3100;
    last.connect(lp);
    last = lp;
    nodes.push(shaper, mid, lp);
  } else {
    pre.gain.value = 1.25;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 5600;
    last.connect(lp);
    last = lp;
    nodes.push(lp);
  }

  const out = c.createGain();
  out.gain.value = monitorVolume;
  last.connect(out);
  out.connect(master);
  nodes.push(out);
  monitor = { preset: presetId, input: pre, chain: nodes, out };
}

export function stopMonitor() {
  if (!monitor) return;
  try { if (micSource) micSource.disconnect(monitor.input); } catch (err) { /* ignore */ }
  for (const n of monitor.chain) {
    try { n.disconnect(); } catch (err) { /* ignore */ }
  }
  monitor = null;
}

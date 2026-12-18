// Jam 伴奏引擎：4 种风格的鼓 / 贝斯 / 和弦 / 拨弦音色实时合成，循环播放
import { getCtx } from './audio.js';

export const JAM_STYLES = {
  blues: {
    id: 'blues', name: '布鲁斯 12 小节', sub: 'A 调 · A7–D7–E7',
    keyName: 'A 小调 · 布鲁斯音阶', scaleRoot: 9, scaleId: 'blues',
    bpm: 84, bars: 12, swing: true,
    chords: ['A7', 'D7', 'A7', 'A7', 'D7', 'D7', 'A7', 'A7', 'E7', 'D7', 'A7', 'E7'],
    tip: '跟着 A7 / D7 / E7 走：用 A 小调五声 + 蓝调音即兴，每换和弦尽量落在和弦音上。',
  },
  pop: {
    id: 'pop', name: '流行四和弦', sub: 'G–D–Em–C（I–V–vi–IV）',
    keyName: 'G 大调五声', scaleRoot: 7, scaleId: 'majorPent',
    bpm: 92, bars: 4, swing: false,
    chords: ['G', 'D', 'Em', 'C'],
    tip: '万能进行 I–V–vi–IV：用 G 大调五声即兴，明亮好听。',
  },
  rock: {
    id: 'rock', name: '摇滚四和弦', sub: 'Em–C–G–D',
    keyName: 'E 小调五声', scaleRoot: 4, scaleId: 'minorPent',
    bpm: 100, bars: 4, swing: false,
    chords: ['Em', 'C', 'G', 'D'],
    tip: '用 E 小调五声（低把位空弦形状）即兴，注意换和弦时别在“撞味”的音上久留。',
  },
  funk: {
    id: 'funk', name: '放克 vamp', sub: 'A9 · 16 分切分律动',
    keyName: 'A 布鲁斯音阶', scaleRoot: 9, scaleId: 'blues',
    bpm: 96, bars: 2, swing: false,
    chords: ['A9', 'A9'],
    tip: '跟着 16 分切分律动，用 A 小调五声 / 蓝调音，注意留白和停顿。',
  },
};

const VOICING = {
  A7: { bass: 110.0, freqs: [220.0, 277.18, 329.63, 392.0] },
  D7: { bass: 73.42, freqs: [146.83, 185.0, 220.0, 261.63] },
  E7: { bass: 82.41, freqs: [164.81, 207.65, 246.94, 293.66] },
  G: { bass: 98.0, freqs: [196.0, 246.94, 293.66] },
  D: { bass: 73.42, freqs: [146.83, 185.0, 220.0] },
  Em: { bass: 82.41, freqs: [164.81, 196.0, 246.94] },
  C: { bass: 65.41, freqs: [130.81, 164.81, 196.0] },
  A9: { bass: 110.0, freqs: [220.0, 277.18, 329.63, 392.0] },
};

let ctxRef = null;
let outGain = null;
let noiseBuf = null;
let distCurve = null;

const engine = {
  playing: false,
  styleId: 'blues',
  bpm: 84,
  volume: 0.8,
  step: 0,
  nextTime: 0,
  timer: 0,
  stepDur: 0.16,
  queue: [],
};

function ensureOut() {
  const c = getCtx();
  if (ctxRef === c && outGain) return c;
  ctxRef = c;
  outGain = c.createGain();
  outGain.gain.value = engine.volume;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 20;
  comp.ratio.value = 5;
  comp.attack.value = 0.004;
  comp.release.value = 0.2;
  outGain.connect(comp);
  comp.connect(c.destination);
  return c;
}

function getNoise(c) {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

function getDistCurve() {
  if (!distCurve) {
    const n = 2048;
    distCurve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      distCurve[i] = Math.tanh(x * 6) / Math.tanh(6);
    }
  }
  return distCurve;
}

/* ---------- 合成音色 ---------- */
function kick(c, t, gain = 0.78) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(148, t);
  o.frequency.exponentialRampToValueAtTime(44, t + 0.12);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  o.connect(g).connect(outGain);
  o.start(t);
  o.stop(t + 0.32);
}

function snare(c, t, gain = 0.3) {
  const n = c.createBufferSource();
  n.buffer = getNoise(c);
  const f = c.createBiquadFilter();
  const g = c.createGain();
  f.type = 'bandpass';
  f.frequency.value = 1900;
  f.Q.value = 0.8;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  n.connect(f).connect(g).connect(outGain);
  n.start(t, Math.random() * 0.5, 0.18);
  const o = c.createOscillator();
  const og = c.createGain();
  o.type = 'triangle';
  o.frequency.setValueAtTime(186, t);
  o.frequency.exponentialRampToValueAtTime(130, t + 0.08);
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(gain * 0.5, t + 0.002);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  o.connect(og).connect(outGain);
  o.start(t);
  o.stop(t + 0.11);
}

function hat(c, t, gain = 0.12, open = false) {
  const n = c.createBufferSource();
  n.buffer = getNoise(c);
  const f = c.createBiquadFilter();
  const g = c.createGain();
  f.type = 'highpass';
  f.frequency.value = 7500;
  const dur = open ? 0.16 : 0.045;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.001);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(f).connect(g).connect(outGain);
  n.start(t, Math.random() * 0.5, dur + 0.02);
}

function bassNote(c, t, freq, dur, gain = 0.34) {
  const o = c.createOscillator();
  const f = c.createBiquadFilter();
  const g = c.createGain();
  o.type = 'sawtooth';
  o.frequency.value = freq;
  f.type = 'lowpass';
  f.Q.value = 3;
  f.frequency.setValueAtTime(620, t);
  f.frequency.exponentialRampToValueAtTime(170, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.setValueAtTime(gain, t + Math.max(0.02, dur - 0.06));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.06);
  o.connect(f).connect(g).connect(outGain);
  o.start(t);
  o.stop(t + dur + 0.09);
  const o2 = c.createOscillator();
  const g2 = c.createGain();
  o2.type = 'sine';
  o2.frequency.value = freq;
  g2.gain.setValueAtTime(0.0001, t);
  g2.gain.exponentialRampToValueAtTime(gain * 0.9, t + 0.012);
  g2.gain.setValueAtTime(gain * 0.9, t + Math.max(0.02, dur - 0.06));
  g2.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.06);
  o2.connect(g2).connect(outGain);
  o2.start(t);
  o2.stop(t + dur + 0.09);
}

function padChord(c, t, freqs, dur, gain = 0.06) {
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1900;
  lp.connect(outGain);
  for (const freq of freqs) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'triangle';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.04);
    g.gain.setValueAtTime(gain, t + Math.max(0.05, dur - 0.08));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.1);
    o.connect(g).connect(lp);
    o.start(t);
    o.stop(t + dur + 0.12);
  }
}

function pluckTone(c, t, freq, gain = 0.15, dur = 0.34) {
  const o = c.createOscillator();
  const o2 = c.createOscillator();
  const g = c.createGain();
  o.type = 'triangle';
  o.frequency.value = freq;
  o2.type = 'sine';
  o2.frequency.value = freq * 2.005;
  const g2 = c.createGain();
  g2.gain.value = 0.25;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  o2.connect(g2).connect(g);
  g.connect(outGain);
  o.start(t);
  o2.start(t);
  o.stop(t + dur + 0.02);
  o2.stop(t + dur + 0.02);
}

function stab(c, t, freqs, gain = 0.085, dur = 0.11) {
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 260;
  hp.connect(outGain);
  freqs.forEach((freq, i) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = i % 2 ? 'sawtooth' : 'triangle';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(hp);
    o.start(t);
    o.stop(t + dur + 0.02);
  });
}

function distStrum(c, t, freqs, dur, gain = 0.28) {
  const sum = c.createGain();
  sum.gain.value = 0.5;
  const shaper = c.createWaveShaper();
  shaper.curve = getDistCurve();
  shaper.oversample = '2x';
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 2500;
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  env.gain.setValueAtTime(gain, t + Math.max(0.02, dur - 0.05));
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.06);
  sum.connect(shaper).connect(lp).connect(env).connect(outGain);
  freqs.forEach((freq, i) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    g.gain.value = 0.34;
    const st = t + i * 0.008;
    o.connect(g).connect(sum);
    o.start(st);
    o.stop(t + dur + 0.08);
  });
}

/* ---------- 调度 ---------- */
function scheduleStep(step, time) {
  const c = ctxRef;
  const style = JAM_STYLES[engine.styleId];
  const bars = style.bars;
  const bar = Math.floor(step / 16) % bars;
  const pos = step % 16; // 每小节 16 个十六分位置
  const chord = style.chords[bar];
  const v = VOICING[chord];
  const sd = engine.stepDur;
  // 摇摆：把每个 8 分反拍稍微往后拖
  const swing = style.swing && pos % 4 === 2 ? sd * 0.55 : 0;
  const t = time + swing;

  if (pos === 0) engine.queue.push({ bar, time: t });
  if (engine.queue.length > 32) engine.queue.splice(0, engine.queue.length - 16);

  if (style.id === 'blues') {
    if (pos === 0 || pos === 8) kick(c, t);
    if (pos === 4 || pos === 12) snare(c, t, 0.26);
    if (pos % 2 === 0) hat(c, t, pos % 4 === 0 ? 0.11 : 0.08);
    if (pos % 4 === 0) {
      const idx = pos / 4;
      const semi = [0, 4, 7, 9][idx]; // R, 3rd, 5th, 6th 的 Boogie 走向
      bassNote(c, t, v.bass * Math.pow(2, semi / 12), sd * 3.4, 0.34);
      if (pos === 0) padChord(c, t, v.freqs, sd * 7.5, 0.045);
      if (pos === 8) stab(c, t, v.freqs, 0.06, 0.16);
    }
    return;
  }

  if (style.id === 'pop') {
    if (pos === 0 || pos === 8) kick(c, t);
    if (pos === 4 || pos === 12) snare(c, t, 0.24);
    if (pos % 2 === 0) hat(c, t, pos % 4 === 0 ? 0.09 : 0.065);
    if (pos === 0) {
      bassNote(c, t, v.bass, sd * 7, 0.34);
      padChord(c, t, v.freqs, sd * 13, 0.04);
    }
    if (pos === 8) bassNote(c, t, v.bass * 1.5, sd * 5, 0.26);
    if (pos % 2 === 0) {
      const arp = [0, 1, 2, 1, 0, 1, 2, 1][pos / 2];
      pluckTone(c, t, v.freqs[arp] * 1, 0.13, 0.3);
    }
    return;
  }

  if (style.id === 'rock') {
    if (pos === 0 || pos === 8) kick(c, t);
    if (pos === 4 || pos === 12) snare(c, t, 0.3);
    if (pos % 2 === 0) hat(c, t, 0.09);
    if (pos % 2 === 0) bassNote(c, t, v.bass, sd * 1.6, 0.3);
    if (pos === 0) distStrum(c, t, v.freqs, sd * 4, 0.26);
    if (pos === 6 || pos === 14) distStrum(c, t, v.freqs, sd * 1.4, 0.2);
    if (pos === 4 || pos === 8 || pos === 12) distStrum(c, t, v.freqs, sd * 2.4, 0.22);
    return;
  }

  // funk
  if (pos === 0 || pos === 6 || pos === 10) kick(c, t);
  if (pos === 4 || pos === 12) snare(c, t, 0.24);
  hat(c, t, pos % 4 === 0 ? 0.09 : 0.05);
  if (pos === 0 || pos === 2 || pos === 3 || pos === 6 || pos === 8 || pos === 10 || pos === 11 || pos === 14) {
    const oct = pos === 2 || pos === 8 || pos === 11;
    bassNote(c, t, v.bass * (oct ? 2 : 1), sd * 1.5, 0.3);
  }
  if (pos === 0 || pos === 3 || pos === 6 || pos === 10 || pos === 13) {
    stab(c, t, v.freqs, 0.075, pos === 0 ? 0.16 : 0.1);
  }
}

function tick() {
  if (!engine.playing) return;
  const c = ctxRef;
  while (engine.nextTime < c.currentTime + 0.14) {
    scheduleStep(engine.step, engine.nextTime);
    engine.nextTime += engine.stepDur;
    engine.step++;
  }
}

export function startJam(styleId, bpm) {
  stopJam();
  const style = JAM_STYLES[styleId] || JAM_STYLES.blues;
  const c = ensureOut();
  if (c.state === 'suspended') c.resume();
  engine.styleId = style.id;
  engine.bpm = Math.max(50, Math.min(150, Math.round(bpm || style.bpm)));
  engine.stepDur = 60 / engine.bpm / 4;
  engine.step = 0;
  engine.queue = [];
  engine.nextTime = c.currentTime + 0.15;
  engine.playing = true;
  clearInterval(engine.timer);
  engine.timer = setInterval(tick, 25);
  tick();
}

export function stopJam() {
  engine.playing = false;
  clearInterval(engine.timer);
  engine.queue = [];
}

export function isJamPlaying() {
  return engine.playing;
}

export function setJamVolume(v) {
  engine.volume = Math.max(0, Math.min(1, v));
  if (outGain) outGain.gain.value = engine.volume;
}

export function getJamVolume() {
  return engine.volume;
}

/** 当前应该高亮的小节序号（-1 表示还没到第一小节） */
export function pollJamBar() {
  if (!ctxRef) return -1;
  const now = ctxRef.currentTime;
  let bar = -1;
  while (engine.queue.length && engine.queue[0].time <= now + 0.03) {
    bar = engine.queue.shift().bar;
  }
  return bar;
}

export function getJamBpm() {
  return engine.bpm;
}

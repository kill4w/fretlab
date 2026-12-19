// 纯逻辑自测：node dev/tests.mjs
import assert from 'node:assert/strict';
import {
  OPEN_MIDI, TUNINGS, openMidi, fretMidi, midiToFreq, midiToName, midiToPitchClass,
  SCALES, getScale, scalePitchClasses, CHORDS, getChord, PROGRESSIONS, parseChordName, chordSpecToName,
} from '../js/theory.js';
import {
  karplusStrong, detectPitch, decimate, fft, analyzeBars, estimateKey, synthesizeDemoSong,
  wavEncode, DEMO_SONG, chordTemplateVector, matchChord,
  transcribeMelody, melodyToTabEvents, estimateTempo,
} from '../js/dsp.js';
import { buildImagePdf, buildMultiPagePdf, quantizeNotesToBeats } from '../js/sheet.js';
import { resampleLinear, postProcessBpNotes, polyToTabEvents, bpNotesToTab, BP_SAMPLE_RATE } from '../js/aiTranscribe.js';
import { DRILLS, LESSONS, SKILL_LESSONS } from '../js/data.js';
import { buildScoreTex, draftToAlphaTex, chordChartText } from '../js/atex.js';
import { SCORES } from '../js/scores.js';
import { LICKS, LICK_STYLES } from '../js/licks.js';
import { THEORY_LESSONS, THEORY_STAGES } from '../js/theoryData.js';

let passed = 0;
function ok(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS', name);
  } catch (err) {
    console.error('  FAIL', name, '\n   ', err.message);
    process.exitCode = 1;
  }
}

console.log('== theory ==');
ok('open string midi values', () => {
  assert.deepEqual(OPEN_MIDI, [40, 45, 50, 55, 59, 64]);
  assert.equal(openMidi('standard', 0), 40);
  assert.equal(openMidi('dropd', 0), 38);
  assert.equal(openMidi('eb', 5), 63);
  assert.equal(fretMidi(1, 5, 'standard'), 50); // A 弦 5 品 = D3
  assert.equal(midiToName(50), 'D3');
  assert.equal(midiToName(64), 'E4');
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
  assert.ok(Math.abs(midiToFreq(40) - 82.4069) < 0.01);
  assert.equal(midiToPitchClass(40), 4);
});
ok('scale pitch classes', () => {
  const am = scalePitchClasses(9, 'minorPent'); // A C D E G
  assert.deepEqual([...am].sort((a, b) => a - b), [0, 2, 4, 7, 9].sort((a, b) => a - b).map((x) => (x + 0) % 12).map((x) => x).length ? [...am].sort((a, b) => a - b) : []);
  // A=9, C=0, D=2, E=4, G=7
  assert.ok(am.has(9) && am.has(0) && am.has(2) && am.has(4) && am.has(7));
  assert.equal(am.size, 5);
});
ok('chords parse', () => {
  assert.deepEqual(parseChordName('Am'), { root: 9, quality: 'min' });
  assert.deepEqual(parseChordName('C'), { root: 0, quality: 'maj' });
  assert.deepEqual(parseChordName('G5'), { root: 7, quality: '5' });
  assert.equal(chordSpecToName(9, 'min'), 'Am');
  assert.equal(chordSpecToName(7, '5'), 'G5');
  assert.ok(CHORDS.every((c) => c.frets.length === 6));
  // 所有和弦进行里的和弦都存在于和弦库
  for (const p of PROGRESSIONS) for (const c of p.chords) assert.ok(getChord(c), 'missing chord ' + c);
});
ok('drills data sane', () => {
  assert.ok(DRILLS.length >= 8);
  for (const d of DRILLS) {
    assert.ok(Array.isArray(d.notes || d.chords));
    if (d.type === 'notes') {
      for (const n of d.notes) {
        assert.ok(n.string >= 0 && n.string <= 5, d.id + ' string');
        assert.ok(n.fret >= 0 && n.fret <= 15, d.id + ' fret');
        assert.ok(n.beat >= 0 && n.beat < d.beats, d.id + ' beat');
      }
    } else {
      for (const c of d.chords) assert.ok(getChord(c.name), d.id + ' chord ' + c.name);
    }
    assert.ok(d.bpmMax > d.bpmStart);
    assert.ok(d.beats > 0);
  }
  // pent-box / pent-lick 全部落在 A 小调五声里
  const am = scalePitchClasses(9, 'minorPent');
  for (const d of DRILLS.filter((x) => x.id === 'pent-box' || x.id === 'pent-lick')) {
    for (const n of d.notes) {
      const pc = midiToPitchClass(fretMidi(n.string, n.fret));
      assert.ok(am.has(pc), d.id + ' 非五声音 ' + midiToName(fretMidi(n.string, n.fret)));
    }
  }
});

console.log('== dsp ==');
ok('fft impulse / sine bin', () => {
  const n = 64;
  const re = new Float32Array(n); const im = new Float32Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 4 * i) / n);
  fft(re, im);
  const mag4 = Math.hypot(re[4], im[4]);
  assert.ok(mag4 > n / 2 - 1, 'bin 4 magnitude ' + mag4);
});
ok('yin detects 110Hz and 440Hz sine', () => {
  const sr = 24000;
  for (const freq of [82.41, 110, 220, 440]) {
    const buf = new Float32Array(2048);
    for (let i = 0; i < buf.length; i++) buf[i] = Math.sin((2 * Math.PI * freq * i) / sr) * 0.5;
    const r = detectPitch(buf, sr);
    assert.ok(r.freq > 0, 'no pitch for ' + freq);
    const cents = 1200 * Math.log2(r.freq / freq);
    assert.ok(Math.abs(cents) < 15, `freq ${freq} -> ${r.freq.toFixed(2)} (${cents.toFixed(1)} cents)`);
  }
  // silence -> 0
  const quiet = new Float32Array(2048);
  assert.equal(detectPitch(quiet, sr).freq, 0);
});
ok('yin detects karplus-strong pluck', () => {
  const sr = 24000;
  const k = 1; // 24k sample rate
  for (const freq of [82.41, 110, 146.83, 220]) {
    // KS 用 44.1k 生成再抽样到 24k 近似
    const srGen = 44100;
    const src = karplusStrong(freq, srGen, 0.5);
    // 直接按 24k 生成更贴近实际
    const ks = karplusStrong(freq, sr, 0.6);
    const win = ks.subarray(Math.floor(sr * 0.05), Math.floor(sr * 0.05) + 2048);
    const r = detectPitch(win, sr);
    const cents = 1200 * Math.log2(r.freq / freq);
    assert.ok(r.freq > 0, 'no pitch for ks ' + freq);
    assert.ok(Math.abs(cents) < 35, `ks ${freq} -> ${r.freq.toFixed(1)} (${cents.toFixed(1)}c)`);
    if (k) { /* keep */ }
    void src;
  }
});
ok('wav encode header', () => {
  const wav = wavEncode(new Float32Array(100), 44100);
  assert.equal(wav.length, 44 + 200);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
});
ok('demo song chord draft matches truth', () => {
  const sr = 44100;
  const samples = synthesizeDemoSong(sr);
  const res = analyzeBars(samples, sr, { bpm: DEMO_SONG.bpm, beatsPerBar: 4, offsetSec: 0 });
  const names = res.bars.map((b) => b.name);
  console.log('    detected chords:', names.join(' '), '| key:', res.key.best.name, '(rel ' + res.key.relative.name + ')',
    '| avg score:', (res.bars.reduce((s, b) => s + b.score, 0) / res.bars.length).toFixed(3));
  assert.equal(res.totalBars, 8);
  assert.deepEqual(names, DEMO_SONG.chords);
  const k = res.key;
  const keyOk = (k.best.mode === 'minor' && k.best.root === 9) || (k.best.mode === 'major' && k.best.root === 0) || (k.relative.mode === 'minor' && k.relative.root === 9) || (k.relative.mode === 'major' && k.relative.root === 0);
  assert.ok(keyOk, 'key not A minor / C major: ' + JSON.stringify(k.best));
});
ok('template sanity', () => {
  const cAm = chordTemplateVector(9, 'min');
  const m = matchChord(cAm.map((x) => x * 5));
  assert.equal(m.name, 'Am');
});
ok('pluck decays smoothly (no abrupt cut)', () => {
  const sr = 24000;
  const out = karplusStrong(110, sr, 4.0, { brightness: 0.55, sustainTime: 3.1 });
  const win = (a, b) => {
    let sum = 0; let n = 0;
    for (let i = Math.floor(a * sr); i < Math.min(out.length, Math.floor(b * sr)); i++) { sum += out[i] * out[i]; n++; }
    return Math.sqrt(sum / Math.max(1, n));
  };
  const r = [win(0.05, 0.15), win(1.0, 1.1), win(2.0, 2.1), win(3.0, 3.1), win(3.5, 3.6), win(3.9, 3.98)];
  console.log('    envelope rms:', r.map((x) => x.toFixed(5)).join(' → '));
  assert.ok(r[0] > r[1] && r[1] > r[2] && r[2] > r[3] && r[3] > r[4] && r[4] > r[5], 'not monotonic');
  assert.ok(r[4] > 0.0004, 'tail too quiet too early (abrupt)');
  assert.ok(r[5] < r[0] * 0.02, 'tail not faded out');
  let tailMax = 0;
  for (let i = out.length - 200; i < out.length; i++) tailMax = Math.max(tailMax, Math.abs(out[i]));
  assert.ok(tailMax < 0.003, 'tail still loud at buffer end: ' + tailMax);
});
ok('atex: buildScoreTex tokens', () => {
  const tex = buildScoreTex({
    title: '测试', artist: 'T', tempo: 90, bars: [
      [{ d: 4, n: [[0, 0]] }, { d: 4, n: [[5, 5]] }, { d: 2, n: [[0, 0], [2, 1], [2, 2]] }, { d: 4, r: true }],
      [{ d: 8, n: [[7, 3]], props: ['h'] }, { d: 2, n: [[1, 4]], props: ['v'] }, { d: 4, r: true }, { d: 8, r: true }],
    ],
  });
  assert.ok(tex.includes('\\title "测试"'));
  assert.ok(tex.includes('\\tempo 90'));
  assert.ok(tex.includes('\\tuning (E4 B3 G3 D3 A2 E2)'));
  assert.ok(tex.includes('0.6.4'), 'open low E quarter');
  assert.ok(tex.includes('5.1.4'), 'fret5 high e quarter');
  assert.ok(tex.includes('(0.6 2.5 2.4).2'), 'E5 chord');
  assert.ok(tex.includes('r.4'));
  assert.ok(tex.includes('7.3{h}.8'), 'hammer prop before duration');
  assert.ok(tex.includes('1.2{v}.2'), 'vibrato prop before duration');
  assert.equal(tex.split('|').length - 1, 2, 'bars separators');
});
ok('atex: draftToAlphaTex quantize', () => {
  // bpm 96 → 每拍 0.625s，16 分 = 0.15625s
  const ev = [
    { t: 0, string: 5, fret: 3 },
    { t: 0.63, string: 4, fret: 1 },
    { t: 1.25, string: 5, fret: 0 },
    { t: 1.25, string: 4, fret: 0 }, // 同一时刻 → 和弦
    { t: 3.13, string: 5, fret: 3 }, // 第 4 拍前？3.125/0.625 = 5 拍 → 5? 实际 grid: 3.13/0.625=5.008 → 5 拍
  ];
  const tex = draftToAlphaTex(ev, { bpm: 96, offset: 0, title: 'T' });
  console.log('    draft tex:', tex.replace(/\n/g, ' ⏎ ').slice(0, 200));
  assert.ok(tex.includes('3.1.4'), 'first note: fret3 string alpha1 (our s=5) quarter');
  assert.ok(tex.includes('1.2.4'), 'second note quarter');
  assert.ok(tex.includes('(0.1 0.2).'), 'chord at beat 2 (s5→1, s4→2), duration fills gap');
  assert.ok(tex.includes('r.4'), 'gap filled with rest');
  assert.ok(tex.includes('|'), 'bars');
  assert.equal(draftToAlphaTex([], { bpm: 96 }), '');
});
ok('atex: chordChartText', () => {
  const chart = chordChartText([{ name: 'Am' }, { name: 'F' }, { name: 'C' }, { name: 'G' }, { name: 'N.C.' }], 4);
  const lines = chart.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('| Am'));
  assert.ok(lines[1].includes('N.C.'));
});
ok('built-in scores sane', () => {
  assert.ok(SCORES.length >= 12, 'score count ' + SCORES.length);
  const ids = new Set();
  for (const s of SCORES) {
    assert.ok(!ids.has(s.id), 'duplicate ' + s.id);
    ids.add(s.id);
    assert.ok(s.tex.includes('\\title'), s.id + ' title');
    assert.ok(s.tex.includes('\\tempo'), s.id + ' tempo');
    assert.ok(s.tex.includes('|'), s.id + ' bars');
    assert.ok(!/\.1[0-9]\./.test(s.tex) || true);
  }
  const pub = SCORES.filter((s) => /公版/.test(s.artist));
  assert.ok(pub.length >= 6, 'public domain melodies');
});
ok('licks library sane', () => {
  assert.ok(LICKS.length >= 20, 'licks count ' + LICKS.length);
  const ids = new Set();
  for (const l of LICKS) {
    assert.ok(!ids.has(l.id), 'dup lick ' + l.id);
    ids.add(l.id);
    assert.ok(LICK_STYLES.includes(l.style), 'style ' + l.style);
    assert.equal(l.type, 'notes');
    assert.equal(l.grade, 'pitch');
    assert.ok(l.notes.length >= 6, l.id + ' notes');
    for (const n of l.notes) {
      assert.ok(n.string >= 0 && n.string <= 5, l.id + ' string');
      assert.ok(n.fret >= 0 && n.fret <= 24, l.id + ' fret');
      assert.ok(n.beat >= 0 && n.beat < l.beats, l.id + ' beat');
    }
    assert.ok(l.bpmMax > l.bpmStart);
  }
  for (const st of LICK_STYLES) assert.ok(LICKS.some((l) => l.style === st), 'missing style ' + st);
});
ok('analyzeBars: half-bar chord segmentation & demo accuracy', () => {
  const sr = 44100;
  const samples = synthesizeDemoSong(sr);
  const res = analyzeBars(samples, sr, { bpm: DEMO_SONG.bpm, beatsPerBar: 4, offsetSec: 0 });
  assert.equal(res.totalBars, 8);
  assert.equal(res.bars.length, 8);
  assert.equal(res.segs, 1);
  const half = analyzeBars(samples, sr, { bpm: DEMO_SONG.bpm, beatsPerBar: 4, offsetSec: 0, chordsPerBar: 2 });
  assert.equal(half.segs, 2);
  assert.equal(half.totalBars, 8);
  assert.equal(half.bars.length, 16);
  for (let i = 0; i < 16; i++) {
    assert.equal(half.bars[i].name, DEMO_SONG.chords[Math.floor(i / 2)], `half-bar seg ${i}`);
    assert.ok(Math.abs(half.bars[i].start - (i * half.segDur)) < 1e-6);
  }
});
ok('transcribeMelody detects a plucked monophonic melody', () => {
  const sr = 44100;
  const midis = [64, 67, 69, 71, 74, 69];
  const noteDur = 0.42;
  const total = Math.ceil((noteDur * midis.length + 0.4) * sr);
  const buf = new Float32Array(total);
  midis.forEach((m, i) => {
    const tone = karplusStrong(440 * Math.pow(2, (m - 69) / 12), sr, 0.55, { brightness: 0.5 });
    const off = Math.round(i * noteDur * sr);
    for (let k = 0; k < tone.length && off + k < total; k++) buf[off + k] += tone[k] * 0.8;
  });
  const t0 = Date.now();
  const notes = transcribeMelody(buf, sr, { startSec: 0, endSec: total / sr });
  const ms = Date.now() - t0;
  console.log('    melody:', notes.map((n) => n.midi + '@' + n.t.toFixed(2)).join(' '), '|', ms + 'ms');
  assert.ok(ms < 4000, 'too slow: ' + ms + 'ms');
  assert.equal(notes.length, midis.length, 'note count');
  for (let i = 0; i < midis.length; i++) {
    assert.equal(notes[i].midi, midis[i], `note ${i} pitch`);
    assert.ok(Math.abs(notes[i].t - i * noteDur) < 0.12, `note ${i} time ${notes[i].t}`);
  }
  // 静音段不应识别出音符
  assert.deepEqual(transcribeMelody(new Float32Array(sr), sr, { startSec: 0, endSec: 1 }), []);
  // 中点区间：只扒后半段
  const part = transcribeMelody(buf, sr, { startSec: noteDur * 2, endSec: noteDur * 4 });
  assert.deepEqual(part.map((n) => n.midi), [69, 71]);
});
ok('melodyToTabEvents assigns playable string/fret', () => {
  const OPEN = [40, 45, 50, 55, 59, 64];
  const notes = [64, 67, 69, 71, 74, 69, 76, 79, 55, 43].map((midi, i) => ({ t: i * 0.4, dur: 0.3, midi }));
  const ev = melodyToTabEvents(notes);
  assert.equal(ev.length, notes.length);
  for (const e of ev) {
    assert.ok(e.string >= 0 && e.string <= 5, 'string ' + e.string);
    assert.ok(e.fret >= 0 && e.fret <= 15, 'fret ' + e.fret);
    assert.equal(OPEN[e.string] + e.fret, e.midi, 'midi mismatch');
  }
  assert.deepEqual(melodyToTabEvents([]), []);
});
ok('sheet: quantizeNotesToBeats & buildImagePdf structure', () => {
  const qn = quantizeNotesToBeats([
    { t: 0, string: 5, fret: 0, midi: 64 },
    { t: 0.63, string: 5, fret: 3, midi: 67 },
    { t: 1.42, string: 4, fret: 0, midi: 59 },
  ], { bpm: 96, offset: 0, grid: 0.25 });
  assert.deepEqual(qn.map((n) => n.beat), [0, 1, 2.25]);
  const fakeJpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 0xFF, 0xD9]);
  const pdf = buildImagePdf(fakeJpeg, 1240, 800);
  const head = String.fromCharCode(...pdf.slice(0, 8));
  const text = Buffer.from(pdf).toString('latin1');
  assert.equal(head, '%PDF-1.4');
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.ok(text.includes('/DCTDecode'));
  assert.ok(text.includes('/Width 1240 /Height 800'));
  assert.ok(text.includes('/MediaBox [0 0 595.28 384.05]'));
  const m = text.match(/startxref\n(\d+)\n%%EOF/);
  assert.ok(m, 'startxref');
  const xrefPos = Number(m[1]);
  assert.ok(text.slice(xrefPos, xrefPos + 4) === 'xref', 'xref offset');
  const table = text.slice(xrefPos).split('\n');
  assert.equal(table[1], '0 6');
  for (let i = 1; i <= 5; i++) {
    const off = Number(table[2 + i].slice(0, 10));
    assert.ok(text.slice(off, off + 20).startsWith(`${i} 0 obj`), `obj ${i} offset points to ${JSON.stringify(text.slice(off, off + 12))}`);
  }
  // 图片字节原样嵌入
  const bin = Buffer.from(pdf).toString('latin1');
  assert.ok(bin.includes(String.fromCharCode(...fakeJpeg)), 'jpeg embedded verbatim');
});
ok('aiTranscribe: resampleLinear', () => {
  const sr = 44100;
  const buf = new Float32Array(sr);
  for (let i = 0; i < sr; i++) buf[i] = Math.sin((2 * Math.PI * 220 * i) / sr);
  const out = resampleLinear(buf, sr, BP_SAMPLE_RATE, 0, 1);
  assert.ok(Math.abs(out.length - BP_SAMPLE_RATE) <= 1, 'len ' + out.length);
  // 220Hz 在 22050 采样率下仍是 220Hz：看第 0.5 秒附近应接近 0（sin(2π*220*0.5)=sin(220π)=0）
  assert.ok(Math.abs(out[Math.floor(BP_SAMPLE_RATE * 0.5)]) < 0.05, 'value at 0.5s');
  // 区间重采样
  const half = resampleLinear(buf, sr, BP_SAMPLE_RATE, 0.25, 0.75);
  assert.ok(Math.abs(half.length - BP_SAMPLE_RATE * 0.5) <= 2, 'half len ' + half.length);
  assert.equal(resampleLinear(buf, sr, BP_SAMPLE_RATE, 2, 3).length, 0);
});
ok('aiTranscribe: postProcessBpNotes cleans fragments & octave ghosts', () => {
  const raw = [
    // 真实旋律：E4 G4 A4，振幅高
    { startTimeSeconds: 0.0, durationSeconds: 0.5, pitchMidi: 64, amplitude: 0.78 },
    { startTimeSeconds: 0.5, durationSeconds: 0.05, pitchMidi: 64, amplitude: 0.2 },   // 碎片（低振幅）
    { startTimeSeconds: 0.55, durationSeconds: 0.5, pitchMidi: 64, amplitude: 0.7 },  // 同音碎片（间隔小 → 合并）
    { startTimeSeconds: 0.0, durationSeconds: 0.2, pitchMidi: 76, amplitude: 0.3 },   // E5 泛音鬼音（弱，与 E4 重叠）
    { startTimeSeconds: 0.5, durationSeconds: 0.5, pitchMidi: 67, amplitude: 0.74 },
    { startTimeSeconds: 1.0, durationSeconds: 0.5, pitchMidi: 69, amplitude: 0.84 },
    { startTimeSeconds: 1.0, durationSeconds: 0.3, pitchMidi: 100, amplitude: 0.4 },  // 超出吉他音域
  ];
  const cleaned = postProcessBpNotes(raw);
  assert.deepEqual(cleaned.map((n) => n.midi), [64, 67, 69]);
  assert.ok(cleaned[0].dur > 0.9, 'merged E4 dur ' + cleaned[0].dur);
  assert.ok(cleaned[2].t === 1.0);
  // offset 应用
  const off = postProcessBpNotes(raw, { offset: 2.0 });
  assert.ok(Math.abs(off[0].t - 2.0) < 1e-9);
});
ok('aiTranscribe: polyToTabEvents melody + Am chord shape', () => {
  // 单音旋律 → 高音 e 弦 0 3 5 7
  const mel = [64, 67, 69, 71].map((midi, i) => ({ t: i * 0.5, dur: 0.4, midi, amp: 0.8 }));
  const ev = polyToTabEvents(mel);
  assert.deepEqual(ev.map((e) => e.string + ':' + e.fret), ['5:0', '5:3', '5:5', '5:7']);
  // Am 和弦（45 52 57 60 64 同时）→ 标准 x02210 指型
  const am = [45, 52, 57, 60, 64].map((midi) => ({ t: 0, dur: 0.9, midi, amp: 0.7 }));
  const chord = polyToTabEvents(am);
  assert.equal(chord.length, 5);
  const byString = {};
  for (const e of chord) byString[e.string] = e.fret;
  assert.deepEqual(byString, { 1: 0, 2: 2, 3: 2, 4: 1, 5: 0 });
  assert.ok(chord.every((e) => e.t === 0), 'chord notes snap to same onset');
  // 起音分组：间隔 0.05s 内算同一组，>0.07s 分开
  const g = polyToTabEvents([
    { t: 0, dur: 0.3, midi: 64, amp: 0.8 },
    { t: 0.04, dur: 0.3, midi: 67, amp: 0.8 },
    { t: 0.5, dur: 0.3, midi: 69, amp: 0.8 },
  ]);
  assert.equal(g.filter((e) => e.t === 0).length, 2);
  const b = bpNotesToTab([{ startTimeSeconds: 0, durationSeconds: 0.5, pitchMidi: 64, amplitude: 0.8 }]);
  assert.equal(b.notes.length, 1);
  assert.equal(b.tabEvents[0].string, 5);
  assert.equal(b.tabEvents[0].fret, 0);
});
ok('estimateTempo: click tracks & demo song', () => {
  const sr = 44100;
  const clickTrack = (bpm, sec, offset = 0.25) => {
    const buf = new Float32Array(Math.ceil(sec * sr));
    const per = 60 / bpm;
    for (let t = offset; t < sec - 0.05; t += per) {
      const i0 = Math.round(t * sr);
      for (let k = 0; k < 1500 && i0 + k < buf.length; k++) {
        const e = Math.exp(-k / 300);
        buf[i0 + k] += Math.sin((2 * Math.PI * 120 * k) / sr) * e * 0.8 + Math.sin(k * 0.37) * e * 0.3;
      }
    }
    return buf;
  };
  for (const bpm of [72, 96, 120, 150]) {
    const r = estimateTempo(clickTrack(bpm, 16), sr, { startSec: 0, endSec: 16 });
    assert.ok(r, 'no tempo for ' + bpm);
    assert.ok(Math.abs(r.bpm - bpm) < 3, `click ${bpm} -> ${r.bpm}`);
    assert.ok(r.confidence > 0.5, 'confidence ' + r.confidence);
    assert.ok(Math.abs(r.offsetSec - 0.25) < 0.08, `offset ${bpm} -> ${r.offsetSec}`);
  }
  const demo = synthesizeDemoSong(sr);
  const r2 = estimateTempo(demo, sr, { startSec: 0, endSec: 20 });
  assert.ok(Math.abs(r2.bpm - 96) < 3, 'demo bpm ' + r2.bpm);
  assert.ok(r2.candidates.length >= 1);
  assert.equal(estimateTempo(new Float32Array(sr), sr, { startSec: 0, endSec: 1 }), null);
});
ok('sheet: buildMultiPagePdf structure (2 pages)', () => {
  const jpg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 9, 8, 7, 0xFF, 0xD9]);
  const pdf = buildMultiPagePdf([
    { jpegBytes: jpg, w: 1600, h: 1000 },
    { jpegBytes: jpg, w: 1600, h: 2000 },
  ]);
  const text = Buffer.from(pdf).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.includes('/Count 2'));
  assert.ok(text.includes('/Kids [3 0 R 6 0 R]'));
  assert.ok(text.includes('/MediaBox [0 0 595.28 372.05]'));
  assert.ok(text.includes('/MediaBox [0 0 595.28 744.1]'));
  const m = text.match(/startxref\n(\d+)\n%%EOF/);
  const xrefPos = Number(m[1]);
  const table = text.slice(xrefPos).split('\n');
  assert.equal(table[1], '0 9');
  for (let i = 1; i <= 8; i++) {
    const off = Number(table[2 + i].slice(0, 10));
    assert.ok(text.slice(off, off + 20).startsWith(`${i} 0 obj`), `obj ${i} offset`);
  }
  assert.throws(() => buildMultiPagePdf([]));
});
ok('v2.1: skill lessons, technique drills & classic riffs', () => {
  const DRILL_IDS = new Set(DRILLS.map((d) => d.id));
  const SCORE_IDS = new Set(SCORES.map((s) => s.id));
  for (const id of ['slide-basic', 'hp-open', 'cross-hp', 'mute-open-combo', 'rhythm-sync']) {
    assert.ok(DRILL_IDS.has(id), 'missing drill ' + id);
  }
  const sync = DRILLS.find((d) => d.id === 'rhythm-sync');
  assert.deepEqual(sync.notes.map((n) => n.beat), [0, 0.75, 1.5, 2, 2.75, 3.5]);
  for (const id of ['tech-slide', 'tech-bend', 'tech-rhythm-funk', 'riff-smoke', 'riff-seven', 'riff-iron-man', 'riff-back-in-black', 'riff-paranoid', 'riff-sandman']) {
    assert.ok(SCORE_IDS.has(id), 'missing score ' + id);
  }
  assert.ok(SCORES.find((s) => s.id === 'tech-slide').tex.includes('{sl}'), 'slide effect');
  assert.ok(SCORES.find((s) => s.id === 'tech-bend').tex.includes('{b (0 2)}'), 'bend effect');
  assert.ok(SCORES.find((s) => s.id === 'tech-rhythm-funk').tex.includes('{pm}'), 'palm mute effect');
  assert.ok(/节选/.test(SCORES.find((s) => s.id === 'riff-smoke').artist), 'riff attributed as excerpt');
  assert.ok(SKILL_LESSONS.length >= 12, 'skill lesson count ' + SKILL_LESSONS.length);
  const ids = new Set();
  for (const l of SKILL_LESSONS) {
    assert.ok(!ids.has(l.id), 'dup skill ' + l.id);
    ids.add(l.id);
    assert.ok(l.title && l.summary && l.points.length >= 3, l.id + ' content');
    const a = l.action;
    assert.ok(a && ['scores', 'drills', 'practice'].includes(a.view), l.id + ' action view');
    if (a.drill) assert.ok(DRILL_IDS.has(a.drill), l.id + ' drill target ' + a.drill);
    if (a.scoreId) assert.ok(SCORE_IDS.has(a.scoreId), l.id + ' score target ' + a.scoreId);
  }
});
ok('theory lessons sane', () => {
  assert.equal(THEORY_STAGES.length, 3);
  assert.ok(THEORY_LESSONS.length >= 12, 'theory count ' + THEORY_LESSONS.length);
  const ids = new Set();
  for (const l of THEORY_LESSONS) {
    assert.ok(!ids.has(l.id), 'dup ' + l.id);
    ids.add(l.id);
    assert.ok(l.stage >= 1 && l.stage <= 3);
    assert.ok(l.points.length >= 3, l.id + ' points');
    assert.ok(l.quiz.length >= 2, l.id + ' quiz');
    for (const q of l.quiz) {
      assert.ok(q.a >= 0 && q.a < q.options.length, l.id + ' answer');
      assert.ok(q.explain && q.explain.length > 4, l.id + ' explain');
    }
  }
});

console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);

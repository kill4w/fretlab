// 乐理数据与工具（纯函数，浏览器和 Node 都能用）

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const SOLFEGE = ['do', '#do', 're', '#re', 'mi', 'fa', '#fa', 'sol', '#sol', 'la', '#la', 'si'];

// 六根弦从粗到细（低音 E → 高音 e）的标准定弦 MIDI 音高
export const OPEN_MIDI = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4
export const STRING_NAMES = ['E', 'A', 'D', 'G', 'B', 'e'];
export const STRING_LABELS = ['6弦 E', '5弦 A', '4弦 D', '3弦 G', '2弦 B', '1弦 e'];

export const TUNINGS = {
  standard: { label: '标准调弦 E A D G B e', offsets: [0, 0, 0, 0, 0, 0] },
  dropd: { label: 'Drop D (D A D G B e)', offsets: [-2, 0, 0, 0, 0, 0] },
  eb: { label: '降半音 Eb Ab Db Gb Bb eb', offsets: [-1, -1, -1, -1, -1, -1] },
  dstd: { label: 'D 标准 D G C F A d', offsets: [-2, -2, -2, -2, -2, -2] },
};

export function openMidi(tuning = 'standard', stringIdx = 0) {
  const t = TUNINGS[tuning] || TUNINGS.standard;
  return OPEN_MIDI[stringIdx] + t.offsets[stringIdx];
}

export function fretMidi(stringIdx, fret, tuning = 'standard') {
  return openMidi(tuning, stringIdx) + fret;
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}

export function midiToPitchClass(midi) {
  return ((midi % 12) + 12) % 12;
}

export function midiToName(midi) {
  const octave = Math.floor(midi / 12) - 1;
  return NOTE_NAMES[midiToPitchClass(midi)] + octave;
}

export function pcName(pc, useSolfege = false) {
  return useSolfege ? SOLFEGE[((pc % 12) + 12) % 12] : NOTE_NAMES[((pc % 12) + 12) % 12];
}

export function sfxToPc(name) {
  const map = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
  return map[name] != null ? map[name] : 0;
}

export const SCALES = [
  { id: 'minorPent', name: '小调五声', intervals: [0, 3, 5, 7, 10], hint: '摇滚 / 布鲁斯最常用，怎么弹都不太难听' },
  { id: 'majorPent', name: '大调五声', intervals: [0, 2, 4, 7, 9], hint: '明亮、流行的味道' },
  { id: 'major', name: '自然大调', intervals: [0, 2, 4, 5, 7, 9, 11], hint: 'do re mi fa sol la si' },
  { id: 'minor', name: '自然小调', intervals: [0, 2, 3, 5, 7, 8, 10], hint: '忧郁，金属乐常用底色' },
  { id: 'blues', name: '布鲁斯音阶', intervals: [0, 3, 5, 6, 7, 10], hint: '小调五声加一个“蓝调音”(#4)' },
];

export function getScale(id) {
  return SCALES.find((s) => s.id === id) || SCALES[0];
}

export function scalePitchClasses(rootPc, scaleId) {
  const sc = getScale(scaleId);
  const set = new Set();
  for (const iv of sc.intervals) set.add(((rootPc + iv) % 12 + 12) % 12);
  return set;
}

export function scaleNoteNames(rootPc, scaleId, useSolfege = false) {
  return getScale(scaleId).intervals.map((iv) => pcName(rootPc + iv, useSolfege));
}

// ---------- 和弦 ----------
// frets 按 6 弦→1 弦（低音 E → 高音 e）：-1 表示不弹，0 空弦，n 表示第 n 品
export const CHORDS = [
  // 开放和弦
  { id: 'C', name: 'C', group: 'open', frets: [-1, 3, 2, 0, 1, 0] },
  { id: 'G', name: 'G', group: 'open', frets: [3, 2, 0, 0, 0, 3] },
  { id: 'D', name: 'D', group: 'open', frets: [-1, -1, 0, 2, 3, 2] },
  { id: 'A', name: 'A', group: 'open', frets: [-1, 0, 2, 2, 2, 0] },
  { id: 'E', name: 'E', group: 'open', frets: [0, 2, 2, 1, 0, 0] },
  { id: 'Em', name: 'Em', group: 'open', frets: [0, 2, 2, 0, 0, 0] },
  { id: 'Am', name: 'Am', group: 'open', frets: [-1, 0, 2, 2, 1, 0] },
  { id: 'Dm', name: 'Dm', group: 'open', frets: [-1, -1, 0, 2, 3, 1] },
  { id: 'F', name: 'F', group: 'open', frets: [1, 3, 3, 2, 1, 1], barre: { fret: 1, from: 0, to: 5 } },
  // 七和弦
  { id: 'A7', name: 'A7', group: 'seven', frets: [-1, 0, 2, 0, 2, 0] },
  { id: 'D7', name: 'D7', group: 'seven', frets: [-1, -1, 0, 2, 1, 2] },
  { id: 'E7', name: 'E7', group: 'seven', frets: [0, 2, 0, 1, 0, 0] },
  { id: 'G7', name: 'G7', group: 'seven', frets: [3, 2, 0, 0, 0, 1] },
  // 强力和弦（根音 + 五度）
  { id: 'E5', name: 'E5', group: 'power', frets: [0, 2, 2, -1, -1, -1] },
  { id: 'A5', name: 'A5', group: 'power', frets: [-1, 0, 2, 2, -1, -1] },
  { id: 'D5', name: 'D5', group: 'power', frets: [-1, -1, 0, 2, 3, -1] },
  { id: 'G5', name: 'G5', group: 'power', frets: [3, 5, 5, -1, -1, -1] },
  { id: 'C5', name: 'C5', group: 'power', frets: [-1, 3, 5, 5, -1, -1] },
];

export const CHORD_GROUPS = [
  { id: 'open', label: '开放和弦' },
  { id: 'seven', label: '七和弦' },
  { id: 'power', label: '强力和弦' },
];

export function getChord(id) {
  return CHORDS.find((c) => c.id === id) || null;
}

export const PROGRESSIONS = [
  { id: 'pop', name: '流行四和弦', desc: 'G – D – Em – C，无数流行歌的底子', chords: ['G', 'D', 'Em', 'C'], bpm: 84 },
  { id: 'folk', name: '民谣走向', desc: 'C – G – Am – F，弹唱常客', chords: ['C', 'G', 'Am', 'F'], bpm: 82 },
  { id: 'rock', name: '摇滚强力和弦', desc: 'E5 – G5 – A5 – E5，失真一开就带感', chords: ['E5', 'G5', 'A5', 'E5'], bpm: 100 },
  { id: 'blues', name: '布鲁斯 12 小节（简化）', desc: 'A7 – D7 – A7 – E7，即兴最好的练习场', chords: ['A7', 'D7', 'A7', 'E7'], bpm: 88 },
];

// 和弦名 → 根音音级 + 性质（用于扒歌分析、和弦显示）
export const QUALITY_SUFFIX = { maj: '', min: 'm', '5': '5' };

export function parseChordName(name) {
  if (!name || /^(N\.?C\.?|无)$/i.test(name)) return null;
  let m = name.match(/^([A-G][#b]?)(m|min|5)?$/);
  if (!m) return null;
  const root = sfxToPc(m[1]);
  const q = m[2] === 'm' || m[2] === 'min' ? 'min' : m[2] === '5' ? '5' : 'maj';
  return { root, quality: q };
}

export function chordSpecToName(rootPc, quality) {
  return NOTE_NAMES[((rootPc % 12) + 12) % 12] + (QUALITY_SUFFIX[quality] ?? '');
}

export function chordSpecKey(rootPc, quality) {
  return rootPc + ':' + quality;
}

export function parseChordKey(key) {
  const [r, q] = String(key).split(':');
  return { root: Number(r) || 0, quality: q === 'min' || q === '5' ? q : 'maj' };
}

// 每个和弦对应的 MIDI 音（用于试听 / 草稿播放）
export function chordMidiNotes(frets) {
  const notes = [];
  for (let s = 0; s < 6; s++) {
    if (frets[s] >= 0) notes.push(OPEN_MIDI[s] + frets[s]);
  }
  return notes;
}

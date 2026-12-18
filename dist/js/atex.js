// alphaTex 构造工具（纯函数，可在 Node 里单测）

const DUR_BEATS = { 1: 4, 2: 2, 4: 1, 8: 0.5, 16: 0.25 };
const DUR_LIST = [[4, 1], [2, 2], [1, 4], [0.5, 8], [0.25, 16]];

function clampDur(d) {
  return DUR_BEATS[d] ? d : 4;
}

function beatToken(beat) {
  const d = clampDur(beat.d);
  if (beat.r || !beat.n || !beat.n.length) return `r.${d}`;
  // 内部弦号：0=低音 E … 5=高音 e；alphaTex 弦号 6=低音 E … 1=高音 e
  const notes = beat.n.map(([fret, s]) => `${fret}.${6 - s}`);
  const props = beat.props && beat.props.length ? `{${beat.props.join(' ')}}` : '';
  // 单音符：技巧属性（如 {h}/{v}）必须写在音符后面、时值前面（如 5.4{h}.8），否则会被当成节拍属性而报错
  if (notes.length === 1) return `${notes[0]}${props}.${d}`;
  return `(${notes.join(' ')}).${d}`;
}

/** 把结构化谱数据拼成 alphaTex 文本。bars: 每小节若干拍，拍 = {d:4, n:[[fret,stringIdx],...]} 或 {d:4, r:true} */
export function buildScoreTex(spec) {
  const {
    title = '未命名',
    artist = '',
    tempo = 90,
    ts = [4, 4],
    tuning = 'E4 B3 G3 D3 A2 E2',
    bars = [],
  } = spec;
  const head = [];
  head.push(`\\title "${String(title).replace(/"/g, "'")}"`);
  if (artist) head.push(`\\artist "${String(artist).replace(/"/g, "'")}"`);
  head.push(`\\tempo ${Math.round(tempo)}`);
  head.push(`\\ts (${ts[0]} ${ts[1]})`);
  head.push(`\\tuning (${tuning})`);
  const barStrs = bars.map((bar) => bar.map(beatToken).join(' '));
  const lines = [];
  for (let i = 0; i < barStrs.length; i += 4) {
    lines.push(barStrs.slice(i, i + 4).join(' | ') + ' |');
  }
  return head.join('\n') + '\n' + lines.join('\n') + '\n';
}

function durForBeats(beats) {
  for (const [b, d] of DUR_LIST) {
    if (beats >= b - 1e-6) return { beats: b, d };
  }
  return { beats: 0.25, d: 16 };
}

/**
 * 听写草稿 → alphaTex 六线谱：
 * 按 BPM 把每个音的录制时间量化到 16 分音符网格，同一格的音合成和弦，
 * 按 4/4 切小节，空隙补休止符。
 */
export function draftToAlphaTex(events, { bpm = 96, offset = 0, title = '听写草稿', artist = '' } = {}) {
  const spb = 60 / bpm;
  const evs = (events || [])
    .filter((e) => e && Number.isFinite(e.t) && Number.isFinite(e.fret) && Number.isFinite(e.string))
    .map((e) => ({
      t: e.t,
      fret: Math.max(0, Math.min(24, Math.round(e.fret))),
      string: Math.max(0, Math.min(5, Math.round(e.string))),
    }))
    .sort((a, b) => a.t - b.t);
  if (!evs.length) return '';

  const grid = (t) => Math.max(0, Math.round((((t - offset) / spb) / 0.25))) * 0.25;

  // 同一 16 分格合成一个拍（和弦）
  const groups = [];
  for (const e of evs) {
    const pos = grid(e.t);
    const last = groups[groups.length - 1];
    if (last && Math.abs(last.pos - pos) < 1e-6) {
      if (!last.notes.some((n) => n[0] === e.fret && n[1] === e.string)) last.notes.push([e.fret, e.string]);
    } else {
      groups.push({ pos, notes: [[e.fret, e.string]] });
    }
  }

  const beats = [];
  let cursor = 0;
  const pushRests = (lenBeats) => {
    let rem = Math.round(lenBeats * 4) / 4;
    while (rem > 1e-6) {
      const pick = durForBeats(rem);
      beats.push({ r: true, d: pick.d });
      rem -= pick.beats;
    }
  };
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const start = Math.max(g.pos, cursor);
    if (start > cursor + 1e-6) pushRests(start - cursor);
    const nextPos = i + 1 < groups.length ? groups[i + 1].pos : start + 1;
    const gap = Math.max(0.25, nextPos - start);
    const pick = durForBeats(gap);
    beats.push({ n: g.notes, d: pick.d });
    cursor = start + pick.beats;
  }

  // 按 4/4 切小节；放不下的拍先补休止把当前小节填满
  const bars = [];
  let cur = [];
  let sum = 0;
  const fillBar = () => {
    let rem = 4 - sum;
    while (rem > 1e-6) {
      const pick = durForBeats(rem);
      cur.push({ r: true, d: pick.d });
      rem -= pick.beats;
    }
    sum = 4;
  };
  for (const b of beats) {
    const db = DUR_BEATS[clampDur(b.d)];
    if (sum + db > 4 + 1e-6) {
      if (cur.length) {
        fillBar();
        bars.push(cur);
        cur = [];
        sum = 0;
      } else if (db > 4) {
        // 单拍超过一小节（理论上不会出现）：降级为全音符
        b.d = 1;
      }
    }
    cur.push(b);
    sum += DUR_BEATS[clampDur(b.d)];
  }
  if (cur.length) {
    fillBar();
    bars.push(cur);
  }
  return buildScoreTex({ title, artist, tempo: bpm, bars });
}

/** 和弦草稿 → 简单的和弦谱文本（每行 perRow 小节） */
export function chordChartText(bars, perRow = 4) {
  if (!bars || !bars.length) return '';
  const names = bars.map((b) => (b.name || 'N.C.').padEnd(6));
  const lines = [];
  for (let i = 0; i < names.length; i += perRow) {
    lines.push('| ' + names.slice(i, i + perRow).join('| ') + '|');
  }
  return lines.join('\n');
}

export { DUR_BEATS };

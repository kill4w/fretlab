// 跟弹练习：逐音跟弹 + 麦克风判对错 + 速度阶梯
import {
  openMidi, midiToFreq, midiToName, STRING_NAMES, getChord,
} from '../theory.js';
import {
  getCtx, resumeAudio, pluck, strumFrets, click, enableMic, isMicOn, readMicFrameDecimated,
  getMicSampleRate, stopMic,
} from '../audio.js';
import { detectPitch } from '../dsp.js';
import { DRILLS, getDrill } from '../data.js';
import { LICKS, LICK_STYLES, getLick } from '../licks.js';
import { chordDiagramSVG } from '../fretboard.js';
import * as store from '../store.js';
import { clamp, esc } from '../util.js';

const LOOKAHEAD = 0.18;

export function mount(root, app) {
  const state = {
    drillId: null,
    bpm: 70,
    passStreak: 0,
    playing: false,
    grading: false,
    loop: true,
    timer: 0,
    raf: 0,
    cycleIndex: 0,
    nextCycleStart: Infinity,
    cycles: [],
    queue: [],
    prevCol: -1,
    display: null,
    finalMsg: '',
    frameCount: 0,
    countInLeft: 0,
    liveSig: '',
    listMode: 'basic', // 'basic' 基础练习 | 'licks' 风格乐句
  };

  root.innerHTML = `
    <div class="view-head">
      <div>
        <p class="eyebrow">PLAY-ALONG</p>
        <h2>跟弹练习</h2>
        <p class="view-sub">先听示范跟着弹；开了麦克风判定后，每个音的音高和拍子都会被检查。连续两遍达标自动提速。除了基础练习，还有 20 条布鲁斯 / 摇滚 / 五声 / 放克乐句。</p>
      </div>
    </div>
    <div class="drill-layout">
      <aside class="drill-list card" id="drList" aria-label="练习句列表">
        <div class="seg-tabs" id="drListTabs">
          <button type="button" class="seg-btn" data-list="basic">基础练习</button>
          <button type="button" class="seg-btn" data-list="licks">风格乐句</button>
        </div>
        <div id="drListBody"></div>
      </aside>
      <section class="card drill-main" id="drMain"></section>
    </div>
  `;

  const drList = root.querySelector('#drList');
  const drListBody = root.querySelector('#drListBody');
  const drListTabs = root.querySelector('#drListTabs');
  const drMain = root.querySelector('#drMain');
  const cleanups = [];

  function currentDrill() {
    return getDrill(state.drillId) || getLick(state.drillId);
  }

  function colsOf(drill) {
    const src = drill.type === 'chords' ? drill.chords : drill.notes;
    return [...src].sort((a, b) => a.beat - b.beat);
  }

  function renderList() {
    drListTabs.querySelectorAll('.seg-btn').forEach((b) => {
      const active = b.dataset.list === state.listMode;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    if (state.listMode === 'licks') {
      drListBody.innerHTML = LICK_STYLES.map((st) => `
        <div class="drill-group">
          <span class="drill-group-label">${esc(st)}</span>
          ${LICKS.filter((d) => d.style === st).map((d) => {
            const stat = store.getDrillStat(d.id);
            return `<button type="button" class="drill-item${d.id === state.drillId ? ' is-active' : ''}" data-drill="${d.id}">
              <span class="drill-item-title">${esc(d.title)}</span>
              <span class="drill-item-meta">${d.bpmStart} BPM 起${stat && stat.bestBpm ? ` · 最高 ${stat.bestBpm}` : ''}</span>
            </button>`;
          }).join('')}
        </div>
      `).join('');
      return;
    }
    const groups = ['初级', '中级', '进阶'];
    drListBody.innerHTML = groups.map((g) => `
      <div class="drill-group">
        <span class="drill-group-label">${g}</span>
        ${DRILLS.filter((d) => d.level === g).map((d) => {
          const stat = store.getDrillStat(d.id);
          return `<button type="button" class="drill-item${d.id === state.drillId ? ' is-active' : ''}" data-drill="${d.id}">
            <span class="drill-item-title">${esc(d.title)}</span>
            <span class="drill-item-meta">${d.grade === 'pitch' ? '麦克风判定' : '跟弹示范'}${stat && stat.bestBpm ? ` · 最高 ${stat.bestBpm} BPM` : ''}</span>
          </button>`;
        }).join('')}
      </div>
    `).join('');
  }

  function buildTabHTML(drill) {
    const cols = colsOf(drill);
    if (drill.type === 'chords') {
      return `<div class="chord-strip">${cols.map((c, ci) => `<span class="chord-step" data-col="${ci}">${esc(c.name)}<i>${c.beats} 拍</i></span>`).join('')}</div>`;
    }
    let html = '<div class="tab-block">';
    for (let row = 0; row < 6; row++) {
      const sIdx = 5 - row;
      html += `<div class="tab-row"><span class="tab-str">${STRING_NAMES[sIdx]}</span>`;
      cols.forEach((n, ci) => {
        const here = n.string === sIdx;
        const text = here ? `${n.fret}${n.bend ? `<i>推${n.bend}</i>` : ''}` : '';
        html += `<span class="tab-cell${here ? ' has-note' : ''}" data-col="${ci}">${text}</span>`;
      });
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function renderDetail() {
    const drill = currentDrill();
    if (!drill) return;
    const stat = store.getDrillStat(drill.id);
    state.bpm = stat && stat.currentBpm ? clamp(stat.currentBpm, drill.bpmStart, drill.bpmMax) : drill.bpmStart;

    drMain.innerHTML = `
      <div class="drill-head">
        <span class="badge">${esc(drill.level)}</span>
        <h3>${esc(drill.title)}</h3>
        <span class="drill-bpm">BPM <b id="drBpm">${state.bpm}</b></span>
      </div>
      <p class="drill-desc">${esc(drill.desc)}</p>
      <div class="drill-tab" id="drTab">${buildTabHTML(drill)}</div>
      ${drill.grade === 'pitch' ? '<div class="note-dots" id="drDots" aria-hidden="true"></div>' : ''}
      <div class="drill-controls">
        <button class="btn btn-accent" id="drPlay" type="button">播放</button>
        <button class="btn" id="drMic" type="button">开启麦克风判定</button>
        <label class="check"><input type="checkbox" id="drLoop" checked> 循环</label>
        <button class="btn btn-sm" id="drReset" type="button" title="回到这条练习的起始速度">重置速度</button>
      </div>
      <div class="drill-live" id="drLive" aria-live="polite">点“播放”先听一遍示范；戴耳机、把麦克风对着音箱/吉他，开启判定后开弹。</div>
      <p class="hint">${esc(drill.tip)}</p>
      <div class="drill-chord-view" id="drChordView" hidden></div>
    `;

    const playBtn = drMain.querySelector('#drPlay');
    const micBtn = drMain.querySelector('#drMic');
    const loopBox = drMain.querySelector('#drLoop');
    const resetBtn = drMain.querySelector('#drReset');

    loopBox.checked = state.loop;
    playBtn.addEventListener('click', () => { if (state.playing) stopPlay(); else startPlay(); });
    micBtn.addEventListener('click', toggleGrading);
    loopBox.addEventListener('change', () => { state.loop = loopBox.checked; });
    resetBtn.addEventListener('click', () => {
      const d = currentDrill();
      state.bpm = d.bpmStart;
      state.passStreak = 0;
      store.setDrillStat(d.id, { currentBpm: state.bpm });
      updateBpmUI();
      setLive(`速度已重置到 ${state.bpm} BPM。`);
    });

    if (drill.type === 'notes') renderDots();
    updateMicBtn();
    updateBpmUI();
  }

  function renderDots() {
    const dots = drMain.querySelector('#drDots');
    const drill = currentDrill();
    if (!dots || !drill || drill.type !== 'notes') return;
    const cols = colsOf(drill);
    dots.innerHTML = cols.map((_, i) => `<span class="note-dot" data-col="${i}"></span>`).join('');
  }

  function updateBpmUI() {
    const b = drMain.querySelector('#drBpm');
    if (b) b.textContent = String(state.bpm);
  }

  function updateMicBtn() {
    const btn = drMain.querySelector('#drMic');
    if (!btn) return;
    btn.textContent = state.grading && isMicOn() ? '关闭麦克风判定' : '开启麦克风判定';
    btn.classList.toggle('is-on', state.grading && isMicOn());
  }

  function setLive(text) {
    const el = drMain.querySelector('#drLive');
    if (el) el.innerHTML = text;
  }

  function renderLive(text) {
    const d = state.display;
    const drill = currentDrill();
    let line = '';
    if (d && drill && drill.type === 'notes' && drill.grade === 'pitch' && state.grading && isMicOn()) {
      line = `命中 ${d.hit}/${d.total} · 准 ${d.good} · 抢拍 ${d.early} · 拖拍 ${d.late} · 漏 ${d.miss}`;
    }
    const msg = text || state.finalMsg || '';
    setLive(`<span class="live-main">${line}</span>${msg ? `<span class="live-msg">${esc(msg)}</span>` : ''}`);
  }

  async function toggleGrading() {
    if (state.grading && isMicOn()) {
      state.grading = false;
      updateMicBtn();
      setLive('麦克风判定已关闭（仍可听示范跟弹）。');
      return;
    }
    try {
      await enableMic();
      state.grading = true;
      updateMicBtn();
      setLive('麦克风已开启：弹奏时每个音会被听音高，拍子偏差也会统计。');
    } catch (err) {
      state.grading = false;
      updateMicBtn();
      setLive('无法开启麦克风：' + esc(err && err.message ? err.message : '没有权限或没有输入设备') + '（本地预览/无麦克风环境会这样）');
    }
  }

  /* ---------- 调度 ---------- */
  function colsOfCurrent() {
    return colsOf(currentDrill());
  }

  function scheduleCycle(startTime, cycleIndex) {
    const c = getCtx();
    const drill = currentDrill();
    const spb = 60 / state.bpm;
    const cols = colsOfCurrent();
    const cycle = {
      index: cycleIndex,
      startTime,
      endTime: startTime + drill.beats * spb,
      spb,
      notes: [],
      finalized: false,
    };
    state.queue.push({ type: 'cycle', time: startTime, idx: cycleIndex });
    cols.forEach((n, ci) => {
      const t = startTime + n.beat * spb;
      const when = t - c.currentTime;
      if (drill.type === 'chords') {
        const chord = getChord(n.name);
        if (chord) strumFrets(chord.frets, { when, gain: 0.72 });
        cycle.notes.push({ idx: ci, time: t, freq: 0, midi: 0, bend: 0 });
      } else {
        const midi = openMidi('standard', n.string) + n.fret;
        pluck(midi, { when, gain: 0.82 });
        if (n.bend) pluck(midi + n.bend, { when: when + 0.28, gain: 0.6 });
        cycle.notes.push({
          idx: ci, time: t, freq: midiToFreq(midi), midi, bend: n.bend || 0,
          state: 'pending', offset: null, judge: null,
        });
      }
      state.queue.push({ type: 'col', idx: ci, time: t });
    });
    state.queue.push({ type: 'end', time: cycle.endTime });
    state.cycles.push(cycle);
    return cycle;
  }

  function schedulerTick() {
    if (!state.playing) return;
    const c = getCtx();
    // 标签页被挂起后回来：跳过已经错过的时间，避免一串音同时炸出来
    if (state.nextCycleStart !== Infinity && state.nextCycleStart < c.currentTime - 0.25) {
      state.nextCycleStart = c.currentTime + 0.08;
    }
    while (state.nextCycleStart < c.currentTime + LOOKAHEAD) {
      const cyc = scheduleCycle(state.nextCycleStart, state.cycleIndex);
      state.cycleIndex++;
      state.nextCycleStart = cyc.endTime + 0.03;
      if (!state.loop) { state.nextCycleStart = Infinity; break; }
    }
    while (state.cycles.length > 6) state.cycles.shift();
    if (state.queue.length > 256) state.queue.splice(0, state.queue.length - 128);
  }

  function clearColHighlight() {
    drMain.querySelectorAll('.col-on').forEach((el) => el.classList.remove('col-on'));
    state.prevCol = -1;
  }

  function applyVisual(ev) {
    const drill = currentDrill();
    if (ev.type === 'countin') {
      state.countInLeft = 4 - ev.idx;
      setLive(`预备 ${state.countInLeft}…`);
    } else if (ev.type === 'cycle') {
      state.display = { hit: 0, good: 0, early: 0, late: 0, miss: 0, total: colsOfCurrent().length };
      state.finalMsg = '';
      state.liveSig = '';
      drMain.querySelectorAll('.note-dot').forEach((d) => { d.className = 'note-dot'; });
      if (drill.type === 'chords' && drill.grade === 'guide') {
        renderLive('跟弹中：注意每次换和弦时左手先到位，右手再扫弦。');
      } else if (state.grading && isMicOn()) {
        renderLive(); // 判定模式：立刻显示“命中 0/N …”实时计数
      } else {
        setLive(`<span class="live-main">开始！</span><span class="live-msg">跟弹中… 跟着白色光标一格一格弹${drill.grade === 'pitch' ? '（开麦克风判定可逐音检查）' : ''}</span>`);
      }
    } else if (ev.type === 'col') {
      if (state.prevCol >= 0) {
        drMain.querySelectorAll(`[data-col="${state.prevCol}"]`).forEach((el) => el.classList.remove('col-on'));
      }
      drMain.querySelectorAll(`[data-col="${ev.idx}"]`).forEach((el) => el.classList.add('col-on'));
      state.prevCol = ev.idx;
      const totalCols = colsOfCurrent().length;
      if (drill.type === 'notes' && !(state.grading && isMicOn())) {
        setLive(`<span class="live-main">跟弹中… 第 ${ev.idx + 1}/${totalCols} 个音</span>`);
      }
      if (drill.type === 'chords') {
        const cols = colsOfCurrent();
        const name = cols[ev.idx] && cols[ev.idx].name;
        const chord = name ? getChord(name) : null;
        const view = drMain.querySelector('#drChordView');
        if (view && chord) {
          view.hidden = false;
          view.innerHTML = `<div class="chord-diagram chord-diagram--sm">${chordDiagramSVG(chord)}</div><div class="drill-chord-name">${esc(chord.name)}</div>`;
        }
      }
    } else if (ev.type === 'end') {
      clearColHighlight();
    }
  }

  function finalizeCycle(cycle) {
    cycle.finalized = true;
    const drill = currentDrill();
    if (!drill || drill.type !== 'notes' || drill.grade !== 'pitch') return;
    const notes = cycle.notes;
    const total = notes.length;
    let hit = 0, good = 0, early = 0, late = 0, miss = 0;
    for (const n of notes) {
      if (n.state === 'hit') {
        hit++;
        if (n.judge === 'good') good++;
        else if (n.judge === 'early') early++;
        else late++;
      } else {
        n.state = 'miss';
        miss++;
      }
    }
    const acc = total ? hit / total : 0;
    state.display = { hit, good, early, late, miss, total };
    const stat = store.getDrillStat(drill.id) || {};
    const patch = { bestAcc: Math.max(stat.bestAcc || 0, Math.round(acc * 100)) };
    if (state.grading && isMicOn()) {
      if (acc >= 0.8) {
        state.passStreak++;
        patch.bestBpm = Math.max(stat.bestBpm || 0, state.bpm);
        if (state.passStreak >= 2 && state.bpm < drill.bpmMax) {
          state.bpm = Math.min(drill.bpmMax, state.bpm + drill.bpmStep);
          state.passStreak = 0;
          state.finalMsg = `连续两遍达标，提速到 ${state.bpm} BPM！`;
        } else if (state.bpm >= drill.bpmMax) {
          state.finalMsg = `已到最高速度 ${drill.bpmMax} BPM，稳！`;
        } else {
          state.finalMsg = `达标 ${Math.round(acc * 100)}%！再稳一遍就提速（${state.passStreak}/2）`;
        }
      } else {
        state.passStreak = 0;
        state.finalMsg = `这一遍 ${Math.round(acc * 100)}%，目标是 ≥ 80%；可以按“重置速度”从慢一点开始。`;
      }
      patch.currentBpm = state.bpm;
      patch.passStreak = state.passStreak;
    } else {
      state.display = null;
      state.finalMsg = drill.grade === 'pitch'
        ? '跟弹完成。点“开启麦克风判定”，就能逐音检查音准和拍子。'
        : '跟弹完成。这类练习是示范跟弹（不判音高），跟着拍子多磨几遍。';
    }
    store.setDrillStat(drill.id, patch);
    updateBpmUI();
    renderLive();
    renderList();
    if (!state.loop) {
      // 不循环时，演示结束自动停
      stopPlay(true);
    }
  }

  function frameLoop() {
    if (!state.playing) return;
    const c = getCtx();
    const now = c.currentTime;

    // 视觉事件
    while (state.queue.length && state.queue[0].time <= now) {
      applyVisual(state.queue.shift());
    }

    // 音高判定
    const drill = currentDrill();
    if (state.grading && isMicOn() && drill && drill.type === 'notes' && drill.grade === 'pitch') {
      state.frameCount++;
      if ((state.frameCount & 1) === 0) {
        const frame = readMicFrameDecimated();
        const cur = frame ? detectPitch(frame, getMicSampleRate() / 2, { minFreq: 65, maxFreq: 1100 }) : null;
        for (const cycle of state.cycles) {
          if (cycle.finalized) continue;
          if (now < cycle.startTime - 0.2) continue;
          let pending = 0;
          for (const n of cycle.notes) {
            if (n.state !== 'pending') continue;
            pending++;
            if (now > n.time + 0.3) {
              n.state = 'miss';
              n.judge = 'miss';
              const dot = drMain.querySelector(`.note-dot[data-col="${n.idx}"]`);
              if (dot) dot.classList.add('is-miss');
              continue;
            }
            if (cur && cur.freq > 0 && cur.clarity > 0.5 && now >= n.time - 0.11) {
              const cents = Math.abs(1200 * Math.log2(cur.freq / n.freq));
              if (cents <= 65) {
                n.state = 'hit';
                n.offset = now - n.time;
                n.judge = n.offset < -0.05 ? 'early' : n.offset > 0.09 ? 'late' : 'good';
                const dot = drMain.querySelector(`.note-dot[data-col="${n.idx}"]`);
                if (dot) {
                  dot.classList.add('is-hit');
                  if (n.judge !== 'good') dot.classList.add('is-off');
                }
              }
            }
          }
          // 实时刷新命中/抢拍/拖拍/漏计数（数值有变化才动 DOM）
          let hit = 0, good = 0, early = 0, late = 0, miss = 0;
          for (const n of cycle.notes) {
            if (n.state === 'hit') {
              hit++;
              if (n.judge === 'good') good++;
              else if (n.judge === 'early') early++;
              else late++;
            } else if (n.state === 'miss') {
              miss++;
            }
          }
          const sig = `${cycle.index}:${hit}:${good}:${early}:${late}:${miss}`;
          if (sig !== state.liveSig) {
            state.liveSig = sig;
            state.display = { hit, good, early, late, miss, total: cycle.notes.length };
            renderLive();
          }
          void pending;
          if (now > cycle.endTime + 0.34) finalizeCycle(cycle);
        }
      }
    } else {
      for (const cycle of state.cycles) {
        if (!cycle.finalized && now > cycle.endTime + 0.34) finalizeCycle(cycle);
      }
    }

    state.raf = requestAnimationFrame(frameLoop);
  }

  function startPlay() {
    const drill = currentDrill();
    if (!drill) return;
    resumeAudio();
    const c = getCtx();
    state.playing = true;
    state.cycles = [];
    state.queue = [];
    state.cycleIndex = 0;
    state.passStreak = 0;
    state.display = null;
    state.finalMsg = '';
    const spb = 60 / state.bpm;
    const start = c.currentTime + 0.22 + 4 * spb;
    for (let i = 0; i < 4; i++) {
      const t = start - (4 - i) * spb;
      click(t - c.currentTime, { accent: i === 0 });
      state.queue.push({ type: 'countin', idx: i, time: t });
    }
    state.nextCycleStart = start;
    clearInterval(state.timer);
    state.timer = setInterval(schedulerTick, 25);
    schedulerTick();
    cancelAnimationFrame(state.raf);
    state.raf = requestAnimationFrame(frameLoop);
    store.startPractice('drills');
    updatePlayBtn();
    clearColHighlight();
    setLive('预备…');
  }

  function stopPlay(ended) {
    state.playing = false;
    clearInterval(state.timer);
    cancelAnimationFrame(state.raf);
    state.queue = [];
    state.nextCycleStart = Infinity;
    clearColHighlight();
    store.stopPractice('drills');
    updatePlayBtn();
    if (ended) renderLive();
  }

  function updatePlayBtn() {
    const btn = drMain.querySelector('#drPlay');
    if (!btn) return;
    btn.textContent = state.playing ? '停止' : '播放';
    btn.classList.toggle('is-on', state.playing);
  }

  /* ---------- 事件 ---------- */
  drList.addEventListener('click', (e) => {
    const tab = e.target.closest('.seg-btn');
    if (tab) {
      if (tab.dataset.list === state.listMode) return;
      if (state.playing) stopPlay();
      state.listMode = tab.dataset.list;
      state.display = null;
      state.finalMsg = '';
      // 切分组时如果当前曲目不在该组，选该组第一条
      const inGroup = state.listMode === 'licks'
        ? !!getLick(state.drillId)
        : !!getDrill(state.drillId);
      if (!inGroup) {
        state.drillId = state.listMode === 'licks' ? LICKS[0].id : 'warmup-open';
        state.passStreak = 0;
        store.setSettings({ lastDrillId: state.drillId, drillListMode: state.listMode });
        renderList();
        renderDetail();
      } else {
        store.setSettings({ drillListMode: state.listMode });
        renderList();
      }
      return;
    }
    const b = e.target.closest('.drill-item');
    if (!b) return;
    if (state.playing) stopPlay();
    state.drillId = b.dataset.drill;
    state.display = null;
    state.finalMsg = '';
    state.passStreak = 0;
    store.setSettings({ lastDrillId: state.drillId });
    renderList();
    renderDetail();
  });

  /* ---------- 初始化 ---------- */
  const initialId = (app.focus && app.focus.drill) || store.getSettings().lastDrillId || 'warmup-open';
  state.drillId = getDrill(initialId) ? initialId : (getLick(initialId) ? initialId : 'warmup-open');
  state.listMode = getLick(state.drillId) ? 'licks' : (store.getSettings().drillListMode === 'licks' && !getDrill(state.drillId) ? 'licks' : 'basic');
  if (getLick(state.drillId)) state.listMode = 'licks';
  renderList();
  renderDetail();

  return {
    dispose() {
      clearInterval(state.timer);
      cancelAnimationFrame(state.raf);
      store.stopPractice('drills');
      stopMic();
      for (const fn of cleanups) { try { fn(); } catch (err) { /* ignore */ } }
    },
  };
}

// Jam 即兴伴奏：选风格/速度 → 实时合成鼓贝斯和弦 → 跟推荐音阶即兴、开麦看“在不在调”、录音回放
import {
  JAM_STYLES, startJam, stopJam, setJamVolume, getJamVolume, pollJamBar,
} from '../backing.js';
import {
  resumeAudio, enableMic, isMicOn, readMicFrameDecimated, getMicSampleRate, stopMic,
  startPcmRecording, stopPcmRecording, isPcmRecording,
} from '../audio.js';
import { detectPitch, wavEncode } from '../dsp.js';
import { getChord, scalePitchClasses, midiToName, freqToMidi } from '../theory.js';
import { fretboardSVG, chordDiagramSVG } from '../fretboard.js';
import * as fileStore from '../fileStore.js';
import * as store from '../store.js';
import { esc, uid, fmtTimeMs, clamp } from '../util.js';

export function mount(root, app) {
  const order = ['blues', 'pop', 'rock', 'funk'];
  const settings = store.getSettings();
  const state = {
    styleId: order.includes(settings.jamStyle) ? settings.jamStyle : 'blues',
    bpm: 0,
    playing: false,
    curBar: -1,
    micOn: false,
    recording: false,
    recStartAt: 0,
    raf: 0,
    frame: 0,
    lastNoteText: '',
    keyOk: true,
  };

  root.innerHTML = `
    <div class="view-head">
      <div>
        <p class="eyebrow">JAM TRACKS</p>
        <h2>Jam 即兴伴奏</h2>
        <p class="view-sub">选个风格，App 现场合成鼓、贝斯和和弦铺底循环；屏幕告诉你当前和弦和推荐音阶，跟着弹 solo 就完了。戴耳机效果最好。</p>
      </div>
    </div>

    <section class="card">
      <div class="card-head"><h3>伴奏设置</h3><span class="card-sub">点“开始伴奏”后自动循环；换风格或调速度会立刻生效</span></div>
      <div class="jam-styles" id="jamStyles">
        ${order.map((id) => {
          const s = JAM_STYLES[id];
          return `<button type="button" class="jam-style${id === state.styleId ? ' is-active' : ''}" data-style="${id}">
            <b>${esc(s.name)}</b><small>${esc(s.sub)}</small>
          </button>`;
        }).join('')}
      </div>
      <div class="toolbar">
        <button class="btn btn-accent" id="jamToggle" type="button">开始伴奏</button>
        <label class="field grow">速度 <input type="range" id="jamBpm" min="56" max="140" step="1"> <b id="jamBpmVal"></b> BPM</label>
        <label class="field grow">音量 <input type="range" id="jamVol" min="0" max="100" step="1"> </label>
      </div>
      <p class="hint" id="jamTip"></p>
    </section>

    <section class="card">
      <div class="card-head"><h3>现在弹到哪</h3><span class="card-sub">大字是当前和弦，亮起的小节是正在播放的位置</span></div>
      <div class="jam-now">
        <div class="chord-diagram chord-diagram--sm" id="jamDiagram"></div>
        <div class="jam-now-text">
          <span class="st-now-label" id="jamBarLabel">准备中</span>
          <strong class="jam-chord" id="jamChord">--</strong>
          <span class="hint" id="jamKey"></span>
        </div>
      </div>
      <div class="jam-bars" id="jamBars"></div>
      <div class="jam-scale">
        <div class="card-head"><h3>推荐音阶</h3><span class="card-sub" id="jamScaleName"></span></div>
        <div class="fb-wrap fb-wrap--compact" id="jamFb"></div>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><h3>Jam 实时提示 &amp; 录音</h3><span class="card-sub">开麦后实时显示你弹的音在不在推荐音阶里；录音存到本机（练习台 → 录音机里回放）</span></div>
      <div class="toolbar">
        <button class="btn btn-sm" id="jamMicBtn" type="button">开启麦提示</button>
        <span class="jam-note" id="jamNote">--</span>
        <span class="jam-verdict" id="jamVerdict"></span>
      </div>
      <div class="toolbar">
        <button class="btn btn-sm" id="jamRecBtn" type="button">开始录即兴</button>
        <span class="hint" id="jamRecMsg" style="margin:0">录音会把伴奏外放的声音一起录进去——建议戴耳机、麦克风对准吉他；如果接的是 USB 输入设备，直接录干声。</span>
      </div>
    </section>
  `;

  const $ = (s) => root.querySelector(s);
  const jamToggle = $('#jamToggle');
  const jamBpm = $('#jamBpm');
  const jamBpmVal = $('#jamBpmVal');
  const jamVol = $('#jamVol');
  const jamTip = $('#jamTip');
  const jamChord = $('#jamChord');
  const jamBarLabel = $('#jamBarLabel');
  const jamKey = $('#jamKey');
  const jamDiagram = $('#jamDiagram');
  const jamBars = $('#jamBars');
  const jamFb = $('#jamFb');
  const jamScaleName = $('#jamScaleName');
  const jamMicBtn = $('#jamMicBtn');
  const jamNote = $('#jamNote');
  const jamVerdict = $('#jamVerdict');
  const jamRecBtn = $('#jamRecBtn');
  const jamRecMsg = $('#jamRecMsg');

  function style() {
    return JAM_STYLES[state.styleId];
  }

  function renderStyle() {
    const s = style();
    state.bpm = s.bpm;
    jamBpm.value = String(s.bpm);
    jamBpmVal.textContent = String(s.bpm);
    jamTip.textContent = s.tip;
    jamKey.textContent = `推荐音阶：${s.keyName}`;
    jamScaleName.textContent = `${s.keyName}（橙色为根音，点格子可试听）`;
    root.querySelectorAll('.jam-style').forEach((b) => {
      const active = b.dataset.style === state.styleId;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    // 小节条
    jamBars.innerHTML = s.chords.map((c, i) => `<span class="jam-bar" data-bar="${i}">${esc(c)}</span>`).join('');
    // 音阶指板
    const scaleSet = scalePitchClasses(s.scaleRoot, s.scaleId);
    jamFb.innerHTML = fretboardSVG({ frets: 15, tuning: 'standard', scaleSet, rootPc: s.scaleRoot, showNames: true, compact: true });
    // 指板点击试听
    jamFb.querySelector('svg').addEventListener('click', (e) => {
      const cell = e.target.closest('.fb-cell');
      if (!cell) return;
      import('../audio.js').then((m) => {
        resumeAudio();
        m.pluckFret(Number(cell.dataset.s), Number(cell.dataset.f), { gain: 0.85 });
      }).catch(() => {});
    });
    state.curBar = -1;
    updateNow(-1);
    store.setSettings({ jamStyle: state.styleId });
  }

  function updateNow(bar) {
    const s = style();
    if (bar < 0) {
      jamBarLabel.textContent = state.playing ? '准备进入第 1 小节…' : `共 ${s.bars} 小节循环`;
      if (!state.playing) { jamChord.textContent = '--'; jamDiagram.innerHTML = ''; }
      jamBars.querySelectorAll('.jam-bar').forEach((el) => el.classList.remove('is-on'));
      return;
    }
    const idx = ((bar % s.bars) + s.bars) % s.bars;
    const name = s.chords[idx];
    jamBarLabel.textContent = `第 ${idx + 1} / ${s.bars} 小节`;
    jamChord.textContent = name;
    jamBars.querySelectorAll('.jam-bar').forEach((el) => el.classList.toggle('is-on', Number(el.dataset.bar) === idx));
    const chord = getChord(name);
    if (chord) {
      jamDiagram.innerHTML = chordDiagramSVG(chord);
    } else {
      jamDiagram.innerHTML = `<span class="jam-chord-mini">${esc(name)}</span>`;
    }
  }

  function setPlayingUi() {
    jamToggle.textContent = state.playing ? '停止伴奏' : '开始伴奏';
    jamToggle.classList.toggle('is-on', state.playing);
  }

  function start() {
    resumeAudio();
    startJam(state.styleId, state.bpm);
    state.playing = true;
    state.curBar = -1;
    setPlayingUi();
    updateNow(-1);
    store.startPractice('jam');
  }

  function stop() {
    stopJam();
    state.playing = false;
    setPlayingUi();
    updateNow(-1);
    store.stopPractice('jam');
  }

  /* ---------- 每帧：小节高亮 + 在调提示 ---------- */
  function frame() {
    if (state.playing) {
      const bar = pollJamBar();
      if (bar >= 0 && bar !== state.curBar) {
        state.curBar = bar;
        updateNow(bar);
      }
    }
    if (state.micOn && isMicOn()) {
      state.frame++;
      if (state.frame % 3 === 0) {
        const buf = readMicFrameDecimated();
        if (buf) {
          const res = detectPitch(buf, getMicSampleRate() / 2, { minFreq: 70, maxFreq: 1100, threshold: 0.13, silenceRms: 0.006 });
          if (res.freq > 0 && res.clarity > 0.6) {
            const midi = Math.round(freqToMidi(res.freq));
            const name = midiToName(midi);
            const scaleSet = scalePitchClasses(style().scaleRoot, style().scaleId);
            const ok = scaleSet.has(((midi % 12) + 12) % 12);
            if (name !== state.lastNoteText || ok !== state.keyOk) {
              state.lastNoteText = name;
              state.keyOk = ok;
              jamNote.textContent = name;
              jamVerdict.textContent = ok ? '在调 ✓' : '不在音阶里（可作经过音）';
              jamVerdict.className = 'jam-verdict ' + (ok ? 'is-ok' : 'is-off');
            }
          }
        }
      }
    }
    state.raf = requestAnimationFrame(frame);
  }

  /* ---------- 事件 ---------- */
  $('#jamStyles').addEventListener('click', (e) => {
    const b = e.target.closest('[data-style]');
    if (!b || b.dataset.style === state.styleId) return;
    state.styleId = b.dataset.style;
    const wasPlaying = state.playing;
    if (wasPlaying) stopJam();
    renderStyle();
    if (wasPlaying) {
      startJam(state.styleId, state.bpm);
      state.curBar = -1;
      updateNow(-1);
    }
  });

  jamToggle.addEventListener('click', () => { if (state.playing) stop(); else start(); });

  jamBpm.addEventListener('input', () => {
    state.bpm = clamp(Number(jamBpm.value) || 90, 56, 140);
    jamBpmVal.textContent = String(state.bpm);
    if (state.playing) {
      // 重新起循环以保证速度立刻生效
      stopJam();
      startJam(state.styleId, state.bpm);
      state.curBar = -1;
      updateNow(-1);
    }
  });

  jamVol.value = String(Math.round(getJamVolume() * 100));
  jamVol.addEventListener('input', () => setJamVolume(Number(jamVol.value) / 100));

  jamMicBtn.addEventListener('click', async () => {
    if (state.micOn && isMicOn()) {
      state.micOn = false;
      stopMic();
      jamMicBtn.textContent = '开启麦提示';
      jamMicBtn.classList.remove('is-on');
      jamNote.textContent = '--';
      jamVerdict.textContent = '';
      jamVerdict.className = 'jam-verdict';
      return;
    }
    try {
      await enableMic();
      state.micOn = true;
      state.lastNoteText = '';
      jamMicBtn.textContent = '关闭麦提示';
      jamMicBtn.classList.add('is-on');
    } catch (err) {
      jamMicBtn.textContent = '开启麦提示';
      jamVerdict.textContent = '无法使用麦克风：' + (err && err.message ? err.message : '没有权限');
      jamVerdict.className = 'jam-verdict is-off';
    }
  });

  jamRecBtn.addEventListener('click', async () => {
    if (state.recording && isPcmRecording()) {
      const res = stopPcmRecording();
      state.recording = false;
      jamRecBtn.textContent = '开始录即兴';
      jamRecBtn.classList.remove('is-on');
      if (!res || !(res.duration > 0.3)) { jamRecMsg.textContent = '录音太短，已丢弃。'; return; }
      try {
        const wav = wavEncode(res.samples, res.sampleRate);
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        const name = `Jam ${style().name} ${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
        await fileStore.putRecording({
          id: uid(), name, mime: 'audio/wav',
          blob: new Blob([wav], { type: 'audio/wav' }),
          duration: res.duration, wet: !!res.wet, createdAt: Date.now(),
        });
        jamRecMsg.textContent = `录好了（${fmtTimeMs(res.duration)}）：已存到本机录音，去“练习台 → 录音机”里回放。`;
      } catch (err) {
        jamRecMsg.textContent = '保存录音失败：' + (err && err.message ? err.message : err);
      }
      return;
    }
    try {
      await enableMic();
      const info = startPcmRecording();
      state.recording = true;
      state.recStartAt = Date.now();
      jamRecBtn.textContent = '停止录音';
      jamRecBtn.classList.add('is-on');
      jamRecMsg.textContent = `正在录（${info.wet ? '效果后的声音' : '麦克风原声'}）… 完事点“停止录音”`;
    } catch (err) {
      jamRecMsg.textContent = '无法开始录音：' + (err && err.message ? err.message : '麦克风不可用或没有权限');
    }
  });

  renderStyle();
  setPlayingUi();
  state.raf = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(state.raf);
      stopJam();
      if (isPcmRecording()) stopPcmRecording();
      store.stopPractice('jam');
      stopMic();
    },
  };
}

// 扒歌练习室：本地音频 → 变速/AB 循环 → 调性+和弦草稿（可改）→ 听写板
import {
  NOTE_NAMES, STRING_LABELS, openMidi, midiToName, scalePitchClasses, chordSpecToName, chordSpecKey,
  parseChordKey,
} from '../theory.js';
import {
  analyzeBars, synthesizeDemoSong, wavEncode, DEMO_SONG, CHORD_QUALITIES,
} from '../dsp.js';
import { getCtx, resumeAudio, pluck, stopMic } from '../audio.js';
import { draftToAlphaTex, chordChartText } from '../atex.js';
import { fretboardSVG, bindFretboardClicks, chordDiagramSVG } from '../fretboard.js';
import * as store from '../store.js';
import { esc, fmtTime, fmtTimeMs, clamp } from '../util.js';

const CHORD_OPTIONS = (() => {
  const opts = ['<option value="NC">N.C.（无和弦）</option>'];
  for (let r = 0; r < 12; r++) {
    for (const q of ['maj', 'min', '5']) {
      opts.push(`<option value="${r}:${q}">${chordSpecToName(r, q)}</option>`);
    }
  }
  return opts.join('');
})();

export function mount(root, app) {
  root.innerHTML = `
    <div class="view-head">
      <div>
        <p class="eyebrow">TRANSCRIBE ROOM</p>
        <h2>扒歌练习室</h2>
        <p class="view-sub">导入一首歌（本地音频），放慢、循环、看调性和和弦草稿；听出来的旋律点指板记到听写板上。</p>
      </div>
    </div>

    <section class="card">
      <div class="card-head"><h3>1 · 导入歌曲</h3><span class="card-sub">音频只在浏览器本地分析，不上传服务器</span></div>
      <div class="toolbar">
        <button class="btn btn-accent btn-sm" id="stPickNative" type="button" hidden>从手机音乐库选择</button>
        <label class="btn btn-sm file-btn">选择本地音频（系统文件）<input type="file" id="stFile" accept="audio/*" hidden></label>
        <button class="btn btn-sm" id="stDemo" type="button">加载内置示范曲（Am–F–C–G ×2）</button>
      </div>
      <p class="hint" id="stFileInfo">还没导入歌曲。手机里选歌：点上面的“从手机音乐库选择”（首次会请求“音乐和音频”权限）。用系统选择器若打开是空的，点左上角菜单/三条线切到“内部存储 → Download”找 mp3 / wav / m4a。加密格式（ncm / qmc / kgm）不支持。</p>
    </section>

    <section class="card" id="stPlayer" hidden>
      <div class="card-head"><h3>2 · 变速循环播放</h3><span class="card-sub">慢放不变调（0.5x 起），圈 A→B 反复听一小节</span></div>
      <div class="wave-wrap"><canvas id="stWave" height="96"></canvas></div>
      <div class="st-time-row">
        <span class="st-time"><b id="stCur">0:00</b> / <span id="stDur">0:00</span></span>
        <span class="st-ab" id="stAB">AB：未设置</span>
      </div>
      <div class="toolbar">
        <button class="btn btn-accent" id="stPlay" type="button">播放</button>
        <label class="field">速度 <input type="range" id="stSpeed" min="50" max="100" step="5" value="100"><b id="stSpeedVal">1.00x</b></label>
        <button class="btn btn-sm" id="stSetA" type="button">设 A 点</button>
        <button class="btn btn-sm" id="stSetB" type="button">设 B 点</button>
        <button class="btn btn-sm" id="stClearAB" type="button">清除 AB</button>
        <label class="check"><input type="checkbox" id="stLoop" checked> 整曲循环</label>
      </div>
      <p class="hint">点波形任意位置跳转；设好 A、B 两点后会优先在 A→B 之间循环。</p>
    </section>

    <section class="card" id="stAnalyze" hidden>
      <div class="card-head"><h3>3 · 和弦草稿（自动扒）</h3><span class="card-sub">按小节做和弦模板匹配，结果可手动改</span></div>
      <div class="toolbar">
        <label class="field">BPM <input type="number" id="stBpm" min="40" max="220" step="1" value="96" class="num-input"></label>
        <button class="btn btn-accent btn-sm" id="stAnalyzeBtn" type="button">重新分析</button>
        <button class="btn btn-sm" id="stAlignBtn" type="button" title="把当前播放位置当作第 1 小节起点">当前位置 = 第 1 小节起点</button>
        <span class="st-key" id="stKey">调性：--</span>
      </div>
      <div class="st-playing-chord">
        <div class="chord-diagram chord-diagram--sm" id="stDiagram"></div>
        <div class="st-now">
          <span class="st-now-label">当前小节</span>
          <strong id="stNowChord">--</strong>
          <span class="hint" id="stNowHint">点播放，跟伴奏换和弦</span>
        </div>
      </div>
      <div class="chord-chart-wrap">
        <div class="card-head"><h3>和弦谱</h3><span class="card-sub">按小节排好的和弦走向，改上面的下拉框这里会跟着变</span></div>
        <pre class="chord-chart" id="stChart" tabindex="0">（分析后显示）</pre>
      </div>
      <div class="bar-timeline" id="stBars"></div>
      <p class="hint">自动和弦只是“草稿”：编曲复杂时会认错，直接在下拉框里改就行。BPM 不对时小节线会歪，改 BPM 再点“重新分析”。</p>
    </section>

    <section class="card" id="stDictate" hidden>
      <div class="card-head"><h3>4 · 听写板：把听到的旋律写下来</h3><span class="card-sub">点指板记录音（自动对齐歌曲时间），再跟原曲试听核对</span></div>
      <div class="fb-wrap fb-wrap--compact" id="stFb"></div>
      <div class="toolbar">
        <button class="btn btn-accent btn-sm" id="stDraftPlay" type="button">跟随原曲试听草稿</button>
        <button class="btn btn-accent btn-sm" id="stDraftToScore" type="button">生成六线谱（直接看谱）</button>
        <button class="btn btn-sm" id="stDraftClear" type="button">清空草稿</button>
        <input type="text" id="stDraftName" class="text-input" placeholder="草稿名字（存进谱库）" maxlength="60">
        <button class="btn btn-sm" id="stDraftSave" type="button">保存到谱库</button>
      </div>
      <ol class="draft-list" id="stDraftList"></ol>
      <p class="hint">用法：先点播放，听到要记的音时在指板上点对应的弦和品；草稿会按时间排好。“跟随原曲试听”会把原曲和你记的音一起放出来，方便核对。</p>
    </section>

    <p class="studio-msg" id="stMsg" role="status" aria-live="polite"></p>
  `;

  const $ = (s) => root.querySelector(s);
  const audioEl = new Audio();
  audioEl.preload = 'auto';
  audioEl.preservesPitch = true;
  if ('webkitPreservesPitch' in audioEl) audioEl.webkitPreservesPitch = true;

  const st = {
    samples: null,
    sampleRate: 0,
    duration: 0,
    peaks: null,
    peaksCount: 1800,
    title: '',
    fileName: '',
    objectUrl: '',
    bpm: 96,
    offset: 0,
    analysis: null,
    bars: [],
    barDur: 0,
    playing: false,
    abA: null,
    abB: null,
    loopAll: true,
    raf: 0,
    activeBar: -1,
    draft: [],
    draftSorted: [],
  };

  /* ---------- 加载 ---------- */
  const stFile = $('#stFile');
  const stDemo = $('#stDemo');
  const stFileInfo = $('#stFileInfo');
  const stMsg = $('#stMsg');
  function msg(text) { stMsg.textContent = text || ''; }

  function computePeaks(samples, count) {
    const peaks = new Float32Array(count);
    const stride = Math.max(1, Math.floor(samples.length / count));
    for (let i = 0; i < count; i++) {
      let peak = 0;
      const start = i * stride;
      const end = Math.min(samples.length, start + stride);
      for (let j = start; j < end; j += 2) {
        const v = Math.abs(samples[j]);
        if (v > peak) peak = v;
      }
      peaks[i] = peak;
    }
    let max = 0;
    for (let i = 0; i < count; i++) if (peaks[i] > max) max = peaks[i];
    if (max > 0) for (let i = 0; i < count; i++) peaks[i] /= max;
    return peaks;
  }

  function setupLoaded({ samples, sampleRate, duration, title, fileName, url, bpmHint, autoAnalyze }) {
    if (st.objectUrl) { try { URL.revokeObjectURL(st.objectUrl); } catch (err) { /* ignore */ } }
    st.samples = samples;
    st.sampleRate = sampleRate;
    st.duration = duration;
    st.peaks = computePeaks(samples, st.peaksCount);
    st.title = title;
    st.fileName = fileName;
    st.objectUrl = url;
    audioEl.src = url;
    st.abA = null;
    st.abB = null;
    st.activeBar = -1;
    st.draft = [];
    st.offset = 0;
    st.bpm = bpmHint || 96;
    $('#stBpm').value = String(st.bpm);
    $('#stFileInfo').textContent = `已加载：${title}（${fmtTimeMs(duration)}）`;
    $('#stCur').textContent = '0:00';
    $('#stDur').textContent = fmtTime(duration);
    $('#stPlayer').hidden = false;
    $('#stAnalyze').hidden = false;
    $('#stDictate').hidden = false;
    updateAbLabel();
    updateSpeedUi();
    updatePlayBtn();
    renderWave(null);
    renderDraft();
    renderDictationFretboard();
    msg('');
    if (autoAnalyze) runAnalysis();
  }

  async function loadAudioArrayBuffer(buf, title, fileName, blobUrl) {
    try {
      msg('正在解码音频…');
      const ctx = getCtx();
      const audioBuf = await ctx.decodeAudioData(buf.slice(0));
      const sr = audioBuf.sampleRate;
      const chCount = audioBuf.numberOfChannels;
      const len = audioBuf.length;
      const mono = new Float32Array(len);
      for (let ch = 0; ch < chCount; ch++) {
        const data = audioBuf.getChannelData(ch);
        for (let i = 0; i < len; i++) mono[i] += data[i] / chCount;
      }
      const url = blobUrl || URL.createObjectURL(new Blob([buf]));
      setupLoaded({
        samples: mono, sampleRate: sr, duration: len / sr,
        title, fileName, url,
        bpmHint: 96, autoAnalyze: false,
      });
      msg('音频已加载。把 BPM 调成这首歌的速度（或先点“加载内置示范曲”试试），然后点“重新分析”。');
    } catch (err) {
      msg('这个文件解码失败：' + (err && err.message ? err.message : '浏览器可能不支持这种音频格式') + '。换 mp3 / wav / m4a 试试（ncm / qmc / kgm 等加密格式不支持）。');
    }
  }

  async function loadFile(file) {
    if (!file) return;
    let buf;
    try {
      buf = await file.arrayBuffer();
    } catch (err) {
      msg('读取文件失败：' + (err && err.message ? err.message : err));
      return;
    }
    await loadAudioArrayBuffer(buf, file.name.replace(/\.[^.]+$/, ''), file.name, URL.createObjectURL(file));
  }

  // 安卓 App 原生选歌回调：本地服务 /__local/audio 提供缓存字节
  window.__onNativeAudio = async (url, name) => {
    try {
      msg('正在从手机读取音频…');
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = await res.arrayBuffer();
      const clean = (name || '本地音频').replace(/\.[^.]+$/, '');
      await loadAudioArrayBuffer(buf, clean, name || 'audio.mp3', URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' })));
    } catch (err) {
      msg('导入失败：' + (err && err.message ? err.message : err));
    }
  };

  function loadDemo() {
    try {
      msg('正在合成示范曲…');
      const sr = 44100;
      const samples = synthesizeDemoSong(sr);
      const wav = wavEncode(samples, sr);
      const blob = new Blob([wav], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      setupLoaded({
        samples, sampleRate: sr, duration: samples.length / sr,
        title: DEMO_SONG.title, fileName: 'demo', url,
        bpmHint: DEMO_SONG.bpm, autoAnalyze: true,
      });
      msg('示范曲已加载：真实和弦是 Am–F–C–G 循环两遍，看看自动和弦草稿扒得对不对。');
    } catch (err) {
      msg('示范曲合成失败：' + (err && err.message ? err.message : '未知错误'));
    }
  }

  /* ---------- 波形 & 播放控制 ---------- */
  const canvas = $('#stWave');
  const c2d = canvas.getContext('2d');

  function renderWave(playT) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(120, canvas.clientWidth || 600);
    const h = 96;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    c2d.clearRect(0, 0, w, h);
    c2d.fillStyle = 'rgba(0,0,0,0.25)';
    c2d.fillRect(0, 0, w, h);
    if (!st.peaks) return;
    const mid = h / 2;
    // 小节线
    if (st.analysis && st.barDur > 0 && st.duration > 0) {
      for (let i = 0; i <= st.analysis.totalBars; i++) {
        const t = st.offset + i * st.barDur;
        if (t < 0 || t > st.duration) continue;
        const x = (t / st.duration) * w;
        c2d.strokeStyle = i % 4 === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.12)';
        c2d.lineWidth = 1;
        c2d.beginPath(); c2d.moveTo(x, 0); c2d.lineTo(x, h); c2d.stroke();
      }
    }
    // AB 区域
    if (st.abA != null && st.abB != null && st.duration > 0) {
      const xa = (st.abA / st.duration) * w;
      const xb = (st.abB / st.duration) * w;
      c2d.fillStyle = 'rgba(255,179,71,0.16)';
      c2d.fillRect(xa, 0, xb - xa, h);
      c2d.fillStyle = 'rgba(255,179,71,0.9)';
      c2d.fillRect(xa, 0, 2, h);
      c2d.fillRect(xb - 2, 0, 2, h);
    }
    // 波形
    const n = st.peaks.length;
    c2d.fillStyle = 'rgba(240,235,220,0.55)';
    for (let x = 0; x < w; x++) {
      const p = st.peaks[Math.min(n - 1, Math.floor((x / w) * n))];
      const half = Math.max(1, p * (mid - 6));
      c2d.fillRect(x, mid - half, 1, half * 2);
    }
    // 播放进度
    if (playT != null && st.duration > 0) {
      const x = (playT / st.duration) * w;
      c2d.fillStyle = '#ffb347';
      c2d.fillRect(x - 1, 0, 2, h);
    }
  }

  const stPlay = $('#stPlay');
  const stCur = $('#stCur');
  const stDur = $('#stDur');
  const stSpeed = $('#stSpeed');
  const stSpeedVal = $('#stSpeedVal');
  const stAB = $('#stAB');
  const stLoop = $('#stLoop');

  function updatePlayBtn() {
    const playing = !audioEl.paused && !audioEl.ended;
    stPlay.textContent = playing ? '暂停' : '播放';
    stPlay.classList.toggle('is-on', playing);
  }
  function updateSpeedUi() {
    const rate = audioEl.playbackRate || 1;
    stSpeedVal.textContent = rate.toFixed(2) + 'x';
    stSpeed.value = String(Math.round(rate * 100));
  }
  function updateAbLabel() {
    if (st.abA != null && st.abB != null) {
      stAB.textContent = `AB 循环：${fmtTimeMs(st.abA)} → ${fmtTimeMs(st.abB)}`;
    } else if (st.abA != null) {
      stAB.textContent = `A 点：${fmtTimeMs(st.abA)}（再设 B 点）`;
    } else if (st.abB != null) {
      stAB.textContent = `B 点：${fmtTimeMs(st.abB)}（再设 A 点）`;
    } else {
      stAB.textContent = 'AB：未设置';
    }
  }

  function togglePlay() {
    if (!st.samples) return;
    if (audioEl.paused) {
      resumeAudio();
      audioEl.play().then(() => updatePlayBtn()).catch((err) => {
        msg('播放失败：' + (err && err.message ? err.message : '未知错误'));
      });
    } else {
      audioEl.pause();
    }
  }

  stPlay.addEventListener('click', togglePlay);
  audioEl.addEventListener('play', () => {
    st.playing = true;
    updatePlayBtn();
    store.startPractice('studio');
  });
  audioEl.addEventListener('pause', () => {
    st.playing = false;
    updatePlayBtn();
    store.stopPractice('studio');
    renderWave(audioEl.currentTime);
  });
  audioEl.addEventListener('ended', () => {
    st.playing = false;
    updatePlayBtn();
    store.stopPractice('studio');
  });

  stSpeed.addEventListener('input', () => {
    const rate = Number(stSpeed.value) / 100;
    audioEl.playbackRate = rate;
    stSpeedVal.textContent = rate.toFixed(2) + 'x';
  });
  stLoop.addEventListener('change', () => { st.loopAll = stLoop.checked; });
  $('#stSetA').addEventListener('click', () => { st.abA = audioEl.currentTime; normalizeAb(); updateAbLabel(); renderWave(audioEl.currentTime); });
  $('#stSetB').addEventListener('click', () => { st.abB = audioEl.currentTime; normalizeAb(); updateAbLabel(); renderWave(audioEl.currentTime); });
  $('#stClearAB').addEventListener('click', () => { st.abA = null; st.abB = null; updateAbLabel(); renderWave(audioEl.currentTime); });

  function normalizeAb() {
    if (st.abA != null && st.abB != null && st.abB <= st.abA + 0.15) {
      if (st.abB < st.abA) { const t = st.abA; st.abA = st.abB; st.abB = t; }
      else st.abB = Math.min(st.duration, st.abA + 0.2);
    }
  }

  canvas.addEventListener('click', (e) => {
    if (!st.samples) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    audioEl.currentTime = ratio * st.duration;
    renderWave(audioEl.currentTime);
    stCur.textContent = fmtTime(audioEl.currentTime);
  });

  const onResize = () => { if (st.samples) renderWave(st.playing ? audioEl.currentTime : null); };
  window.addEventListener('resize', onResize);

  /* ---------- 每帧刷新（常驻循环，暂停时也响应点击/AB 变化，成本很低） ---------- */
  let loopRunning = false;
  function loopTick() {
    if (!st.samples) { loopRunning = false; st.raf = requestAnimationFrame(loopTick); return; }
    loopRunning = true;
    const a = audioEl;
    if (!a.paused) {
      if (st.abA != null && st.abB != null && a.currentTime >= st.abB - 0.02) {
        a.currentTime = st.abA;
      } else if (st.abA == null && st.loopAll && a.currentTime >= st.duration - 0.04) {
        a.currentTime = 0;
      }
    }
    stCur.textContent = fmtTime(a.currentTime);
    renderWave(a.currentTime);
    updateActiveBar(a.currentTime);
    st.raf = requestAnimationFrame(loopTick);
  }

  /* ---------- 分析 ---------- */
  const stBpm = $('#stBpm');
  const stAnalyzeBtn = $('#stAnalyzeBtn');
  const stAlignBtn = $('#stAlignBtn');
  const stKey = $('#stKey');
  const stBars = $('#stBars');
  const stDiagram = $('#stDiagram');
  const stNowChord = $('#stNowChord');
  const stNowHint = $('#stNowHint');

  function runAnalysis() {
    if (!st.samples) return;
    st.bpm = clamp(Number(stBpm.value) || 96, 40, 220);
    stBpm.value = String(st.bpm);
    stAnalyzeBtn.disabled = true;
    stKey.textContent = '调性：分析中…';
    setTimeout(() => {
      try {
        const res = analyzeBars(st.samples, st.sampleRate, { bpm: st.bpm, beatsPerBar: 4, offsetSec: st.offset });
        st.analysis = res;
        st.barDur = res.barDur;
        st.bars = res.bars.map((b) => ({
          ...b,
          specKey: b.chord ? chordSpecKey(b.chord.root, b.chord.quality) : 'NC',
        }));
        st.activeBar = -1;
        if (res.key) {
          stKey.textContent = `调性：${res.key.best.name}（关系调：${res.key.relative.name}）`;
        } else {
          stKey.textContent = '调性：未检测到足够信号';
        }
        renderBars();
        renderDictationFretboard();
        renderWave(audioEl.currentTime);
        msg(`已按 ${st.bpm} BPM 生成 ${st.bars.length} 小节的和弦草稿，可直接改。`);
      } catch (err) {
        stKey.textContent = '调性：分析失败';
        msg('分析失败：' + (err && err.message ? err.message : '未知错误'));
      } finally {
        stAnalyzeBtn.disabled = false;
      }
    }, 30);
  }

  function renderChordChartView() {
    const el = root.querySelector('#stChart');
    if (!el) return;
    el.textContent = st.bars.length ? chordChartText(st.bars, 4) : '（分析后显示）';
  }

  function renderBars() {
    stBars.innerHTML = st.bars.map((b, i) => `
      <div class="bar-block" data-bar="${i}">
        <span class="bar-no">${i + 1}</span>
        <select class="bar-select" data-bar-select="${i}" aria-label="第 ${i + 1} 小节和弦">${CHORD_OPTIONS}</select>
        <span class="bar-meta">${fmtTimeMs(b.start)}</span>
      </div>
    `).join('');
    stBars.querySelectorAll('.bar-select').forEach((sel) => {
      const i = Number(sel.dataset.barSelect);
      sel.value = st.bars[i].specKey;
    });
    renderChordChartView();
  }

  stBars.addEventListener('change', (e) => {
    const sel = e.target.closest('.bar-select');
    if (!sel) return;
    const i = Number(sel.dataset.barSelect);
    const bar = st.bars[i];
    const key = sel.value;
    if (key === 'NC') {
      bar.chord = null;
      bar.specKey = 'NC';
      bar.name = 'N.C.';
    } else {
      const spec = parseChordKey(key);
      bar.chord = spec;
      bar.specKey = key;
      bar.name = chordSpecToName(spec.root, spec.quality);
    }
    if (i === st.activeBar) showChord(bar);
    renderChordChartView();
  });

  function showChord(bar) {
    if (!bar || bar.specKey === 'NC') {
      stNowChord.textContent = bar ? 'N.C.' : '--';
      stDiagram.innerHTML = '';
      return;
    }
    const spec = parseChordKey(bar.specKey);
    stNowChord.textContent = bar.name;
    // 找对应指法图（和弦库里有就画，没有就提示按根音/性质自己找把位）
    const name = bar.name;
    stDiagram.innerHTML = '';
    stDiagram.dataset.chord = name;
    const el = document.createElement('div');
    el.className = 'st-mini-diagram';
    el.innerHTML = `<span class="st-mini-chord">${esc(name)}</span><span class="hint">${spec.quality === 'min' ? '小三和弦' : spec.quality === '5' ? '强力和弦' : '大三和弦'} · 根音 ${NOTE_NAMES[spec.root]}</span>`;
    stDiagram.appendChild(el);
  }

  function updateActiveBar(t) {
    if (!st.bars.length || !st.barDur) return;
    let idx = -1;
    if (t >= st.offset) {
      const k = Math.floor((t - st.offset) / st.barDur);
      if (k >= 0 && k < st.bars.length) idx = k;
    }
    if (idx === st.activeBar) return;
    st.activeBar = idx;
    stBars.querySelectorAll('.bar-block').forEach((el) => {
      el.classList.toggle('is-on', Number(el.dataset.bar) === idx);
    });
    if (idx >= 0) {
      showChord(st.bars[idx]);
      stNowHint.textContent = `第 ${idx + 1} 小节 · 置信度 ${Math.round((st.bars[idx].confidence || 0) * 100)}%`;
      const el = stBars.querySelector(`.bar-block[data-bar="${idx}"]`);
      if (el && st.playing) el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  }

  stAnalyzeBtn.addEventListener('click', runAnalysis);
  stAlignBtn.addEventListener('click', () => {
    st.offset = clamp(audioEl.currentTime, 0, Math.max(0, st.duration - 0.2));
    msg(`第 1 小节起点已设为 ${fmtTimeMs(st.offset)}，重新分析中…`);
    runAnalysis();
  });

  /* ---------- 听写板 ---------- */
  const stFb = $('#stFb');
  const stDraftList = $('#stDraftList');
  const stDraftName = $('#stDraftName');

  function keyScaleInfo() {
    if (!st.analysis || !st.analysis.key) return null;
    const best = st.analysis.key.best;
    return { root: best.root, scaleId: best.mode === 'major' ? 'major' : 'minor' };
  }

  function renderDictationFretboard() {
    const info = keyScaleInfo();
    const scaleSet = info ? scalePitchClasses(info.root, info.scaleId) : null;
    stFb.innerHTML = fretboardSVG({
      frets: 12, tuning: 'standard', scaleSet, rootPc: info ? info.root : 9,
      showNames: false, compact: true,
    });
    bindFretboardClicks(stFb.querySelector('svg'), (s, f) => {
      resumeAudio();
      pluck(openMidi('standard', s) + f, { gain: 0.85 });
      const t = st.samples ? audioEl.currentTime : 0;
      st.draft.push({ t, string: s, fret: f, name: midiToName(openMidi('standard', s) + f) });
      renderDraft();
      msg(`记下：${fmtTimeMs(t)} · ${STRING_LABELS[s]} ${f} 品（${midiToName(openMidi('standard', s) + f)}）`);
    });
  }

  function renderDraft() {
    st.draftSorted = [...st.draft].sort((a, b) => a.t - b.t);
    if (!st.draftSorted.length) {
      stDraftList.innerHTML = '<li class="draft-empty">草稿还是空的：播放歌曲，听到要记的音就在指板上点一下。</li>';
      return;
    }
    stDraftList.innerHTML = st.draftSorted.map((n, i) => `
      <li class="draft-item">
        <span class="draft-time">${fmtTimeMs(n.t)}</span>
        <span class="draft-note">${STRING_LABELS[n.string]} ${n.fret} 品 → <b>${esc(n.name)}</b></span>
        <button type="button" class="draft-del" data-del="${i}" aria-label="删除这个音">删</button>
      </li>
    `).join('');
  }

  stDraftList.addEventListener('click', (e) => {
    const b = e.target.closest('.draft-del');
    if (!b) return;
    const sortedIdx = Number(b.dataset.del);
    const item = st.draftSorted[sortedIdx];
    const idx = st.draft.indexOf(item);
    if (idx >= 0) st.draft.splice(idx, 1);
    renderDraft();
  });

  $('#stDraftClear').addEventListener('click', () => {
    st.draft = [];
    renderDraft();
    msg('听写草稿已清空。');
  });

  $('#stDraftToScore').addEventListener('click', () => {
    if (!st.draft.length) { msg('草稿是空的：先播放歌曲，听到要记的音就在指板上点一下，再点这里生成六线谱。'); return; }
    const tex = draftToAlphaTex(st.draft, {
      bpm: st.bpm, offset: st.offset,
      title: `听写 · ${st.title || '草稿'}`,
    });
    if (!tex) { msg('生成失败：草稿里的时间数据不完整。'); return; }
    app.navigate('scores', {
      tex,
      title: `听写草稿 → 六线谱（${st.title || '未命名'} · ${st.bpm} BPM）`,
      desc: '按听写板记录的时间自动量化成 16 分音符网格生成；节奏可能和原曲有出入，可以对照原曲再回来改。',
      level: '听写生成',
    });
  });

  $('#stDraftSave').addEventListener('click', () => {
    if (!st.draft.length) { msg('草稿是空的，先点指板记几个音再保存。'); return; }
    const name = (stDraftName.value || '').trim() || `听写草稿 · ${st.title || '未命名'}`;
    store.addLibraryItem({
      type: 'dictation',
      title: name,
      source: st.title || st.fileName || '',
      bpm: st.bpm,
      events: [...st.draftSorted].map((n) => ({ t: Math.round(n.t * 100) / 100, string: n.string, fret: n.fret, name: n.name })),
    });
    msg(`已保存到谱库：“${name}”，在“我的”页面可以再查看。`);
  });

  $('#stDraftPlay').addEventListener('click', () => {
    if (!st.draft.length) { msg('草稿是空的，先点指板记几个音。'); return; }
    const c = resumeAudio();
    const sorted = [...st.draft].sort((a, b) => a.t - b.t);
    if (st.samples) {
      const rate = audioEl.playbackRate || 1;
      const first = sorted[0].t;
      const seek = Math.max(0, first - 1.0);
      audioEl.currentTime = seek;
      audioEl.play().catch(() => {});
      const base = c.currentTime + 0.12;
      for (const n of sorted) {
        const delay = Math.max(0, (n.t - seek) / rate);
        pluck(openMidi('standard', n.string) + n.fret, { when: base + delay - c.currentTime, gain: 0.85 });
      }
      msg('已从草稿第一个音前 1 秒开始播放：原曲 + 你记的音一起响，听听对不对得上。');
    } else {
      const base = c.currentTime + 0.15;
      let lastT = sorted[0].t;
      for (const n of sorted) {
        pluck(openMidi('standard', n.string) + n.fret, { when: base + (n.t - lastT), gain: 0.85 });
      }
      msg('没有加载原曲：只播放草稿里的音（按记录的时间间隔）。');
    }
  });

  /* ---------- 事件绑定 ---------- */
  stFile.addEventListener('change', () => {
    const f = stFile.files && stFile.files[0];
    if (f) loadFile(f);
    stFile.value = '';
  });
  stDemo.addEventListener('click', loadDemo);
  const stPickNative = $('#stPickNative');
  if (window.FretLabNative && typeof window.FretLabNative.pickAudio === 'function') {
    stPickNative.hidden = false;
    stPickNative.addEventListener('click', () => {
      msg('已打开手机音频列表：选一首歌（首次会请求“音乐和音频”权限）…');
      try {
        window.FretLabNative.pickAudio();
      } catch (err) {
        msg('打开手机音频列表失败：' + (err && err.message ? err.message : err));
      }
    });
  } else {
    stPickNative.hidden = true;
  }

  /* ---------- 初始化 ---------- */
  updatePlayBtn();
  renderDraft();
  loopRunning = true;
  st.raf = requestAnimationFrame(loopTick);

  return {
    dispose() {
      cancelAnimationFrame(st.raf);
      loopRunning = false;
      try { audioEl.pause(); } catch (err) { /* ignore */ }
      audioEl.removeAttribute('src');
      audioEl.load();
      if (st.objectUrl) { try { URL.revokeObjectURL(st.objectUrl); } catch (err) { /* ignore */ } }
      window.removeEventListener('resize', onResize);
      window.__onNativeAudio = null;
      store.stopPractice('studio');
      stopMic();
    },
  };
}

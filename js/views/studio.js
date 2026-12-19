// 扒歌练习室：本地音频 → 变速/AB 循环 → 调性+和弦草稿（可改）→ 听写板
import {
  NOTE_NAMES, STRING_LABELS, openMidi, midiToName, freqToMidi, scalePitchClasses, chordSpecToName, chordSpecKey,
  parseChordKey,
} from '../theory.js';
import {
  analyzeBars, synthesizeDemoSong, wavEncode, DEMO_SONG, CHORD_QUALITIES,
  transcribeMelody, melodyToTabEvents, estimateTempo, detectPitch,
} from '../dsp.js';
import { getCtx, resumeAudio, pluck, stopMic } from '../audio.js';
import { draftToAlphaTex, chordChartText } from '../atex.js';
import {
  renderSheetCanvas, canvasToPngBytes, canvasToJpegBytes, buildImagePdf, quantizeNotesToBeats,
} from '../sheet.js';
import { runBasicPitch, bpNotesToTab, warmupBasicPitch } from '../aiTranscribe.js';
import { fretboardSVG, bindFretboardClicks, chordDiagramSVG } from '../fretboard.js';
import * as store from '../store.js';
import * as fileStore from '../fileStore.js';
import { esc, uid, fmtTime, fmtTimeMs, clamp } from '../util.js';

const API = '/functions/v1/app';
const SOLFEGE = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
function noteDisplay(midi) {
  const m = Math.round(midi);
  return `${midiToName(m)}（${SOLFEGE[((m % 12) + 12) % 12]}）`;
}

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
        <button class="btn btn-sm" id="stProbeBtn" type="button" title="分析当前播放位置附近的音高：告诉你这是什么音（C/D/E…），并弹出参考音试听">识别当前位置的音（音名）</button>
        <label class="check"><input type="checkbox" id="stLoop" checked> 整曲循环</label>
      </div>
      <p class="hint">点波形任意位置跳转；设好 A、B 两点后会优先在 A→B 之间循环。</p>
    </section>

    <section class="card" id="stAnalyze" hidden>
      <div class="card-head"><h3>3 · 和弦草稿（自动扒）</h3><span class="card-sub">按小节做和弦模板匹配，结果可手动改</span></div>
      <div class="toolbar">
        <label class="field">BPM <input type="number" id="stBpm" min="40" max="220" step="1" value="96" class="num-input"></label>
        <label class="field">和弦切分
          <select id="stSegs" class="text-input">
            <option value="1">每小节 1 个</option>
            <option value="2">每 2 拍 1 个（更细）</option>
            <option value="4">每拍 1 个（最细）</option>
          </select>
        </label>
        <button class="btn btn-accent btn-sm" id="stAnalyzeBtn" type="button">重新分析</button>
        <button class="btn btn-sm" id="stAutoBpm" type="button" title="按当前片段自动测 BPM 并自动对齐第 1 小节起点">自动测速 + 对齐起点</button>
        <span class="bpm-cands" id="stBpmCands"></span>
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

    <section class="card" id="stMelody" hidden>
      <div class="card-head"><h3>5 · 自动扒谱（AI 复音 / 快速单音）→ 生成乐谱图</h3><span class="card-sub">AI 档用离线 Basic Pitch 神经网络，能同时扒和弦 / 双音 / 分解和弦；快速档纯 DSP 扒单音。结果都能看六线谱、生成乐谱图 PNG/PDF 存谱库</span></div>
      <div class="toolbar">
        <button class="btn btn-accent btn-sm" id="stAiBtn" type="button">AI 扒谱（复音 · 更准）</button>
        <button class="btn btn-sm" id="stMelBtn" type="button">快速扒旋律（单音）</button>
        <label class="field">AI 灵敏度
          <select id="stAiSens" class="text-input">
            <option value="0.42">严格（少杂音）</option>
            <option value="0.32" selected>标准</option>
            <option value="0.24">宽松（多抓音）</option>
          </select>
        </label>
        <label class="field">结果模式
          <select id="stAiMode" class="text-input">
            <option value="poly">复音（和弦 / 多音）</option>
            <option value="mono">单旋律（每个起音只留最强音）</option>
          </select>
        </label>
      </div>
      <div class="toolbar">
        <button class="btn btn-sm" id="stMelPlay" type="button" disabled>试听识别结果</button>
        <button class="btn btn-sm" id="stMelScore" type="button" disabled>生成六线谱（可播放/光标）</button>
        <button class="btn btn-sm" id="stMelImg" type="button" disabled>生成乐谱图</button>
      </div>
      <p class="hint" id="stMelInfo">AI 档：有 AB 循环就只扒 A→B 那段（超过 30 秒只取前 30 秒），否则从“第 1 小节起点”开始扒 30 秒；纯前端离线跑，首次加载模型 1~2 秒。快速档：最多扒 90 秒单音旋律。节拍对齐前先把 BPM 和 “当前位置 = 第 1 小节起点” 设好。</p>
      <div id="stMelEdit" hidden>
        <div class="mel-edit-head">
          <strong class="mel-edit-title">识别结果（可编辑）</strong>
          <span class="hint" id="stMelCount"></span>
          <button class="btn btn-sm" id="stMelAddToggle" type="button">点指板补音：关</button>
        </div>
        <div class="fb-wrap fb-wrap--compact" id="stMelFb" hidden></div>
        <ol class="draft-list mel-edit-list" id="stMelList"></ol>
        <p class="hint">这里可以逐音删掉错音、改弦/品；每行点 ▶ 做 A/B 对照（先放原曲那一下，再弹这个音，听像不像同一个音）；打开“点指板补音”后，播放到想加音的位置点指板即可补一个音。改完直接点“生成六线谱 / 生成乐谱图”就用修改后的结果。</p>
      </div>
      <div id="stMelPreview" hidden>
        <div class="mel-preview-wrap"><img id="stMelImgEl" class="sheet-img" alt="自动扒谱乐谱图"></div>
        <div class="toolbar">
          <input type="text" id="stMelName" class="text-input" placeholder="乐谱名字（存进谱库）" maxlength="60">
          <button class="btn btn-accent btn-sm" id="stMelSavePdf" type="button">存为 PDF 到谱库</button>
          <button class="btn btn-sm" id="stMelSavePng" type="button">存为图片到谱库</button>
        </div>
        <p class="hint">存进去后在“我的 → 谱库”或“曲库 → 我的导入”里点开就能看；图片也可以直接长按 / 截图保存。</p>
      </div>
    </section>

    <section class="card" id="stStems" hidden>
      <div class="card-head"><h3>6 · 分轨扒谱（先拆音轨，选一条自动扒）</h3><span class="card-sub">离线 Demucs 6 轨模型把歌拆成：鼓 / 贝斯 / 其他 / 人声 / 吉他 / 钢琴；每条可试听，点“用这条 → 自动扒谱”会切换成这条轨并自动测速 + AI 扒谱（仅安卓 App 内可用）</span></div>
      <div class="toolbar">
        <label class="field">范围
          <select id="stSepRange" class="text-input">
            <option value="all">整首（较慢）</option>
            <option value="ab">当前 AB 片段</option>
            <option value="15">前 15 秒（快速试）</option>
          </select>
        </label>
        <button class="btn btn-accent btn-sm" id="stSepBtn" type="button">开始分轨</button>
        <button class="btn btn-sm" id="stSepOrig" type="button" hidden>切回原曲</button>
      </div>
      <p class="hint" id="stSepInfo">整首 3~4 分钟的歌手机可能跑 1~5 分钟（按 7.8 秒一段逐段算，带进度）；只想先试把范围改成“前 15 秒”。首次使用会下载分轨模型（约 130MB，一次下载后离线）。注意：模型的「吉他 / 钢琴」两轨是实验性拆分，钢琴常会被分进吉他轨（官方说明），你挑“有声音、像你要扒的乐器”那条就行——AI 扒谱不挑乐器。</p>
      <div class="stem-list" id="stStemList" hidden></div>
      <p class="hint" id="stStemNow"></p>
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
    segs: 1,
    segDur: 0,
    melody: null,
    sheetCanvas: null,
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
    $('#stMelody').hidden = false;
    $('#stStems').hidden = false;
    resetMelody();
    resetStems();
    if (stBpmCands) stBpmCands.innerHTML = '';
    // 切歌后趁空闲预热 AI 模型（TFJS + Basic Pitch），第一次点“AI 扒谱”就不用干等十来秒
    setTimeout(() => { warmupBasicPitch().catch(() => { /* 预热失败不影响手动使用 */ }); }, 1200);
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

  function probeNoteAt(t) {
    if (!st.samples) return null;
    const sr = st.sampleRate;
    const N = Math.min(8192, Math.max(2048, Math.round(sr * 0.16)));
    const frames = [];
    for (let off = -0.08; off <= 0.24; off += 0.05) {
      const start = Math.floor((t + off) * sr) - Math.floor(N / 2);
      if (start < 0 || start + N > st.samples.length) continue;
      const res = detectPitch(st.samples.subarray(start, start + N), sr, { minFreq: 65, maxFreq: 1300, threshold: 0.12, silenceRms: 0.004 });
      if (res.freq > 0 && res.clarity > 0.45) frames.push({ freq: res.freq, clarity: res.clarity });
    }
    if (!frames.length) return null;
    frames.sort((x, y) => y.clarity - x.clarity);
    const top = frames.slice(0, Math.min(5, frames.length));
    const mids = top.map((f2) => freqToMidi(f2.freq)).sort((x, y) => x - y);
    const med = mids[Math.floor(mids.length / 2)];
    const nearest = Math.round(med);
    return { midi: nearest, name: midiToName(nearest), freq: top[0].freq, cents: Math.round((med - nearest) * 100), clarity: top[0].clarity };
  }

  $('#stProbeBtn').addEventListener('click', () => {
    if (!st.samples) return;
    const t = audioEl.currentTime;
    const r = probeNoteAt(t);
    if (!r) {
      msg(`在 ${fmtTimeMs(t)} 附近没抓到清晰单音（可能是和弦/鼓点/静音）：把播放/点击波形挪到那个音上再点一次。`);
      return;
    }
    resumeAudio();
    pluck(r.midi, { gain: 0.9 });
    msg(`当前位置 ${fmtTimeMs(t)} 附近识别到：${noteDisplay(r.midi)} · ${r.freq.toFixed(1)} Hz · 偏差 ${r.cents > 0 ? '+' : ''}${r.cents} 音分 · 清晰度 ${Math.round(r.clarity * 100)}%。已用吉他声弹出参考音，点“播放”可从当前位置听原音对比。`);
  });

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
  const stSegs = $('#stSegs');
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
    st.segs = Math.max(1, Math.min(4, Number(stSegs.value) || 1));
    stAnalyzeBtn.disabled = true;
    stKey.textContent = '调性：分析中…';
    setTimeout(() => {
      try {
        const res = analyzeBars(st.samples, st.sampleRate, {
          bpm: st.bpm, beatsPerBar: 4, offsetSec: st.offset, chordsPerBar: st.segs,
        });
        st.analysis = res;
        st.barDur = res.barDur;
        st.segs = res.segs;
        st.segDur = res.segDur;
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
        msg(`已按 ${st.bpm} BPM 生成 ${res.totalBars} 小节和弦草稿（${st.segs > 1 ? `每小节 ${st.segs} 段` : '每小节 1 个'}），可直接改。`);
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
    el.textContent = st.bars.length ? chordChartText(st.bars, 4 * (st.segs || 1)) : '（分析后显示）';
  }

  function barLabel(i) {
    const segs = st.segs || 1;
    if (segs <= 1) return String(i + 1);
    if (segs === 2) return `${Math.floor(i / 2) + 1}${i % 2 === 0 ? 'a' : 'b'}`;
    return `${Math.floor(i / segs) + 1}.${(i % segs) + 1}`;
  }

  function renderBars() {
    stBars.innerHTML = st.bars.map((b, i) => `
      <div class="bar-block" data-bar="${i}">
        <span class="bar-no">${barLabel(i)}</span>
        <select class="bar-select" data-bar-select="${i}" aria-label="第 ${barLabel(i)} 段和弦">${CHORD_OPTIONS}</select>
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
    const segDur = st.segDur || st.barDur;
    let idx = -1;
    if (t >= st.offset) {
      const k = Math.floor((t - st.offset) / segDur);
      if (k >= 0 && k < st.bars.length) idx = k;
    }
    if (idx === st.activeBar) return;
    st.activeBar = idx;
    stBars.querySelectorAll('.bar-block').forEach((el) => {
      el.classList.toggle('is-on', Number(el.dataset.bar) === idx);
    });
    if (idx >= 0) {
      showChord(st.bars[idx]);
      const segs = st.segs || 1;
      const posLabel = segs > 1
        ? `第 ${Math.floor(idx / segs) + 1} 小节（第 ${(idx % segs) + 1}/${segs} 拍段）`
        : `第 ${idx + 1} 小节`;
      stNowHint.textContent = `${posLabel} · 置信度 ${Math.round((st.bars[idx].confidence || 0) * 100)}%`;
      const el = stBars.querySelector(`.bar-block[data-bar="${idx}"]`);
      if (el && st.playing) el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  }

  stAnalyzeBtn.addEventListener('click', runAnalysis);
  const stAutoBpm = $('#stAutoBpm');
  const stBpmCands = $('#stBpmCands');
  stBpmCands.addEventListener('click', (e) => {
    const b = e.target.closest('[data-bpm]');
    if (!b) return;
    stBpm.value = b.dataset.bpm;
    msg(`已改用候选 ${b.dataset.bpm} BPM，重新分析中…`);
    runAnalysis();
  });
  stAutoBpm.addEventListener('click', () => {
    if (!st.samples) return;
    const ra = (st.abA != null && st.abB != null) ? Math.min(st.abA, st.abB) : clamp(st.offset, 0, Math.max(0, st.duration - 2));
    const rb = (st.abA != null && st.abB != null) ? Math.max(st.abA, st.abB) : Math.min(st.duration, ra + 40);
    if (rb - ra < 4) { msg('片段太短（至少 4 秒）没法稳妥测速：先把 AB 设长一点，或清除 AB 用整段。'); return; }
    stAutoBpm.disabled = true;
    msg('正在自动测速…');
    setTimeout(() => {
      try {
        const r = estimateTempo(st.samples, st.sampleRate, { startSec: ra, endSec: rb });
        if (!r) { msg('这段音频的节奏特征不明显，自动测速失败：请手动填 BPM。'); return; }
        st.bpm = clamp(Math.round(r.bpm), 40, 220);
        stBpm.value = String(st.bpm);
        st.offset = clamp(Math.round(r.offsetSec * 1000) / 1000, 0, Math.max(0, st.duration - 0.2));
        const cands = (r.candidates && r.candidates.length ? r.candidates : [r.bpm]).slice(0, 4);
        stBpmCands.innerHTML = cands.map((b) => `<button type="button" class="preset-chip${Math.abs(b - r.bpm) < 0.05 ? ' is-active' : ''}" data-bpm="${b}" title="点一下改用这个候选 BPM 重新分析">${b}</button>`).join('');
        msg(`自动测速：约 ${r.bpm} BPM（置信度 ${Math.round(r.confidence * 100)}%；候选 ${cands.join(' / ')}，可点旁边小按钮切换），第 1 小节起点对齐到 ${fmtTimeMs(st.offset)}。`);
        runAnalysis();
      } catch (err) {
        msg('自动测速失败：' + (err && err.message ? err.message : err));
      } finally {
        stAutoBpm.disabled = false;
      }
    }, 30);
  });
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

  /* ---------- 自动扒旋律 → 乐谱 ---------- */
  const stMelBtn = $('#stMelBtn');
  const stMelPlay = $('#stMelPlay');
  const stMelScore = $('#stMelScore');
  const stMelImg = $('#stMelImg');
  const stMelInfo = $('#stMelInfo');
  const stMelPreview = $('#stMelPreview');
  const stMelImgEl = $('#stMelImgEl');
  const stMelName = $('#stMelName');
  const stAiBtn = $('#stAiBtn');
  const stAiSens = $('#stAiSens');
  const stAiMode = $('#stAiMode');
  const MEL_HINT = 'AI 档：有 AB 循环就只扒 A→B 那段（超过 60 秒只取前 60 秒），否则从“第 1 小节起点”开始扒 60 秒；纯前端离线跑。快速档：最多扒 90 秒单音旋律。想更准：先点“自动测速 + 对齐起点”，或分轨后选一条再扒；单旋律可选“结果模式：单旋律”。';
  const MEL_MAX_SEC = 90;
  const AI_MAX_SEC = 60;
  let aiRunning = false;

  const stMelEdit = $('#stMelEdit');
  const stMelCount = $('#stMelCount');
  const stMelList = $('#stMelList');
  const stMelAddToggle = $('#stMelAddToggle');
  const stMelFb = $('#stMelFb');
  let melAddMode = false;

  function setMelEditVisible(on) {
    stMelEdit.hidden = !on;
    if (!on) {
      stMelAddToggle.textContent = '点指板补音：关';
      stMelAddToggle.classList.remove('is-on');
      stMelFb.hidden = true;
      melAddMode = false;
    }
  }

  function invalidateSheet() {
    st.sheetCanvas = null;
    stMelPreview.hidden = true;
  }

  function renderMelodyEditor() {
    const notes = st.melody && st.melody.notes ? st.melody.notes : [];
    if (!notes.length) {
      stMelList.innerHTML = '';
      setMelEditVisible(false);
      return;
    }
    setMelEditVisible(true);
    if (stMelEdit.hidden) stMelEdit.hidden = false;
    stMelCount.textContent = `共 ${notes.length} 个音（${st.melody.source === 'ai' ? 'AI 扒谱' : st.melody.source === 'yin' ? '快速单音' : '手动'}）`;
    const rows = notes.map((n, i) => ({ n, i })).sort((a, b) => a.n.t - b.n.t || a.n.string - b.n.string);
    stMelList.innerHTML = rows.map(({ n, i }) => `
      <li class="draft-item mel-edit-item" data-note-row="${i}">
        <span class="draft-time">${fmtTimeMs(n.t)}</span>
        <span class="draft-note"><b>${esc(noteDisplay(openMidi('standard', n.string) + n.fret))}</b></span>
        <button type="button" class="draft-play" data-note-play="${i}" aria-label="A/B 对照试听" title="A/B 对照：先放原曲那一下，再弹这个音，对照听像不像">▶</button>
        <select class="mel-string" data-note-string="${i}" aria-label="弦">${STRING_LABELS.map((l, s) => `<option value="${s}">${l}</option>`).join('')}</select>
        <input type="number" class="num-input mel-fret" data-note-fret="${i}" min="0" max="24" step="1" value="${n.fret}" aria-label="品位">
        <span class="hint">品</span>
        <button type="button" class="draft-del" data-note-del="${i}" aria-label="删除这个音">删</button>
      </li>
    `).join('');
    stMelList.querySelectorAll('.mel-string').forEach((sel) => {
      const i = Number(sel.dataset.noteString);
      sel.value = String(notes[i].string);
    });
  }

  function afterNotesChange() {
    invalidateSheet();
    const n = st.melody && st.melody.notes ? st.melody.notes.length : 0;
    stMelPlay.disabled = !n;
    stMelScore.disabled = !n;
    stMelImg.disabled = !n;
    renderMelodyEditor();
    if (!n) setMelEditVisible(false);
  }

  stMelList.addEventListener('click', (e) => {
    const playB = e.target.closest('[data-note-play]');
    if (playB) {
      if (!st.melody) return;
      const n = st.melody.notes[Number(playB.dataset.notePlay)];
      if (n) {
        resumeAudio();
        if (st.samples) {
          const seekTo = Math.max(0, n.t - 0.35);
          const rate = audioEl.playbackRate || 1;
          audioEl.currentTime = seekTo;
          audioEl.play().catch(() => {});
          pluck(openMidi('standard', n.string) + n.fret, { when: 0.05 + 0.8 / rate, gain: 0.95 });
          msg(`A/B 对照：先放原曲 ${fmtTimeMs(seekTo)} 附近约 0.8 秒，再弹识别结果 ${noteDisplay(n.midi)}（${STRING_LABELS[n.string]} ${n.fret} 品）—— 听听像不像同一个音；不像就改弦/品或删掉。`);
        } else {
          pluck(openMidi('standard', n.string) + n.fret, { gain: 0.9 });
          msg(`试听：${noteDisplay(n.midi)} · ${STRING_LABELS[n.string]} ${n.fret} 品 —— 对照原曲听听是不是这个音。`);
        }
      }
      return;
    }
    const del = e.target.closest('.draft-del');
    if (!del || !st.melody) return;
    const i = Number(del.dataset.noteDel);
    st.melody.notes.splice(i, 1);
    if (!st.melody.notes.length) {
      setMelodyResult([], {});
      msg('已删除这个音；音符已全部删完，可以重新扒或打开“点指板补音”。');
    } else {
      afterNotesChange();
      msg('已删除这个音。');
    }
  });

  stMelList.addEventListener('change', (e) => {
    const notes = st.melody && st.melody.notes;
    if (!notes) return;
    const sel = e.target.closest('[data-note-string]');
    const fr = e.target.closest('[data-note-fret]');
    const edit = (n, patch) => {
      Object.assign(n, patch);
      n.midi = openMidi('standard', n.string) + n.fret;
      invalidateSheet();
      renderMelodyEditor();
      msg(`已改：${fmtTimeMs(n.t)} → ${noteDisplay(n.midi)}（${STRING_LABELS[n.string]} ${n.fret} 品）`);
    };
    if (sel) {
      const n = notes[Number(sel.dataset.noteString)];
      if (n) edit(n, { string: clamp(Number(sel.value) || 0, 0, 5) });
    } else if (fr) {
      const n = notes[Number(fr.dataset.noteFret)];
      if (n) edit(n, { fret: clamp(Math.round(Number(fr.value) || 0), 0, 24) });
    }
  });

  stMelAddToggle.addEventListener('click', () => {
    if (!st.melody) {
      // 没有任何结果时也允许补音：先建一个空结果
      st.melody = { notes: [], startT: st.offset, endT: st.offset, source: 'manual', bpm: st.bpm, offset: st.offset };
    }
    melAddMode = !melAddMode;
    stMelAddToggle.textContent = melAddMode ? '点指板补音：开（点格子加音）' : '点指板补音：关';
    stMelAddToggle.classList.toggle('is-on', melAddMode);
    stMelFb.hidden = !melAddMode;
    if (melAddMode) {
      stMelEdit.hidden = false;
      stMelFb.innerHTML = fretboardSVG({ frets: 12, tuning: 'standard', showNames: false, compact: true });
      bindFretboardClicks(stMelFb.querySelector('svg'), (s, f) => {
        if (!melAddMode) return;
        resumeAudio();
        pluck(openMidi('standard', s) + f, { gain: 0.85 });
        if (!st.melody) st.melody = { notes: [], source: 'manual', bpm: st.bpm, offset: st.offset };
        const t = Math.round(audioEl.currentTime * 1000) / 1000;
        const midi = openMidi('standard', s) + f;
        st.melody.notes.push({ t, dur: 0.3, midi, amp: 1, string: s, fret: f, added: true });
        afterNotesChange();
        msg(`补了一个音：${fmtTimeMs(t)} · ${STRING_LABELS[s]} ${f} 品（${midiToName(midi)}）；播到想加的位置再点指板可继续补。`);
      });
    }
  });

  function resetMelody() {
    st.melody = null;
    st.sheetCanvas = null;
    stMelPreview.hidden = true;
    stMelImgEl.removeAttribute('src');
    stMelInfo.textContent = MEL_HINT;
    stMelPlay.disabled = true;
    stMelScore.disabled = true;
    stMelImg.disabled = true;
    setMelEditVisible(false);
    stMelList.innerHTML = '';
    if (!aiRunning) stAiBtn.disabled = false;
  }

  function melRange() {
    if (st.abA != null && st.abB != null) {
      return [Math.min(st.abA, st.abB), Math.max(st.abA, st.abB)];
    }
    const a = clamp(st.offset, 0, Math.max(0, st.duration - 1));
    return [a, Math.min(st.duration, a + MEL_MAX_SEC)];
  }

  function aiRange() {
    if (st.abA != null && st.abB != null) {
      const a = Math.min(st.abA, st.abB);
      return [a, Math.min(Math.max(st.abA, st.abB), a + AI_MAX_SEC)];
    }
    const a = clamp(st.offset, 0, Math.max(0, st.duration - 1));
    return [a, Math.min(st.duration, a + AI_MAX_SEC)];
  }

  function setMelodyResult(notes, meta) {
    if (!notes.length) {
      st.melody = null;
      stMelPlay.disabled = true;
      stMelScore.disabled = true;
      stMelImg.disabled = true;
      stMelList.innerHTML = '';
      setMelEditVisible(false);
      invalidateSheet();
      return;
    }
    st.melody = { notes, bpm: st.bpm, offset: st.offset, ...meta };
    afterNotesChange();
  }

  function filterMono(notes) {
    if (!notes || !notes.length) return [];
    const best = new Map();
    for (const n of notes) {
      const key = Math.round(n.t * 100) / 100;
      const old = best.get(key);
      if (!old || (n.amp || 0) > (old.amp || 0)) best.set(key, n);
    }
    return [...best.values()].sort((x, y) => x.t - y.t);
  }

  // 切换“复音 / 单旋律”时不用重跑模型：用上一次 AI 的完整复音结果即时过滤
  stAiMode.addEventListener('change', () => {
    if (!st.melody || st.melody.source !== 'ai' || !Array.isArray(st.melody.poly)) return;
    const mono = stAiMode.value === 'mono';
    const poly = st.melody.poly;
    const notes = mono ? filterMono(poly) : poly.slice();
    setMelodyResult(notes, {
      startT: st.melody.startT, endT: st.melody.endT, source: 'ai', rawCount: st.melody.rawCount, poly,
    });
    msg(mono
      ? `已切到单旋律模式（每个起音只留最强音）：${poly.length} → ${notes.length} 个音，无需重新识别。`
      : `已切回复音模式（和弦 / 多音）：${notes.length} 个音，无需重新识别。`);
  });

  function startAiTranscribe() {
    if (!st.samples || aiRunning) return;
    st.bpm = clamp(Number(stBpm.value) || 96, 40, 220);
    const [a, b] = aiRange();
    if (b - a < 0.5) { msg('片段太短（不到 0.5 秒）：先设好 A/B 或换个位置再扒。'); return; }
    const trimmed = (st.abA != null && st.abB != null) && (Math.max(st.abA, st.abB) - Math.min(st.abA, st.abB) > AI_MAX_SEC + 0.05);
    const monoMode = stAiMode && stAiMode.value === 'mono';
    aiRunning = true;
    stAiBtn.disabled = true;
    stMelBtn.disabled = true;
    stMelInfo.textContent = '正在加载 AI 模型（已预热，通常一两秒内就绪）…';
    msg('AI 扒谱：正在加载离线模型…');
    setTimeout(async () => {
      try {
        const t0 = performance.now();
        const { raw } = await runBasicPitch(st.samples, st.sampleRate, {
          startSec: a, endSec: b,
          onProgress: (p) => {
            const pct = Math.min(99, Math.round(p * 100));
            stMelInfo.textContent = `AI 扒谱中… ${pct}%（片段 ${fmtTimeMs(a)}–${fmtTimeMs(b)}，共 ${Math.round(b - a)} 秒；首次跑会慢一点）`;
          },
        });
        const ampThresh = Number(stAiSens.value) || 0.32;
        const res = bpNotesToTab(raw, { ampThresh, offset: a });
        const ms = Math.round(performance.now() - t0);
        const poly = res.tabEvents;
        const notes = monoMode ? filterMono(poly) : poly;
        setMelodyResult(notes, { startT: a, endT: b, source: 'ai', rawCount: raw.length, poly });
        if (!notes.length) {
          stMelInfo.textContent = `AI 在 ${fmtTimeMs(a)}–${fmtTimeMs(b)} 没识别出音符（原始候选 ${raw.length} 个都被当作杂音滤掉了）。把灵敏度调成“宽松”再试，或换一段更清晰的片段。`;
          msg('AI 没识别到音符：试试“宽松”灵敏度或换片段。');
        } else {
          const names = notes.slice(0, 12).map((n) => midiToName(n.midi)).join(' ');
          const filtered = raw.length > notes.length ? `，已滤掉 ${raw.length - notes.length} 个碎片/泛音` : '';
          stMelInfo.textContent = `AI 识别到 ${notes.length} 个音${monoMode ? '（单旋律：每拍只留最强音）' : ''}（片段 ${fmtTimeMs(a)}–${fmtTimeMs(b)}，耗时 ${(ms / 1000).toFixed(1)} 秒${filtered}${trimmed ? `；超过 ${AI_MAX_SEC} 秒只取了前 ${AI_MAX_SEC} 秒，后面的可以设 AB 分段扒` : ''}）：${names}${notes.length > 12 ? ' …' : ''} —— 建议先“试听识别结果”或逐音点 ▶ 核对；旁边“结果模式”可秒切单旋律/复音，不用重跑。`;
          msg('AI 扒谱完成：可在下面列表逐音点 ▶ 对照原曲，或“生成六线谱” / “生成乐谱图”。');
        }
      } catch (err) {
        stMelInfo.textContent = 'AI 识别失败：' + (err && err.message ? err.message : err);
        msg('AI 识别失败：' + (err && err.message ? err.message : err));
      } finally {
        aiRunning = false;
        stAiBtn.disabled = false;
        stMelBtn.disabled = false;
      }
    }, 30);
  }
  stAiBtn.addEventListener('click', () => { startAiTranscribe(); });

  stMelBtn.addEventListener('click', () => {
    if (!st.samples) return;
    const [a, b] = melRange();
    if (b - a < 1) { msg('区间太短（不到 1 秒）：先设好 A/B 或换个位置再扒。'); return; }
    stMelBtn.disabled = true;
    stMelInfo.textContent = '正在逐帧识别音高，请稍等…';
    setTimeout(() => {
      try {
        const t0 = performance.now();
        const raw = transcribeMelody(st.samples, st.sampleRate, { startSec: a, endSec: b, minDurSec: 0.08 });
        const notes = melodyToTabEvents(raw);
        const ms = Math.round(performance.now() - t0);
        setMelodyResult(notes, { startT: a, endT: b, source: 'yin' });
        if (!notes.length) {
          stMelInfo.textContent = `区间 ${fmtTimeMs(a)}–${fmtTimeMs(b)} 没识别到清晰的单音旋律。试试只截取旋律最清楚的片段（设 A/B），或换一首旋律线条更明显的歌。`;
          msg('没识别到清晰旋律。');
        } else {
          const names = notes.slice(0, 10).map((n) => midiToName(n.midi)).join(' ');
          stMelInfo.textContent = `快速档识别到 ${notes.length} 个单音（${fmtTimeMs(a)}–${fmtTimeMs(b)}，耗时 ${ms} ms）：${names}${notes.length > 10 ? ' …' : ''} —— 结果像草稿，建议先“试听识别结果”核对。`;
          msg('旋律识别完成：可“试听识别结果”，或“生成六线谱” / “生成乐谱图”。');
        }
      } catch (err) {
        stMelInfo.textContent = '识别失败';
        msg('识别失败：' + (err && err.message ? err.message : err));
      } finally {
        stMelBtn.disabled = false;
      }
    }, 30);
  });

  stMelPlay.addEventListener('click', () => {
    if (!st.melody || !st.melody.notes.length) { msg('先点“AI 扒谱”或“快速扒旋律”。'); return; }
    const c = resumeAudio();
    const base = c.currentTime + 0.15;
    const t0 = st.melody.notes[0].t;
    for (const n of st.melody.notes) {
      pluck(openMidi('standard', n.string) + n.fret, { when: base - c.currentTime + Math.max(0, n.t - t0), gain: 0.85 });
    }
    msg(`正在用吉他音色试听识别出的 ${st.melody.notes.length} 个音（按原曲时间间隔）…`);
  });

  stMelScore.addEventListener('click', () => {
    if (!st.melody || !st.melody.notes.length) { msg('先点“AI 扒谱”或“快速扒旋律”。'); return; }
    const isAi = st.melody.source === 'ai';
    const events = st.melody.notes.map((n) => ({ t: n.t, string: n.string, fret: n.fret }));
    const tex = draftToAlphaTex(events, { bpm: st.bpm, offset: st.offset, title: `${isAi ? 'AI 扒谱' : '自动扒谱'} · ${st.title || '草稿'}` });
    if (!tex) { msg('生成失败：没有有效音符。'); return; }
    app.navigate('scores', {
      tex,
      title: `${isAi ? 'AI 扒谱' : '自动扒谱'} → 六线谱（${st.title || '未命名'} · ${st.bpm} BPM）`,
      desc: isAi
        ? '由离线 Basic Pitch 神经网络识别（支持复音：和弦/双音/分解和弦），按起音聚成拍点、自动分配弦与品位，并量化到 16 分音符网格；节奏可能与原曲有出入，完整演奏可再用听写板微调。'
        : '由单音旋律自动识别并量化到 16 分音符网格；把位分配按“少换弦 + 偏好低品位”自动选，节奏可能与原曲有出入。',
      level: isAi ? 'AI 扒谱' : '自动扒谱',
    });
  });

  stMelImg.addEventListener('click', () => {
    if (!st.melody || !st.melody.notes.length) { msg('先点“AI 扒谱”或“快速扒旋律”。'); return; }
    const isAi = st.melody.source === 'ai';
    try {
      const qn = quantizeNotesToBeats(st.melody.notes, { bpm: st.bpm, offset: st.offset, grid: 0.25 });
      if (!qn.length) { msg('这些音都在第 1 小节起点之前排不进谱里：设好“第 1 小节起点”或 AB 范围再试。'); return; }
      const segs = st.segs || 1;
      const chords = st.bars.length
        ? Array.from({ length: Math.ceil(st.bars.length / segs) }, (_, i) => st.bars[i * segs].name)
        : null;
      const keyName = st.analysis && st.analysis.key ? `调性 ${st.analysis.key.best.name}` : '';
      const canvas = renderSheetCanvas({
        title: st.title || '自动扒谱',
        subtitle: isAi ? 'AI 扒谱 · Basic Pitch 复音' : '自动扒谱（单音旋律）',
        bpm: st.bpm,
        keyName,
        chords,
        notes: qn,
      });
      st.sheetCanvas = canvas;
      stMelImgEl.src = canvas.toDataURL('image/png');
      stMelName.value = `${isAi ? 'AI 扒谱' : '自动扒谱'} · ${st.title || '未命名'}`;
      stMelPreview.hidden = false;
      msg('乐谱图已生成：可“存为 PDF 到谱库”或“存为图片到谱库”。');
    } catch (err) {
      msg('生成乐谱图失败：' + (err && err.message ? err.message : err));
    }
  });

  async function saveSheet(kind) {
    if (!st.sheetCanvas) { msg('先点“生成乐谱图”。'); return; }
    const name = (stMelName.value || '').trim() || `自动扒谱 · ${st.title || '未命名'}`;
    const canvas = st.sheetCanvas;
    try {
      let bytes;
      let label;
      if (kind === 'pdf') {
        const jpeg = await canvasToJpegBytes(canvas);
        bytes = buildImagePdf(jpeg, canvas.width, canvas.height);
        label = 'PDF';
      } else {
        bytes = await canvasToPngBytes(canvas);
        label = '图片';
      }
      const id = uid();
      const ext = kind === 'pdf' ? '.pdf' : '.png';
      await fileStore.putFile({
        id, name: name + ext, mime: kind === 'pdf' ? 'application/pdf' : 'image/png',
        kind, bytes, createdAt: Date.now(),
      });
      store.addLibraryItem({ type: 'file', title: name, kind, fileId: id, size: bytes.length, source: `自动扒谱 · ${st.title || ''}` });
      msg(`已把 ${label} 存进谱库：“${name}”。到“我的 → 谱库”或“曲库 → 我的导入”点开就能看。`);
    } catch (err) {
      msg('保存失败：' + (err && err.message ? err.message : err));
    }
  }
  $('#stMelSavePdf').addEventListener('click', () => saveSheet('pdf'));
  $('#stMelSavePng').addEventListener('click', () => saveSheet('img'));

  /* ---------- 分轨（原生 ONNX Demucs 6s；仅安卓 App；整首流式分块） ---------- */
  const stSepBtn = $('#stSepBtn');
  const stSepOrig = $('#stSepOrig');
  const stSepInfo = $('#stSepInfo');
  const stStemList = $('#stStemList');
  const stStemNow = $('#stStemNow');
  const stSepRange = $('#stSepRange');
  const SEP_HINT = '整首 3~4 分钟的歌手机可能跑 1~5 分钟（按 7.8 秒一段逐段算，带进度）；只想先试把范围改成“前 15 秒”。首次使用会下载分轨模型（约 130MB，一次下载后离线）。注意：模型的「吉他 / 钢琴」两轨是实验性拆分，钢琴常会被分进吉他轨（官方说明），你挑“有声音、像你要扒的乐器”那条就行——AI 扒谱不挑乐器。';
  const STEM_DEFS = [
    ['drums', '鼓'], ['bass', '贝斯'], ['other', '其他'], ['vocals', '人声'], ['guitar', '吉他'], ['piano', '钢琴'],
  ];
  const stemsState = { stems: [], raw: {}, audio: {}, orig: null, current: null, playing: null, src: null, jobTimer: 0, busy: false };

  function stopStemPlay() {
    if (stemsState.src) {
      try { stemsState.src.onended = null; stemsState.src.stop(); } catch (err) { /* ignore */ }
      try { stemsState.src.disconnect(); } catch (err) { /* ignore */ }
      stemsState.src = null;
    }
    stemsState.playing = null;
    stStemList.querySelectorAll('[data-stem-play]').forEach((b) => { b.textContent = '▶ 试听'; b.classList.remove('is-on'); });
  }

  function resetStems() {
    stopStemPlay();
    if (stemsState.jobTimer) { clearInterval(stemsState.jobTimer); stemsState.jobTimer = 0; }
    stemsState.stems = [];
    stemsState.raw = {};
    stemsState.audio = {};
    stemsState.orig = null;
    stemsState.current = null;
    stemsState.busy = false;
    stStemList.hidden = true;
    stStemList.innerHTML = '';
    stStemNow.textContent = '';
    stSepOrig.hidden = true;
    stSepBtn.disabled = false;
    stSepInfo.textContent = SEP_HINT;
  }

  function sepRange() {
    const mode = stSepRange ? stSepRange.value : 'all';
    if (mode === 'ab' && st.abA != null && st.abB != null) {
      return [Math.min(st.abA, st.abB), Math.max(st.abA, st.abB)];
    }
    if (mode === '15') {
      const a = clamp(st.offset, 0, Math.max(0, st.duration - 1));
      return [a, Math.min(st.duration, a + 15)];
    }
    return [0, st.duration];
  }

  function stemLabel(id) {
    const d = STEM_DEFS.find((x) => x[0] === id);
    return d ? d[1] : id;
  }

  function renderStemList() {
    const have = new Set(stemsState.stems.map((x) => x.id));
    stStemList.hidden = false;
    stStemList.innerHTML = STEM_DEFS.filter(([id]) => have.has(id)).map(([id, label]) => `
      <div class="stem-item" data-stem="${id}">
        <strong class="stem-name">${label}</strong>
        <button class="btn btn-sm" type="button" data-stem-play="${id}">▶ 试听</button>
        <button class="btn btn-accent btn-sm" type="button" data-stem-use="${id}">用这条 → 自动扒谱</button>
      </div>
    `).join('');
  }

  async function ensureStemRaw(id) {
    if (stemsState.raw[id]) return stemsState.raw[id];
    const meta = stemsState.stems.find((x) => x.id === id);
    if (!meta) throw new Error('没有这条轨');
    const rr = await fetch(meta.url);
    if (!rr.ok) throw new Error('读取音轨失败 HTTP ' + rr.status);
    const buf = await rr.arrayBuffer();
    stemsState.raw[id] = buf;
    // 整首轨道的原始 WAV 很大：只留最近 2 条，避免试听/切换把 6 条轨全堆在内存里
    const rk = Object.keys(stemsState.raw);
    if (rk.length > 2) {
      for (const k of rk) {
        if (k !== id && k !== stemsState.current) { delete stemsState.raw[k]; break; }
      }
    }
    return buf;
  }

  async function ensureStemAudio(id) {
    if (stemsState.audio[id]) return stemsState.audio[id];
    const rawBuf = await ensureStemRaw(id);
    const decoded = await getCtx().decodeAudioData(rawBuf.slice(0));
    // 只保留最近 2 条轨的解码缓存，避免整首歌 6 条轨占满内存
    const keys = Object.keys(stemsState.audio);
    if (keys.length >= 2) {
      for (const k of keys) { if (k !== id && k !== stemsState.current) { delete stemsState.audio[k]; break; } }
    }
    stemsState.audio[id] = decoded;
    return decoded;
  }

  stStemList.addEventListener('click', async (e) => {
    const play = e.target.closest('[data-stem-play]');
    if (play) {
      const id = play.dataset.stemPlay;
      if (stemsState.playing === id) { stopStemPlay(); return; }
      stopStemPlay();
      play.textContent = '载入中…';
      try {
        const buf = await ensureStemAudio(id);
        if (stemsState.playing === id) return;
        const c = resumeAudio();
        const src = c.createBufferSource();
        src.buffer = buf;
        const g = c.createGain();
        g.gain.value = 0.9;
        src.connect(g);
        g.connect(c.destination);
        src.onended = () => { if (stemsState.src === src) stopStemPlay(); };
        src.start();
        stemsState.src = src;
        stemsState.playing = id;
        play.textContent = '■ 停止';
        play.classList.add('is-on');
      } catch (err) {
        play.textContent = '▶ 试听';
        msg('试听失败：' + (err && err.message ? err.message : err));
      }
      return;
    }
    const use = e.target.closest('[data-stem-use]');
    if (use) useStem(use.dataset.stemUse);
  });

  async function useStem(id) {
    const label = stemLabel(id);
    stopStemPlay();
    try { audioEl.pause(); } catch (err) { /* ignore */ }
    stStemNow.textContent = `正在读取「${label}」轨…`;
    try {
      const rawBuf = await ensureStemRaw(id);
      const ctx = getCtx();
      const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
      const src = decoded.getChannelData(0);
      const copy = new Float32Array(src.length);
      copy.set(src);
      if (!stemsState.orig) {
        stemsState.orig = {
          samples: st.samples, sampleRate: st.sampleRate, duration: st.duration, title: st.title,
          fileName: st.fileName, url: st.objectUrl, bpm: st.bpm, offset: st.offset,
        };
      }
      st.samples = copy;
      st.sampleRate = decoded.sampleRate;
      st.duration = copy.length / decoded.sampleRate;
      st.title = `${stemsState.orig.title} · ${label}轨`;
      st.offset = 0;
      st.abA = null;
      st.abB = null;
      st.activeBar = -1;
      st.analysis = null;
      st.bars = [];
      st.peaks = computePeaks(copy, st.peaksCount);
      // 直接复用该轨的 WAV 字节当播放源（不再重新编码，整首歌也不占额外内存）
      if (st.objectUrl) { try { URL.revokeObjectURL(st.objectUrl); } catch (err) { /* ignore */ } }
      st.objectUrl = URL.createObjectURL(new Blob([rawBuf], { type: 'audio/wav' }));
      audioEl.src = st.objectUrl;
      $('#stFileInfo').textContent = `已加载：${st.title}（${fmtTimeMs(st.duration)}）`;
      $('#stCur').textContent = '0:00';
      $('#stDur').textContent = fmtTime(st.duration);
      updateAbLabel();
      updateSpeedUi();
      updatePlayBtn();
      renderWave(null);
      resetMelody();
      renderDictationFretboard();
      stSepOrig.hidden = false;
      stemsState.current = id;
      stemsState.audio[id] = decoded;
      // 自动测速 + 对齐起点（最多分析前 45 秒）
      try {
        const tp = estimateTempo(copy, st.sampleRate, { startSec: 0, endSec: Math.min(st.duration, 45) });
        if (tp) {
          st.bpm = clamp(Math.round(tp.bpm), 40, 220);
          stBpm.value = String(st.bpm);
          st.offset = clamp(tp.offsetSec, 0, Math.max(0, st.duration - 0.2));
        }
      } catch (err) { /* 测速失败就用原 BPM */ }
      stStemNow.textContent = `已换成「${label}」轨（${fmtTimeMs(st.duration)}）：自动测速 ${st.bpm} BPM 已对齐，正在自动 AI 扒谱前 ${Math.min(AI_MAX_SEC, Math.round(st.duration - st.offset))} 秒…`;
      msg(`已切换到「${label}」轨：自动测速 ${st.bpm} BPM，正在自动 AI 扒谱…`);
      const el = document.querySelector('#stMelody');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      // 直接自动开扒
      startAiTranscribe();
    } catch (err) {
      stStemNow.textContent = '载入该轨失败：' + (err && err.message ? err.message : err);
      msg('载入该轨失败：' + (err && err.message ? err.message : err));
    }
  }

  function restoreOriginal() {
    const o = stemsState.orig;
    if (!o) return;
    stopStemPlay();
    try { audioEl.pause(); } catch (err) { /* ignore */ }
    if (st.objectUrl) { try { URL.revokeObjectURL(st.objectUrl); } catch (err) { /* ignore */ } }
    st.samples = o.samples;
    st.sampleRate = o.sampleRate;
    st.duration = o.duration;
    st.title = o.title;
    st.fileName = o.fileName;
    st.objectUrl = o.url;
    st.bpm = o.bpm;
    st.offset = o.offset;
    st.abA = null;
    st.abB = null;
    st.activeBar = -1;
    st.analysis = null;
    st.bars = [];
    st.peaks = computePeaks(o.samples, st.peaksCount);
    audioEl.src = o.url;
    stemsState.orig = null;
    stemsState.current = null;
    $('#stFileInfo').textContent = `已加载：${st.title}（${fmtTimeMs(st.duration)}）`;
    $('#stCur').textContent = '0:00';
    $('#stDur').textContent = fmtTime(st.duration);
    updateAbLabel();
    updateSpeedUi();
    updatePlayBtn();
    renderWave(null);
    resetMelody();
    renderDictationFretboard();
    stSepOrig.hidden = true;
    stStemNow.textContent = '已切回原曲。';
    msg('已切回原曲音频。');
  }
  stSepOrig.addEventListener('click', restoreOriginal);

  async function startSeparate() {
    if (!st.samples || stemsState.busy) return;
    if (!window.FretLabNative || typeof window.FretLabNative.hasSeparator !== 'function' || !window.FretLabNative.hasSeparator()) {
      msg('分轨只在安卓 App 内可用（需要本机 ONNX 运行时和离线分轨模型）；浏览器预览里可以先体验 AI 扒谱 / 结果编辑 / 导出 PDF。');
      stSepInfo.textContent = '当前环境没有原生分轨能力：请在安卓 App 里使用分轨。';
      return;
    }
    const [a, b] = sepRange();
    if (b - a < 2) { msg('分轨片段太短（至少 2 秒）：先设好 AB 或换个位置。'); return; }
    stemsState.busy = true;
    stSepBtn.disabled = true;
    stopStemPlay();
    stStemList.hidden = true;
    stStemList.innerHTML = '';
    stStemNow.textContent = '';
    stemsState.stems = [];
    stemsState.raw = {};
    stemsState.audio = {};
    stSepInfo.textContent = '正在把音频分片上传给本机分轨服务…';
    msg('分轨：准备中…');
    try {
      const SR = 44100;
      const totalFrames = Math.max(1, Math.floor((b - a) * SR));
      const srIn = st.sampleRate;
      const step = srIn / SR;
      const upId = 'u' + Date.now().toString(36) + Math.floor(Math.random() * 1e8).toString(36);
      const CHUNK_FRAMES = 30 * SR; // 每次上传 30 秒 PCM（约 10.6MB）
      for (let offF = 0; offF < totalFrames; offF += CHUNK_FRAMES) {
        const nF = Math.min(CHUNK_FRAMES, totalFrames - offF);
        const buf = new Float32Array(nF * 2);
        for (let i = 0; i < nF; i++) {
          const pos = a * srIn + (offF + i) * step;
          const i0 = Math.floor(pos);
          const fr = pos - i0;
          const x0 = st.samples[Math.min(st.samples.length - 1, Math.max(0, i0))];
          const x1 = st.samples[Math.min(st.samples.length - 1, i0 + 1)];
          const v = x0 + (x1 - x0) * fr;
          buf[i * 2] = v;
          buf[i * 2 + 1] = v;
        }
        const ur = await fetch(API + '/api/separate-upload?id=' + upId, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: buf.buffer,
        });
        let uj = null;
        try { uj = await ur.json(); } catch (err) { uj = null; }
        if (!ur.ok || !uj || uj.ok !== true) throw new Error((uj && uj.message) || ('上传失败 HTTP ' + ur.status));
        stSepInfo.textContent = `正在上传音频给本机分轨服务… ${Math.min(100, Math.round(((offF + nF) / totalFrames) * 100))}%（共 ${Math.round(b - a)} 秒）`;
      }
      stSepInfo.textContent = '音频已上传，正在启动分轨（首次会下载模型，请保持联网）…';
      const r = await fetch(API + '/api/separate?id=' + upId + '&frames=' + totalFrames + '&sr=44100', { method: 'POST' });
      let j = null;
      try { j = await r.json(); } catch (err) { j = null; }
      if (!r.ok || !j || j.ok !== true) throw new Error((j && (j.message || j.error)) || ('HTTP ' + r.status));
      const jobId = j.jobId;
      const done = await new Promise((resolve, reject) => {
        if (stemsState.jobTimer) clearInterval(stemsState.jobTimer);
        stemsState.jobTimer = setInterval(async () => {
          try {
            const sr = await fetch(API + '/api/separate-status?id=' + encodeURIComponent(jobId));
            const sj = await sr.json();
            if (!sj.ok) { clearInterval(stemsState.jobTimer); stemsState.jobTimer = 0; reject(new Error(sj.message || sj.error || '分轨任务失败')); return; }
            if (sj.state === 'done') { clearInterval(stemsState.jobTimer); stemsState.jobTimer = 0; resolve(sj); return; }
            if (sj.state === 'error') { clearInterval(stemsState.jobTimer); stemsState.jobTimer = 0; reject(new Error(sj.message || '分轨失败')); return; }
            const pct = Math.round((sj.progress || 0) * 100);
            stSepInfo.textContent = sj.message || `分轨中… ${pct}%（${Math.round(b - a)} 秒，共 ${sj.chunks || '?'} 段）`;
          } catch (err) { /* 网络抖动：下次继续轮询 */ }
        }, 1500);
      });
      stemsState.stems = (done.stems || []).map((x) => ({ id: x.id, url: x.url, seconds: x.seconds }));
      renderStemList();
      const sec = done.ms ? Math.round(done.ms / 1000) : 0;
      const cnt = stemsState.stems.length;
      stSepInfo.textContent = `分轨完成：${cnt} 条轨已就绪（${Math.round(b - a)} 秒${sec ? `，耗时约 ${sec} 秒` : ''}）。先点“试听”挑出你要扒的那条（如吉他/钢琴/人声，AI 不挑乐器），再点“用这条 → 自动扒谱”（会自动切换音频、测速对齐并开始 AI 扒谱）。`;
      msg('分轨完成：挑一条轨→点“用这条 → 自动扒谱”。');
    } catch (err) {
      stSepInfo.textContent = '分轨失败：' + (err && err.message ? err.message : err);
      msg('分轨失败：' + (err && err.message ? err.message : err));
    } finally {
      stemsState.busy = false;
      stSepBtn.disabled = false;
    }
  }
  stSepBtn.addEventListener('click', startSeparate);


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
      stopStemPlay();
      if (stemsState.jobTimer) { clearInterval(stemsState.jobTimer); stemsState.jobTimer = 0; }
      store.stopPractice('studio');
      stopMic();
    },
  };
}

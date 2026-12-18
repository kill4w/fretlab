// 练习台：指板地图 + 调音器 + 节拍器 + 和弦库 + 迷你音色
import {
  SCALES, NOTE_NAMES, TUNINGS, STRING_LABELS, openMidi, midiToName, freqToMidi,
  scalePitchClasses, scaleNoteNames, pcName, CHORDS, CHORD_GROUPS, PROGRESSIONS, getChord,
} from '../theory.js';
import {
  resumeAudio, pluckFret, strumFrets, click, enableMic, isMicOn, readMicFrameDecimated,
  getMicRms, getMicSampleRate, stopMic, stopMonitor, isMonitoring, startMonitor, getMonitorPreset,
  setMonitorVolume, getMonitorVolume, TONE_PRESETS, getMonitorParams, setMonitorParams,
  listInputDevices, setInputDeviceId, getInputDeviceId, startPcmRecording, stopPcmRecording, isPcmRecording,
} from '../audio.js';
import { detectPitch, wavEncode } from '../dsp.js';
import { fretboardSVG, bindFretboardClicks, chordDiagramSVG } from '../fretboard.js';
import * as fileStore from '../fileStore.js';
import * as store from '../store.js';
import { clamp, esc, fmtTimeMs, uid } from '../util.js';

export function mount(root, app) {
  const settings = store.getSettings();
  if (settings.inputDevice) setInputDeviceId(settings.inputDevice);

  root.innerHTML = `
    <div class="view-head">
      <div>
        <p class="eyebrow">PRACTICE DECK</p>
        <h2>练习台</h2>
        <p class="view-sub">指板地图、调音器、节拍器、和弦库、效果器 / 音箱模拟和录音机都在这页，打开就能练。</p>
      </div>
    </div>

    <div class="grid-2">
      <section class="card span-2" id="tool-fretboard">
        <div class="card-head"><h3>指板地图</h3><span class="card-sub">点任意格子听音 · 圆点是当前音阶，橙色是根音</span></div>
        <div class="toolbar">
          <label class="field">音阶
            <select id="fbScale">${SCALES.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
          </label>
          <label class="field">根音
            <select id="fbRoot">${NOTE_NAMES.map((n, i) => `<option value="${i}">${n}</option>`).join('')}</select>
          </label>
          <label class="check"><input type="checkbox" id="fbNames"> 显示音名</label>
          <label class="check"><input type="checkbox" id="fbSolfege"> 显示唱名</label>
          <span class="fb-picked" id="fbPicked"></span>
        </div>
        <p class="hint" id="fbFormula"></p>
        <div class="fb-wrap" id="fbWrap"></div>
      </section>

      <section class="card" id="tool-tuner">
        <div class="card-head"><h3>调音器</h3><span class="card-sub">麦克风听音，偏差控制在 ±5 音分以内</span></div>
        <div class="toolbar">
          <label class="field">定弦
            <select id="tnTuning">${Object.entries(TUNINGS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select>
          </label>
          <button class="btn btn-sm" id="tnMicBtn" type="button">开启麦克风</button>
        </div>
        <div class="tuner-body">
          <div class="tuner-readout">
            <span class="tuner-note" id="tnNote">--</span>
            <span class="tuner-cents" id="tnCents">拨响一根弦</span>
          </div>
          <div class="tuner-gauge">
            <div class="tuner-track"><div class="tuner-center"></div><div class="tuner-needle" id="tnNeedle"></div></div>
            <div class="tuner-scale"><span>偏低 -50</span><span>0</span><span>偏高 +50</span></div>
          </div>
        </div>
        <div class="ref-tones" id="tnRefs"></div>
        <p class="hint" id="tnMsg">调音时只留一根弦响、其余用手护住；手机麦克风靠近琴体（约 20~30cm）。读数做了中位数平滑，稍等半秒更稳；点下面按钮可以听参考音。</p>
      </section>

      <section class="card" id="tool-metronome">
        <div class="card-head"><h3>节拍器</h3><span class="card-sub">稳住比快重要，卡住就把速度降 10</span></div>
        <div class="metro-top">
          <div class="metro-bpm"><span id="mtBpm">92</span><small>BPM</small></div>
          <div class="metro-beats" id="mtBeats"></div>
          <button class="btn btn-accent" id="mtToggle" type="button">开始</button>
        </div>
        <div class="toolbar">
          <label class="field grow">速度
            <input type="range" id="mtRange" min="40" max="200" step="1" value="92">
          </label>
          <label class="field">拍号
            <select id="mtSig"><option value="4">4/4</option><option value="3">3/4</option><option value="2">2/4</option><option value="6">6 拍</option></select>
          </label>
          <label class="field">细分
            <select id="mtSub"><option value="1">四分音符</option><option value="2">八分音符</option><option value="4">十六分音符</option><option value="3">三连音</option></select>
          </label>
          <button class="btn btn-sm" id="mtTap" type="button">Tap 测速</button>
        </div>
        <div class="toolbar toolbar--tight">
          <label class="check"><input type="checkbox" id="mtAccent"> 重音第一拍</label>
          <label class="check"><input type="checkbox" id="mtRamp"> 渐进提速（每 4 小节 +2 BPM）</label>
        </div>
      </section>

      <section class="card span-2" id="tool-chords">
        <div class="card-head"><h3>和弦库</h3><span class="card-sub">点和弦看指法、听声音；下面还能跟着和弦进行循环弹</span></div>
        <div class="chord-layout">
          <div class="chord-groups" id="chGroups"></div>
          <div class="chord-detail">
            <div class="chord-diagram" id="chDiagram"></div>
            <div class="chord-meta">
              <strong id="chName">C</strong>
              <span class="chord-frets" id="chFrets">x32010</span>
            </div>
            <button class="btn btn-sm" id="chStrum" type="button">扫一下</button>
          </div>
        </div>
        <div class="prog-list" id="chProgs"></div>
      </section>

      <section class="card span-2" id="tool-tone">
        <div class="card-head"><h3>效果器 / 音箱模拟</h3><span class="card-sub">对着麦克风弹（或用 USB 吉他声卡输入），实时过：增益失真 → 三段均衡 → 箱体模拟 → 延迟；开监听时录音机录到的就是加有效果的声音</span></div>
        <div class="tone-row">
          <div class="preset-chips" id="tonePresets"></div>
          <button class="btn btn-accent" id="toneToggle" type="button">开启监听</button>
          <label class="field">输入设备
            <select id="inDevice"><option value="">默认输入</option></select>
          </label>
          <label class="field grow">音量
            <input type="range" id="toneVol" min="0" max="100" step="1">
          </label>
          <div class="vumeter" title="麦克风输入电平"><i id="toneMeter"></i></div>
        </div>
        <div class="toolbar tone-params">
          <label class="field">增益 <input type="range" id="fxDrive" min="0" max="100" step="1"><b id="fxDriveVal">–</b></label>
          <label class="field">低音 <input type="range" id="fxBass" min="-9" max="9" step="1"><b id="fxBassVal">–</b></label>
          <label class="field">中音 <input type="range" id="fxMid" min="-9" max="9" step="1"><b id="fxMidVal">–</b></label>
          <label class="field">高音 <input type="range" id="fxTreble" min="-9" max="9" step="1"><b id="fxTrebleVal">–</b></label>
          <label class="field">延迟 <input type="range" id="fxDelay" min="0" max="60" step="1"><b id="fxDelayVal">–</b></label>
        </div>
        <p class="hint warn" id="toneMsg">请戴耳机再开启监听，外放会啸叫。浏览器实时处理有几十毫秒延迟，练习够用，不适合专业录音。想接吉他当效果器：用 USB 声卡 / 吉他音频接口（Type-C）连手机，然后在“输入设备”里选它——蓝牙耳麦/音箱不适合当实时输入（延迟高，且手机收不到吉他的蓝牙音频）。选好预设后可以再拧增益 / 均衡 / 延迟，调成自己的音色；开着监听去“录音机”录音，录到的就是加有效果的湿声。</p>
      </section>

      <section class="card span-2" id="tool-recorder">
        <div class="card-head"><h3>录音机</h3><span class="card-sub">录下你弹的：开着监听就录效果后的声音，没开就录麦克风原声；录音存在本机</span></div>
        <div class="toolbar">
          <button class="btn btn-accent btn-sm" id="recStart" type="button">开始录音</button>
          <span class="rec-status" id="recStatus">还没开始。点“开始录音”会自动请求麦克风权限。</span>
        </div>
        <div class="rec-list" id="recList"><p class="hint">还没有录音。</p></div>
        <p class="hint">录音录的是手机的“音频输入”：用自带麦克风录到的是外放的声音；把效果器 / 声卡的音频输出接到手机（USB 数据口，或走 3.5mm 输入），再到上面「输入设备」里选中它，就能把效果器调好的音色直接录下来（开监听时录的是加过 App 音色的“湿声”，关监听录的是输入原声）。录音是 WAV，存在本机，上限 10 分钟。</p>
      </section>
    </div>
  `;

  const cleanups = [];
  const on = (el, ev, fn) => { if (el) { el.addEventListener(ev, fn); cleanups.push(() => el.removeEventListener(ev, fn)); } };
  const $ = (sel) => root.querySelector(sel);

  /* ============================================================
     指板地图
     ============================================================ */
  const fbWrap = $('#fbWrap');
  const fbScale = $('#fbScale');
  const fbRoot = $('#fbRoot');
  const fbNames = $('#fbNames');
  const fbSolfege = $('#fbSolfege');
  const fbFormula = $('#fbFormula');
  const fbPicked = $('#fbPicked');
  fbScale.value = settings.scale;
  fbRoot.value = String(settings.root);
  fbNames.checked = !!settings.showNames;
  fbSolfege.checked = false;

  function renderFretboard() {
    const scaleId = fbScale.value;
    const rootPc = Number(fbRoot.value);
    const scaleSet = scalePitchClasses(rootPc, scaleId);
    fbWrap.innerHTML = fretboardSVG({
      frets: 15,
      tuning: settings.tuning,
      scaleSet,
      rootPc,
      showNames: fbNames.checked,
      useSolfege: fbSolfege.checked,
    });
    const sc = SCALES.find((s) => s.id === scaleId);
    const names = scaleNoteNames(rootPc, scaleId, fbSolfege.checked);
    fbFormula.innerHTML = `<strong>${esc(pcName(rootPc, fbSolfege.checked))} ${esc(sc.name)}</strong>：${names.map(esc).join(' · ')}　<span class="muted">${esc(sc.hint)}</span>`;
    store.setSettings({ scale: scaleId, root: rootPc, showNames: fbNames.checked });
  }

  function bindFb() {
    bindFretboardClicks(fbWrap.querySelector('svg'), (s, f) => {
      resumeAudio();
      pluckFret(s, f, { tuning: settings.tuning, gain: 0.9 });
      const name = midiToName(openMidi(settings.tuning, s) + f);
      fbPicked.textContent = `${STRING_LABELS[s]} · ${f} 品 → ${name}`;
    });
  }
  renderFretboard();
  bindFb();
  // 重新渲染后需要重新绑定点击（绑在 svg 上，每次渲染替换了 svg）
  const origRender = renderFretboard;
  const rerender = () => { origRender(); bindFb(); };
  fbScale.onchange = rerender;
  fbRoot.onchange = rerender;
  fbNames.onchange = rerender;
  fbSolfege.onchange = rerender;

  /* ============================================================
     调音器
     ============================================================ */
  const tnTuning = $('#tnTuning');
  const tnMicBtn = $('#tnMicBtn');
  const tnNote = $('#tnNote');
  const tnCents = $('#tnCents');
  const tnNeedle = $('#tnNeedle');
  const tnRefs = $('#tnRefs');
  const tnMsg = $('#tnMsg');
  tnTuning.value = settings.tuning;
  let tnRaf = 0;

  function renderRefTones() {
    const tuning = tnTuning.value;
    tnRefs.innerHTML = '';
    for (let s = 0; s < 6; s++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ref-btn';
      b.dataset.string = String(s);
      b.textContent = `${STRING_LABELS[s]} · ${midiToName(openMidi(tuning, s))}`;
      b.addEventListener('click', () => { resumeAudio(); pluckFret(s, 0, { tuning, gain: 0.95 }); });
      tnRefs.appendChild(b);
    }
  }
  renderRefTones();
  on(tnTuning, 'change', () => {
    settings.tuning = tnTuning.value;
    store.setSettings({ tuning: tnTuning.value });
    renderRefTones();
    rerender();
  });

  let tnFrame = 0;
  let tnHistory = []; // 最近几次有效读数（音高的 MIDI 值），取中位数抗抖
  let tnTargetMidi = null;

  function tnSetIdle() {
    if (tnNote.textContent !== '--' && tnFrame % 20 === 0) {
      // 保持上一次大字短暂停留，避免闪烁
    }
    tnCents.textContent = '拨响一根弦…';
  }

  function tunerTick() {
    if (!isMicOn()) return;
    tnFrame++;
    if (tnFrame % 2 !== 0) {
      tnRaf = requestAnimationFrame(tunerTick);
      return;
    }
    const frame = readMicFrameDecimated(); // 4096 点 @ 24kHz（约 170ms 窗口）
    if (frame) {
      const sr = getMicSampleRate() / 2;
      const res = detectPitch(frame, sr, { minFreq: 70, maxFreq: 1000, threshold: 0.12, silenceRms: 0.005 });
      if (res.freq > 0 && res.clarity > 0.6) {
        const m = freqToMidi(res.freq);
        tnHistory.push(m);
        if (tnHistory.length > 7) tnHistory.shift();
        const sorted = [...tnHistory].sort((a, b) => a - b);
        const med = sorted[Math.floor(sorted.length / 2)];
        const nearest = Math.round(med);
        const cents = Math.round((med - nearest) * 100);
        const clamped = clamp(cents, -50, 50);
        const acc = Math.abs(cents);
        if (tnTargetMidi !== nearest || acc <= 3 || tnFrame % 4 === 0) {
          tnNote.textContent = midiToName(nearest);
          tnNote.className = 'tuner-note ' + (acc <= 3 ? 'is-good' : acc <= 10 ? 'is-near' : 'is-off');
          tnCents.textContent = acc <= 3
            ? `很准！偏差 ${cents > 0 ? '+' : ''}${cents} 音分`
            : `${cents > 0 ? '偏高' : '偏低'} ${acc} 音分（${cents > 0 ? '往松拧一点' : '往紧拧一点'}）`;
          tnNeedle.style.transform = `rotate(${(clamped / 50) * 46}deg)`;
          tnTargetMidi = nearest;
          const tuning = tnTuning.value;
          tnRefs.querySelectorAll('.ref-btn').forEach((b) => {
            const os = Number(b.dataset.string);
            b.classList.toggle('is-target', openMidi(tuning, os) === nearest);
          });
        }
      } else {
        tnHistory.length = 0;
        if (tnTargetMidi !== null) {
          tnTargetMidi = null;
          tnNote.textContent = '--';
          tnNote.className = 'tuner-note';
          tnNeedle.style.transform = 'rotate(0deg)';
        }
        tnSetIdle();
      }
    }
    tnRaf = requestAnimationFrame(tunerTick);
  }

  on(tnMicBtn, 'click', async () => {
    if (isMicOn()) {
      cancelAnimationFrame(tnRaf);
      stopMic();
      tnHistory = [];
      tnTargetMidi = null;
      tnMicBtn.textContent = '开启麦克风';
      tnNote.textContent = '--';
      tnNote.className = 'tuner-note';
      tnCents.textContent = '拨响一根弦';
      tnNeedle.style.transform = 'rotate(0deg)';
      tnMsg.textContent = '麦克风已关闭。';
      return;
    }
    try {
      tnMicBtn.disabled = true;
      await enableMic();
      tnMicBtn.textContent = '关闭麦克风';
      tnMsg.textContent = '麦克风已开启：手机麦克风靠近琴体，一次只拨响一根弦，看指针往哪边偏。';
      tnMicBtn.disabled = false;
      cancelAnimationFrame(tnRaf);
      tnHistory = [];
      tnTargetMidi = null;
      tnFrame = 0;
      tunerTick();
    } catch (err) {
      tnMicBtn.disabled = false;
      tnMsg.textContent = '无法使用麦克风：' + (err && err.message ? err.message : '请在浏览器里允许麦克风权限') + '（本地预览/无麦克风环境也会这样）';
    }
  });
  cleanups.push(() => { cancelAnimationFrame(tnRaf); });

  /* ============================================================
     节拍器
     ============================================================ */
  const mtBpm = $('#mtBpm');
  const mtBeats = $('#mtBeats');
  const mtToggle = $('#mtToggle');
  const mtRange = $('#mtRange');
  const mtSig = $('#mtSig');
  const mtSub = $('#mtSub');
  const mtAccent = $('#mtAccent');
  const mtRamp = $('#mtRamp');
  const mtTap = $('#mtTap');

  const metro = {
    on: false,
    bpm: clamp(Number(settings.metroBpm) || 92, 40, 200),
    sig: Number(settings.metroSig) || 4,
    sub: Number(settings.metroSub) || 2,
    accent: settings.metroAccent !== false,
    ramp: !!settings.metroRamp,
    beat: 0,
    subIdx: 0,
    nextTime: 0,
    bars: 0,
    timer: 0,
    raf: 0,
    queue: [],
    tapTimes: [],
  };
  mtSig.value = String(metro.sig);
  mtSub.value = String(metro.sub);
  mtAccent.checked = metro.accent;
  mtRamp.checked = metro.ramp;
  mtRange.value = String(metro.bpm);

  function renderBeats() {
    mtBeats.innerHTML = '';
    for (let i = 0; i < metro.sig; i++) {
      const d = document.createElement('span');
      d.className = 'beat-dot' + (i === 0 ? ' beat-dot--first' : '');
      mtBeats.appendChild(d);
    }
  }
  function setMetroBpm(v) {
    metro.bpm = clamp(Math.round(v), 40, 200);
    mtBpm.textContent = String(metro.bpm);
    mtRange.value = String(metro.bpm);
    store.setSettings({ metroBpm: metro.bpm });
  }
  renderBeats();
  setMetroBpm(metro.bpm);

  function metroSchedule() {
    if (!metro.on) return;
    const c = resumeAudio();
    if (metro.nextTime < c.currentTime - 0.2) metro.nextTime = c.currentTime + 0.05;
    while (metro.nextTime < c.currentTime + 0.12) {
      const isBeat = metro.subIdx === 0;
      if (isBeat) metro.queue.push({ beat: metro.beat, time: metro.nextTime });
      click(metro.nextTime - c.currentTime, {
        accent: isBeat && metro.beat === 0 && metro.accent,
        sub: !isBeat,
      });
      metro.nextTime += 60 / metro.bpm / metro.sub;
      metro.subIdx = (metro.subIdx + 1) % metro.sub;
      if (isBeat) {
        metro.beat = (metro.beat + 1) % metro.sig;
        if (metro.beat === 0) {
          metro.bars++;
          if (metro.ramp && metro.bars % 4 === 0 && metro.bpm < 180) setMetroBpm(metro.bpm + 2);
        }
      }
      if (metro.queue.length > 64) metro.queue.splice(0, metro.queue.length - 32);
    }
  }

  function metroFrame() {
    if (!metro.on) return;
    const c = resumeAudio();
    let current = -1;
    while (metro.queue.length && metro.queue[0].time <= c.currentTime) current = metro.queue.shift().beat;
    if (current >= 0 && mtBeats.children.length === metro.sig) {
      for (let i = 0; i < metro.sig; i++) {
        const d = mtBeats.children[i];
        const active = i === current;
        if (active !== d.classList.contains('is-on')) d.classList.toggle('is-on', active);
      }
    }
    metro.raf = requestAnimationFrame(metroFrame);
  }

  function metroStop() {
    metro.on = false;
    clearInterval(metro.timer);
    cancelAnimationFrame(metro.raf);
    metro.queue.length = 0;
    mtToggle.textContent = '开始';
    mtToggle.classList.remove('is-on');
    store.stopPractice('metronome');
    Array.from(mtBeats.children).forEach((d) => d.classList.remove('is-on'));
  }

  function metroStart() {
    resumeAudio();
    metro.on = true;
    metro.beat = 0;
    metro.subIdx = 0;
    metro.bars = 0;
    metro.queue.length = 0;
    metro.nextTime = getCtxNow() + 0.08;
    clearInterval(metro.timer);
    metro.timer = setInterval(metroSchedule, 25);
    metroSchedule();
    cancelAnimationFrame(metro.raf);
    metro.raf = requestAnimationFrame(metroFrame);
    mtToggle.textContent = '停止';
    mtToggle.classList.add('is-on');
    store.startPractice('metronome');
  }
  function getCtxNow() { return resumeAudio().currentTime; }

  on(mtToggle, 'click', () => { if (metro.on) metroStop(); else metroStart(); });
  on(mtRange, 'input', () => setMetroBpm(Number(mtRange.value)));
  on(mtSig, 'change', () => { metro.sig = Number(mtSig.value); renderBeats(); store.setSettings({ metroSig: metro.sig }); });
  on(mtSub, 'change', () => { metro.sub = Number(mtSub.value); store.setSettings({ metroSub: metro.sub }); });
  on(mtAccent, 'change', () => { metro.accent = mtAccent.checked; store.setSettings({ metroAccent: metro.accent }); });
  on(mtRamp, 'change', () => { metro.ramp = mtRamp.checked; metro.bars = 0; store.setSettings({ metroRamp: metro.ramp }); });
  on(mtTap, 'click', () => {
    const nowMs = performance.now();
    if (metro.tapTimes.length && nowMs - metro.tapTimes[metro.tapTimes.length - 1] > 1500) metro.tapTimes = [];
    metro.tapTimes.push(nowMs);
    if (metro.tapTimes.length > 5) metro.tapTimes.shift();
    if (metro.tapTimes.length >= 2) {
      const gaps = [];
      for (let i = 1; i < metro.tapTimes.length; i++) gaps.push(metro.tapTimes[i] - metro.tapTimes[i - 1]);
      const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      setMetroBpm(60000 / avg);
    }
  });
  cleanups.push(() => { clearInterval(metro.timer); cancelAnimationFrame(metro.raf); store.stopPractice('metronome'); });

  /* ============================================================
     和弦库 & 和弦进行
     ============================================================ */
  const chGroups = $('#chGroups');
  const chDiagram = $('#chDiagram');
  const chName = $('#chName');
  const chFrets = $('#chFrets');
  const chStrum = $('#chStrum');
  const chProgs = $('#chProgs');
  let activeChordId = 'C';
  let activeProgId = null;
  let progTimer = 0;

  function fretLabel(frets) {
    return frets.map((f) => (f === -1 ? 'x' : f === 0 ? '0' : String(f))).join('');
  }

  chGroups.innerHTML = CHORD_GROUPS.map((g) => `
    <div class="chord-group">
      <span class="chord-group-label">${esc(g.label)}</span>
      <div class="chord-chips">
        ${CHORDS.filter((c) => c.group === g.id).map((c) => `<button type="button" class="chord-chip" data-chord="${c.id}">${c.name}</button>`).join('')}
      </div>
    </div>
  `).join('');

  chProgs.innerHTML = PROGRESSIONS.map((p) => `
    <div class="prog-item" data-prog="${p.id}">
      <div class="prog-info">
        <strong>${esc(p.name)}</strong>
        <span class="prog-chords">${p.chords.map((c) => `<span class="prog-chord" data-c="${c}">${c}</span>`).join('<i>→</i>')}</span>
        <span class="hint">${esc(p.desc)} · ${p.bpm} BPM</span>
      </div>
      <button type="button" class="btn btn-sm prog-btn" data-prog-btn="${p.id}">跟弹</button>
    </div>
  `).join('');

  function selectChord(id, silent) {
    const chord = getChord(id);
    if (!chord) return;
    activeChordId = id;
    chDiagram.innerHTML = chordDiagramSVG(chord);
    chName.textContent = chord.name;
    chFrets.textContent = fretLabel(chord.frets);
    chGroups.querySelectorAll('.chord-chip').forEach((b) => b.classList.toggle('is-active', b.dataset.chord === id));
    if (!silent) {
      resumeAudio();
      strumFrets(chord.frets, { gain: 0.75 });
    }
  }

  on(chGroups, 'click', (e) => {
    const b = e.target.closest('.chord-chip');
    if (b) selectChord(b.dataset.chord, false);
  });
  on(chStrum, 'click', () => {
    const chord = getChord(activeChordId);
    if (chord) { resumeAudio(); strumFrets(chord.frets, { gain: 0.78 }); }
  });

  function stopProgression() {
    clearTimeout(progTimer);
    progTimer = 0;
    activeProgId = null;
    store.stopPractice('progression');
    chProgs.querySelectorAll('.prog-item').forEach((el) => {
      el.classList.remove('is-playing');
      el.querySelectorAll('.prog-chord').forEach((c) => c.classList.remove('is-on'));
      const btn = el.querySelector('.prog-btn');
      if (btn) btn.textContent = '跟弹';
    });
  }

  function playProgression(id) {
    const prog = PROGRESSIONS.find((p) => p.id === id);
    if (!prog) return;
    stopProgression();
    resumeAudio();
    activeProgId = id;
    store.startPractice('progression');
    const item = chProgs.querySelector(`.prog-item[data-prog="${id}"]`);
    const btn = item.querySelector('.prog-btn');
    btn.textContent = '停止';
    item.classList.add('is-playing');
    const chordMs = (60 / prog.bpm) * 4 * 1000;
    let idx = 0;
    const step = () => {
      if (activeProgId !== id) return;
      const name = prog.chords[idx % prog.chords.length];
      const chord = getChord(name);
      // 高亮当前和弦
      item.querySelectorAll('.prog-chord').forEach((c, i) => c.classList.toggle('is-on', i === idx % prog.chords.length));
      if (chord) {
        selectChord(name, true);
        strumFrets(chord.frets, { gain: 0.72 });
      }
      idx++;
      progTimer = setTimeout(step, chordMs);
    };
    step();
  }

  on(chProgs, 'click', (e) => {
    const btn = e.target.closest('.prog-btn');
    if (!btn) return;
    const id = btn.dataset.progBtn;
    if (activeProgId === id) stopProgression();
    else playProgression(id);
  });
  cleanups.push(() => stopProgression());

  /* ============================================================
     迷你音色
     ============================================================ */
  const tonePresets = $('#tonePresets');
  const toneToggle = $('#toneToggle');
  const toneVol = $('#toneVol');
  const toneMeter = $('#toneMeter');
  const toneMsg = $('#toneMsg');
  let tonePreset = 'clean';
  let meterRaf = 0;

  tonePresets.innerHTML = TONE_PRESETS.map((p) => `<button type="button" class="preset-chip${p.id === tonePreset ? ' is-active' : ''}" data-tone="${p.id}" title="${esc(p.hint)}">${esc(p.name)}</button>`).join('');
  toneVol.value = String(Math.round(getMonitorVolume() * 100));

  // 效果器参数滑杆（与 audio.js 里的 fxParams 同步）
  const fxDrive = $('#fxDrive');
  const fxBass = $('#fxBass');
  const fxMid = $('#fxMid');
  const fxTreble = $('#fxTreble');
  const fxDelay = $('#fxDelay');
  const fxDriveVal = $('#fxDriveVal');
  const fxBassVal = $('#fxBassVal');
  const fxMidVal = $('#fxMidVal');
  const fxTrebleVal = $('#fxTrebleVal');
  const fxDelayVal = $('#fxDelayVal');
  const fmtDb = (v) => (v > 0 ? '+' : '') + v + 'dB';
  function syncFxUi() {
    const p = getMonitorParams();
    fxDrive.value = String(Math.round(p.drive * 100));
    fxDriveVal.textContent = String(Math.round(p.drive * 100));
    fxBass.value = String(p.bass);
    fxBassVal.textContent = fmtDb(p.bass);
    fxMid.value = String(p.mid);
    fxMidVal.textContent = fmtDb(p.mid);
    fxTreble.value = String(p.treble);
    fxTrebleVal.textContent = fmtDb(p.treble);
    fxDelay.value = String(p.delay);
    fxDelayVal.textContent = String(p.delay);
  }
  syncFxUi();
  on(fxDrive, 'input', () => { setMonitorParams({ drive: Number(fxDrive.value) / 100 }); fxDriveVal.textContent = fxDrive.value; });
  on(fxBass, 'input', () => { setMonitorParams({ bass: Number(fxBass.value) }); fxBassVal.textContent = fmtDb(Number(fxBass.value)); });
  on(fxMid, 'input', () => { setMonitorParams({ mid: Number(fxMid.value) }); fxMidVal.textContent = fmtDb(Number(fxMid.value)); });
  on(fxTreble, 'input', () => { setMonitorParams({ treble: Number(fxTreble.value) }); fxTrebleVal.textContent = fmtDb(Number(fxTreble.value)); });
  on(fxDelay, 'input', () => { setMonitorParams({ delay: Number(fxDelay.value) }); fxDelayVal.textContent = fxDelay.value; });

  async function toggleMonitor(forceOn) {
    try {
      if (isMonitoring() && forceOn !== true) {
        stopMonitor();
        toneToggle.textContent = '开启监听';
        toneToggle.classList.remove('is-on');
        toneMsg.textContent = '监听已关闭。';
        return;
      }
      toneToggle.disabled = true;
      await startMonitor(tonePreset);
      toneToggle.disabled = false;
      toneToggle.textContent = '关闭监听';
      toneToggle.classList.add('is-on');
      const p = TONE_PRESETS.find((x) => x.id === tonePreset);
      toneMsg.textContent = `正在监听：${p.name}（${p.hint}）。戴耳机练，别外放；下面的增益 / 均衡 / 延迟可以继续拧。`;
      syncFxUi();
      if (!meterRaf) meterTick();
    } catch (err) {
      toneToggle.disabled = false;
      toneMsg.textContent = '无法开启监听：' + (err && err.message ? err.message : '麦克风不可用或没有权限');
    }
  }

  function meterTick() {
    const rms = getMicRms();
    const pct = clamp(Math.round(rms * 420), 0, 100);
    toneMeter.style.width = pct + '%';
    meterRaf = requestAnimationFrame(meterTick);
  }

  on(tonePresets, 'click', (e) => {
    const b = e.target.closest('.preset-chip');
    if (!b) return;
    tonePreset = b.dataset.tone;
    tonePresets.querySelectorAll('.preset-chip').forEach((x) => x.classList.toggle('is-active', x.dataset.tone === tonePreset));
    const p = TONE_PRESETS.find((x) => x.id === tonePreset);
    if (isMonitoring()) {
      if (!meterRaf) meterTick();
      toggleMonitor(true).then(() => {
        toneMsg.textContent = `正在监听：${p.name}（${p.hint}）。戴耳机练，别外放。`;
      });
    } else {
      setMonitorParams({ drive: p.drive, bass: p.bass, mid: p.mid, treble: p.treble, delay: p.delay });
      syncFxUi();
      toneMsg.textContent = `${p.name}：${p.hint}。点“开启监听”后戴耳机听，下面的增益 / 均衡 / 延迟可再调。`;
    }
  });
  on(toneToggle, 'click', () => toggleMonitor(false));
  on(toneVol, 'input', () => setMonitorVolume(Number(toneVol.value) / 100));
  cleanups.push(() => {
    cancelAnimationFrame(meterRaf);
    stopMonitor();
  });

  /* ============================================================
     输入设备选择（USB 声卡 / 吉他音频接口） + 录音机
     ============================================================ */
  const inDevice = $('#inDevice');
  async function refreshInputDevices() {
    const devs = await listInputDevices();
    if (!devs.length) return;
    const cur = getInputDeviceId();
    inDevice.innerHTML = '<option value="">默认输入</option>' + devs.map((d) => `<option value="${esc(d.id)}">${esc(d.label)}</option>`).join('');
    inDevice.value = devs.some((d) => d.id === cur) ? cur : '';
  }
  on(inDevice, 'focus', () => { refreshInputDevices(); });
  on(inDevice, 'change', async () => {
    const id = inDevice.value;
    setInputDeviceId(id);
    store.setSettings({ inputDevice: id });
    const wasMonitoring = isMonitoring();
    const wasMic = isMicOn();
    if (!wasMic && !wasMonitoring) return;
    stopMonitor();
    stopMic();
    try {
      await enableMic();
      if (wasMonitoring) {
        await startMonitor(tonePreset);
        toneToggle.textContent = '关闭监听';
        toneToggle.classList.add('is-on');
        toneMsg.textContent = '已切换输入设备，监听继续（戴耳机）。';
      }
    } catch (err) {
      toneMsg.textContent = '切换输入设备失败：' + (err && err.message ? err.message : err);
    }
  });

  const recStart = $('#recStart');
  const recStatus = $('#recStatus');
  const recList = $('#recList');
  let recTimer = 0;
  let recStartAt = 0;
  let recAudio = null;
  let recAudioUrl = '';
  let recPlayingId = null;

  function fmtRecName() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `录音 ${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  async function refreshRecs() {
    try {
      const list = await fileStore.listRecordings();
      if (!list.length) { recList.innerHTML = '<p class="hint">还没有录音。</p>'; return; }
      recList.innerHTML = list.map((r) => `
        <div class="rec-item" data-rec="${esc(r.id)}">
          <span class="rec-name">${esc(r.name)}</span>
          <span class="rec-meta">${fmtTimeMs(r.duration || 0)}${r.wet ? ' · 效果后' : ' · 原声'}</span>
          <button class="btn btn-sm" type="button" data-rec-play="${esc(r.id)}">播放</button>
          <button class="btn btn-sm btn-danger" type="button" data-rec-del="${esc(r.id)}">删除</button>
        </div>`).join('');
    } catch (err) {
      recList.innerHTML = `<p class="hint">读不到录音列表：${esc(err && err.message ? err.message : 'IndexedDB 不可用')}</p>`;
    }
  }

  function stopRecPlayback() {
    if (recAudio) { try { recAudio.pause(); } catch (err) { /* ignore */ } recAudio = null; }
    if (recAudioUrl) { try { URL.revokeObjectURL(recAudioUrl); } catch (err) { /* ignore */ } recAudioUrl = ''; }
    recPlayingId = null;
    recList.querySelectorAll('[data-rec-play]').forEach((b) => { b.textContent = '播放'; });
  }

  on(recList, 'click', async (e) => {
    const playBtn = e.target.closest('[data-rec-play]');
    if (playBtn) {
      const id = playBtn.dataset.recPlay;
      if (recPlayingId === id) { stopRecPlayback(); return; }
      stopRecPlayback();
      try {
        const rec = await fileStore.getRecording(id);
        if (!rec || !rec.blob) return;
        recAudioUrl = URL.createObjectURL(rec.blob);
        recAudio = new Audio(recAudioUrl);
        recAudio.onended = () => { stopRecPlayback(); };
        recPlayingId = id;
        playBtn.textContent = '停止';
        resumeAudio();
        await recAudio.play();
      } catch (err) {
        recStatus.textContent = '播放失败：' + (err && err.message ? err.message : err);
      }
      return;
    }
    const delBtn = e.target.closest('[data-rec-del]');
    if (delBtn) {
      const id = delBtn.dataset.recDel;
      if (recPlayingId === id) stopRecPlayback();
      await fileStore.deleteRecording(id);
      refreshRecs();
    }
  });

  on(recStart, 'click', async () => {
    if (isPcmRecording()) {
      const res = stopPcmRecording();
      clearInterval(recTimer);
      recStart.textContent = '开始录音';
      recStart.classList.remove('is-on');
      if (!res || !(res.duration > 0.15)) {
        recStatus.textContent = '录音太短，已丢弃。';
        return;
      }
      if (res.tooLong) {
        recStatus.textContent = '超过 10 分钟上限，已丢弃。';
        return;
      }
      try {
        const wav = wavEncode(res.samples, res.sampleRate);
        const blob = new Blob([wav], { type: 'audio/wav' });
        await fileStore.putRecording({
          id: uid(), name: fmtRecName(), mime: 'audio/wav', blob,
          duration: res.duration, wet: !!res.wet, createdAt: Date.now(),
        });
        recStatus.textContent = `录好了：${fmtTimeMs(res.duration)}（${res.wet ? '效果后' : '原声'}），已存入本机录音列表。`;
        refreshRecs();
      } catch (err) {
        recStatus.textContent = '保存录音失败：' + (err && err.message ? err.message : err);
      }
      return;
    }
    try {
      await enableMic();
      refreshInputDevices();
      const info = startPcmRecording();
      recStartAt = Date.now();
      recStart.textContent = '停止录音';
      recStart.classList.add('is-on');
      recStatus.textContent = `正在录音（${info.wet ? '效果后的声音' : '麦克风原声'}）… 0 秒`;
      clearInterval(recTimer);
      recTimer = setInterval(() => {
        const sec = Math.floor((Date.now() - recStartAt) / 1000);
        recStatus.textContent = `正在录音（${info.wet ? '效果后的声音' : '麦克风原声'}）… ${sec} 秒`;
      }, 250);
    } catch (err) {
      recStatus.textContent = '无法开始录音：' + (err && err.message ? err.message : '麦克风不可用或没有权限');
    }
  });

  refreshRecs();
  cleanups.push(() => {
    clearInterval(recTimer);
    stopRecPlayback();
    if (isPcmRecording()) stopPcmRecording();
  });

  /* 从课程跳转过来时定位到工具 */
  if (app.focus && app.focus.tool) {
    const el = root.querySelector('#tool-' + app.focus.tool);
    if (el) {
      setTimeout(() => {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.classList.add('is-focus');
        setTimeout(() => el.classList.remove('is-focus'), 1400);
      }, 60);
    }
  }

  return {
    dispose() {
      for (const fn of cleanups) { try { fn(); } catch (err) { /* ignore */ } }
      stopMonitor();
      stopMic();
    },
  };
}

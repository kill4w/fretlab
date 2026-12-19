// 曲库：内置公版/原创谱（alphaTab 渲染 + 播放）、导入本地谱文件（GP/MusicXML/alphaTex/PDF）
import { SCORES, getScore } from '../scores.js';
import * as store from '../store.js';
import * as fileStore from '../fileStore.js';
import { buildMultiPagePdf } from '../sheet.js';
import { exportScoreToJpegPages } from '../scoreExport.js';
import { esc, uid, clamp } from '../util.js';

let alphaTabPromise = null;
function loadAlphaTab() {
  if (!alphaTabPromise) alphaTabPromise = import('../../vendor/alphatab/alphaTab.min.mjs');
  return alphaTabPromise;
}

let pdfLibPromise = null;
function loadPdfLib() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfLibPromise) {
    pdfLibPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/pdfjs/pdf.min.js';
      s.onload = () => {
        try {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
          resolve(window.pdfjsLib);
        } catch (err) {
          reject(err);
        }
      };
      s.onerror = () => reject(new Error('PDF 引擎加载失败'));
      document.head.appendChild(s);
    });
  }
  return pdfLibPromise;
}

const STAVE_MAP = { tab: 'tab', scoretab: 'scoretab', score: 'score' };
const LEVELS = ['初级', '中级', '进阶'];

export function mount(root, app) {
  root.innerHTML = `
    <div class="view-head">
      <div>
        <p class="eyebrow">SCORE LIBRARY</p>
        <h2>曲库</h2>
        <p class="view-sub">内置公版旋律和原创练习曲，像 Guitar Pro 一样看谱：光标跟随、点音符发声、变速循环；也可以导入本地 .gp5/.gpx/MusicXML/PDF 来看。</p>
      </div>
    </div>

    <div class="scores-layout">
      <aside class="card score-list" id="scList" aria-label="曲目列表"></aside>
      <section class="card score-main" id="scMain">
        <div class="score-top">
          <div class="score-top-text">
            <span class="badge" id="scLevel">曲库</span>
            <h3 id="scTitle">从左边选一首曲子</h3>
            <p class="score-desc" id="scDesc"></p>
          </div>
          <label class="btn btn-sm file-btn">导入谱文件（GP / MusicXML / PDF / 图片 / alphaTex）
            <input type="file" id="scImport" accept=".gp,.gp3,.gp4,.gp5,.gpx,.gp7,.xml,.musicxml,.mxl,.pdf,.png,.jpg,.jpeg,.webp,.atex,.tex" hidden>
          </label>
        </div>

        <div class="score-controls" id="scControls">
          <button class="btn btn-accent btn-sm" id="scPlay" type="button" disabled>播放</button>
          <button class="btn btn-sm" id="scStop" type="button" disabled>停止</button>
          <button class="btn btn-sm" id="scSaveTex" type="button" hidden>保存此谱到谱库</button>
          <button class="btn btn-sm" id="scExportPdf" type="button" hidden>导出 PDF</button>
          <label class="field">速度 <input type="range" id="scSpeed" min="50" max="110" step="5" value="100"><b id="scSpeedVal">1.00x</b></label>
          <label class="check"><input type="checkbox" id="scLoop"> 循环</label>
          <label class="field" id="scStaveField">谱式
            <select id="scStave">
              <option value="tab">六线谱</option>
              <option value="scoretab">五线谱 + 六线谱</option>
              <option value="score">仅五线谱</option>
            </select>
          </label>
          <span class="zoom-group">
            <button class="btn btn-sm" id="scZoomOut" type="button" aria-label="缩小">−</button>
            <button class="btn btn-sm" id="scZoomIn" type="button" aria-label="放大">＋</button>
          </span>
          <span class="score-status" id="scStatus" role="status"></span>
        </div>

        <div class="score-scroll" id="scScroll">
          <div class="at-wrap" id="scAt"></div>
          <div class="pdf-wrap" id="scPdf" hidden></div>
        </div>
        <p class="hint">谱面由开源引擎 alphaTab 渲染并播放（需保留其署名），音色来自内置 SoundFont，全部离线可用。导入的 .gp3/.gp4/.gp5/.gpx/.gp7、MusicXML、PDF 只存在本机。若系统文件选择器打开是空的：点左上角菜单/三条线切到“内部存储 → Download”再选文件。</p>
      </section>
    </div>
  `;

  const $ = (s) => root.querySelector(s);
  const scList = $('#scList');
  const scTitle = $('#scTitle');
  const scDesc = $('#scDesc');
  const scLevel = $('#scLevel');
  const scStatus = $('#scStatus');
  const scScroll = $('#scScroll');
  const scAt = $('#scAt');
  const scPdf = $('#scPdf');
  const scPlay = $('#scPlay');
  const scStop = $('#scStop');
  const scSaveTex = $('#scSaveTex');
  const scExportPdf = $('#scExportPdf');
  const scSpeed = $('#scSpeed');
  const scSpeedVal = $('#scSpeedVal');
  const scLoop = $('#scLoop');
  const scStave = $('#scStave');
  const scStaveField = $('#scStaveField');
  const scImport = $('#scImport');

  const state = {
    mode: 'none', // 'at' | 'pdf' | 'img'
    alphaTab: null,
    api: null,
    currentScoreId: null,
    pdfDoc: null,
    pdfScale: 1.2,
    imgScale: 1,
    imgUrl: '',
    pdfTitle: '',
    pdfBusy: false,
    atScale: 1.0,
    currentTex: '',
    currentBytes: null,
    currentKind: '',
  };
  const KIND_TEXT = { pdf: 'PDF', img: '乐谱图片', tex: 'alphaTex', gp: 'Guitar Pro / MusicXML' };

  /* ============================================================
     列表
     ============================================================ */
  function renderList() {
    const imported = store.getLibrary().filter((x) => x.type === 'file');
    let html = LEVELS.map((lv) => `
      <div class="score-group">
        <span class="score-group-label">${lv}</span>
        ${SCORES.filter((s) => s.level === lv).map((s) => `
          <button type="button" class="score-item${s.id === state.currentScoreId ? ' is-active' : ''}" data-score="${s.id}">
            <span class="score-item-title">${esc(s.title)}</span>
            <span class="score-item-meta">${esc(s.artist)} · ${s.bpm} BPM${s.tags && s.tags.length ? ' · ' + esc(s.tags.join(' / ')) : ''}</span>
          </button>
        `).join('')}
      </div>
    `).join('');
    if (imported.length) {
      html += `
        <div class="score-group">
          <span class="score-group-label">我的导入</span>
          ${imported.map((it) => `
            <button type="button" class="score-item" data-file="${esc(it.fileId)}">
              <span class="score-item-title">${esc(it.title || '导入的谱')}</span>
              <span class="score-item-meta">${KIND_TEXT[it.kind] || '本机'} · 本机</span>
            </button>
          `).join('')}
        </div>`;
    }
    scList.innerHTML = html;
  }

  function setStatus(text) {
    scStatus.textContent = text || '';
  }

  function setMode(mode) {
    state.mode = mode;
    const isDoc = mode === 'pdf' || mode === 'img';
    scAt.hidden = isDoc;
    scPdf.hidden = !isDoc;
    scStaveField.hidden = isDoc;
    scSaveTex.hidden = !(mode === 'at' && !!state.currentTex);
    scExportPdf.hidden = !(mode === 'at' && (!!state.currentTex || !!state.currentBytes));
    if (isDoc) {
      scPlay.disabled = true;
      scStop.disabled = true;
    } else if (mode === 'at') {
      scPlay.disabled = false;
      scStop.disabled = false;
    }
  }

  /* ============================================================
     alphaTab 查看器
     ============================================================ */
  async function ensureApi() {
    if (state.api) return state.api;
    setStatus('正在加载谱面引擎…');
    const alphaTab = await loadAlphaTab();
    state.alphaTab = alphaTab;
    // 窄屏（手机）自动把默认缩放降一点，避免每行小节被压得太挤
    const cw = scScroll.clientWidth || 360;
    state.atScale = clamp(cw / 520, 0.55, 1.0);
    const api = new alphaTab.AlphaTabApi(scAt, {
      core: { fontDirectory: '/vendor/alphatab/font/' },
      display: { layoutMode: 'parchment', staveProfile: STAVE_MAP[scStave.value] || 'tab', scale: state.atScale },
      player: {
        enablePlayer: true,
        soundFont: '/vendor/alphatab/soundfont/sonivox.sf2',
        scrollElement: scScroll,
        scrollMode: 'continuous',
        enableCursor: true,
        enableUserInteraction: true,
        enableAnimatedBeatCursor: true,
        enableElementHighlighting: true,
      },
    });
    api.error.on((e) => setStatus('谱面出错：' + (e && e.message ? e.message : e)));
    api.scoreLoaded.on((score) => {
      if (score && score.title) setStatus('已加载：' + score.title);
    });
    api.playerStateChanged.on(() => syncPlayBtn());
    api.soundFontLoaded.on(() => { if (state.mode === 'at') setStatus('音色库就绪，可以播放了'); });
    state.api = api;
    return api;
  }

  function syncPlayBtn() {
    const playing = !!(state.api && state.api.playerState === 1);
    scPlay.textContent = playing ? '暂停' : '播放';
    scPlay.classList.toggle('is-on', playing);
  }

  function stopAlpha() {
    if (state.api) {
      try { state.api.stop(); } catch (err) { /* ignore */ }
    }
    syncPlayBtn();
  }

  async function showTex(tex, meta = {}) {
    state.currentTex = tex || '';
    state.currentBytes = null;
    state.currentKind = 'tex';
    setMode('at');
    scPdf.innerHTML = '';
    if (meta.title) scTitle.textContent = meta.title;
    if (meta.desc) scDesc.textContent = meta.desc;
    if (meta.level) scLevel.textContent = meta.level;
    try {
      const api = await ensureApi();
      scScroll.scrollTop = 0;
      api.tex(tex);
      setStatus('已生成六线谱');
    } catch (err) {
      setStatus('打开失败：' + (err && err.message ? err.message : err));
    }
  }

  async function showFileBytes(bytes, kind, title, desc) {
    state.currentTex = '';
    state.currentBytes = bytes;
    state.currentKind = kind;
    setMode('at');
    scPdf.innerHTML = '';
    if (title) scTitle.textContent = title;
    if (desc) scDesc.textContent = desc;
    scLevel.textContent = kind === 'pdf' ? 'PDF' : '导入谱';
    try {
      const api = await ensureApi();
      scScroll.scrollTop = 0;
      api.load(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
      setStatus('已加载：' + (title || ''));
    } catch (err) {
      setStatus('打开失败：' + (err && err.message ? err.message : err));
    }
  }

  function selectScore(id) {
    const s = getScore(id);
    if (!s) return;
    state.currentScoreId = id;
    scPdf.innerHTML = '';
    scTitle.textContent = s.title;
    scDesc.textContent = `${s.artist} · ${s.bpm} BPM · ${s.minutes} 分钟：${s.desc}`;
    scLevel.textContent = s.level;
    renderList();
    const active = scList.querySelector('.score-item.is-active');
    if (active && scList.scrollWidth > scList.clientWidth + 4) {
      try { active.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); } catch (err) { /* ignore */ }
    }
    showTex(s.tex, { title: s.title, desc: `${s.artist} · ${s.bpm} BPM：${s.desc}`, level: s.level });
  }

  /* ============================================================
     PDF 查看器
     ============================================================ */
  async function showPdf(bytes, title) {
    stopAlpha();
    state.currentTex = '';
    state.currentBytes = null;
    setMode('pdf');
    scPatchTitle(title);
    scLevel.textContent = 'PDF';
    setStatus('正在解析 PDF…');
    try {
      const lib = await loadPdfLib();
      state.pdfDoc = await lib.getDocument({ data: bytes.slice(0) }).promise;
      const page1 = await state.pdfDoc.getPage(1);
      const vp1 = page1.getViewport({ scale: 1 });
      const cw = (scScroll.clientWidth || 600) - 20;
      state.pdfScale = clamp(cw / vp1.width, 0.6, 2.4);
      await renderPdfPages();
      scScroll.scrollTop = 0;
      setStatus(`PDF 共 ${state.pdfDoc.numPages} 页`);
    } catch (err) {
      setStatus('PDF 打开失败：' + (err && err.message ? err.message : err));
    }
  }

  function scPatchTitle(title) {
    if (title) scTitle.textContent = title;
  }

  async function renderPdfPages() {
    if (!state.pdfDoc) return;
    scPdf.innerHTML = '';
    const maxPages = Math.min(state.pdfDoc.numPages, 40);
    for (let i = 1; i <= maxPages; i++) {
      const page = await state.pdfDoc.getPage(i);
      const vp = page.getViewport({ scale: state.pdfScale });
      const canvas = document.createElement('canvas');
      canvas.className = 'pdf-page';
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      scPdf.appendChild(canvas);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    }
  }

  async function showImg(bytes, title) {
    stopAlpha();
    state.currentTex = '';
    state.currentBytes = null;
    setMode('img');
    scPatchTitle(title);
    scLevel.textContent = '乐谱图片';
    if (state.imgUrl) { try { URL.revokeObjectURL(state.imgUrl); } catch (err) { /* ignore */ } }
    scPdf.innerHTML = '';
    state.imgUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    const img = document.createElement('img');
    img.className = 'sheet-img';
    img.alt = title || '乐谱图片';
    img.src = state.imgUrl;
    scPdf.appendChild(img);
    state.imgScale = 1;
    img.style.width = '100%';
    scScroll.scrollTop = 0;
    setStatus('乐谱图片（可缩放查看）');
  }

  /* ============================================================
     导入本地文件
     ============================================================ */
  const GP_EXT = /\.(gp|gp3|gp4|gp5|gpx|gp7|musicxml|mxl|xml)$/i;
  const IMG_EXT = /\.(png|jpe?g|webp)$/i;

  async function importFile(file) {
    if (!file) return;
    const name = file.name || '导入的谱';
    const ext = (name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    try {
      setStatus('正在读取文件…');
      if (IMG_EXT.test(name)) {
        const bytes = await file.arrayBuffer();
        const id = uid();
        await fileStore.putFile({ id, name, mime: file.type || 'image/png', kind: 'img', bytes, createdAt: Date.now() });
        store.addLibraryItem({ type: 'file', title: name.replace(/\.[^.]+$/, ''), fileId: id, kind: 'img', size: file.size });
        renderList();
        await showImg(bytes, name.replace(/\.[^.]+$/, ''));
        return;
      }
      if (ext === '.pdf') {
        const bytes = await file.arrayBuffer();
        const id = uid();
        await fileStore.putFile({ id, name, mime: 'application/pdf', kind: 'pdf', bytes, createdAt: Date.now() });
        store.addLibraryItem({ type: 'file', title: name.replace(/\.pdf$/i, ''), fileId: id, kind: 'pdf', size: file.size });
        renderList();
        await showPdf(bytes, name.replace(/\.pdf$/i, ''));
        return;
      }
      if (ext === '.atex' || ext === '.tex') {
        const tex = await file.text();
        await showTex(tex, { title: name.replace(/\.(a?tex)$/i, ''), desc: '导入的 alphaTex 文本谱', level: '导入' });
        setStatus('已加载 alphaTex 文本谱');
        return;
      }
      if (GP_EXT.test(name)) {
        const bytes = await file.arrayBuffer();
        const id = uid();
        await fileStore.putFile({ id, name, mime: file.type || 'application/octet-stream', kind: 'gp', bytes, createdAt: Date.now() });
        store.addLibraryItem({ type: 'file', title: name.replace(/\.[^.]+$/, ''), fileId: id, kind: 'gp', size: file.size });
        renderList();
        await showFileBytes(bytes, 'gp', name.replace(/\.[^.]+$/, ''), '本地导入的 Guitar Pro / MusicXML 谱文件（只存在本机）');
        return;
      }
      setStatus('不支持的文件类型：请选 .gp3/.gp4/.gp5/.gpx/.gp7、.musicxml/.mxl、.pdf、.atex 或 .png/.jpg');
    } catch (err) {
      setStatus('导入失败：' + (err && err.message ? err.message : err));
    }
  }

  async function openSavedFile(fileId) {
    const rec = await fileStore.getFile(fileId);
    if (!rec) { setStatus('这个文件已不在本机（可能被清理了）'); return; }
    if (rec.kind === 'pdf') await showPdf(rec.bytes, rec.name);
    else if (rec.kind === 'img') await showImg(rec.bytes, rec.name);
    else if (rec.kind === 'gp') await showFileBytes(rec.bytes, 'gp', rec.name, '本地导入的 Guitar Pro / MusicXML 谱');
    else if (rec.kind === 'tex') await showTex(new TextDecoder().decode(rec.bytes), { title: rec.name, desc: '导入的 alphaTex 文本谱', level: '导入' });
  }

  /* ============================================================
     事件
     ============================================================ */
  scList.addEventListener('click', (e) => {
    const sb = e.target.closest('[data-score]');
    if (sb) { selectScore(sb.dataset.score); return; }
    const fb = e.target.closest('[data-file]');
    if (fb) { openSavedFile(fb.dataset.file); }
  });

  scImport.addEventListener('change', () => {
    const f = scImport.files && scImport.files[0];
    if (f) importFile(f);
    scImport.value = '';
  });

  scPlay.addEventListener('click', () => {
    if (!state.api || state.mode !== 'at') return;
    if (!state.api.isReadyForPlayback) {
      setStatus('音色库还在加载（本地很快），稍等一下再点播放…');
      state.api.playPause();
      return;
    }
    state.api.playPause();
    syncPlayBtn();
  });
  scStop.addEventListener('click', () => { stopAlpha(); });

  scSpeed.addEventListener('input', () => {
    const rate = Number(scSpeed.value) / 100;
    scSpeedVal.textContent = rate.toFixed(2) + 'x';
    if (state.api) state.api.playbackSpeed = rate;
  });
  scLoop.addEventListener('change', () => {
    if (state.api) state.api.isLooping = scLoop.checked;
  });
  scStave.addEventListener('change', () => {
    if (!state.api || !state.alphaTab) return;
    state.api.settings.display.staveProfile = STAVE_MAP[scStave.value] || 'tab';
    state.api.updateSettings();
    state.api.render();
  });

  $('#scSaveTex').addEventListener('click', async () => {
    if (!state.currentTex) return;
    try {
      const rawTitle = (scTitle.textContent || '六线谱').trim();
      const title = rawTitle.replace(/ → 六线谱.*$/, '').replace(/^自动扒谱$/, '自动扒谱') || '六线谱';
      const bytes = new TextEncoder().encode(state.currentTex);
      const id = uid();
      await fileStore.putFile({ id, name: title + '.atex', mime: 'text/plain', kind: 'tex', bytes, createdAt: Date.now() });
      store.addLibraryItem({ type: 'file', title, kind: 'tex', fileId: id, size: bytes.length });
      renderList();
      setStatus(`已保存到谱库：${title}（在“我的 → 谱库”或“曲库 → 我的导入”点开）`);
    } catch (err) {
      setStatus('保存失败：' + (err && err.message ? err.message : err));
    }
  });

  scExportPdf.addEventListener('click', async () => {
    if (state.mode !== 'at' || (!state.currentTex && !state.currentBytes)) return;
    const btn = scExportPdf;
    btn.disabled = true;
    setStatus('正在生成 PDF（分页渲染中，稍等几秒）…');
    try {
      const title = (scTitle.textContent || '六线谱').trim().replace(/ → 六线谱.*$/, '') || '六线谱';
      const stave = STAVE_MAP[scStave.value] || 'tab';
      const pages = await exportScoreToJpegPages({
        tex: state.currentTex || undefined,
        bytes: state.currentBytes || undefined,
        staveProfile: stave,
      });
      const pdf = buildMultiPagePdf(pages);
      const id = uid();
      await fileStore.putFile({ id, name: title + '.pdf', mime: 'application/pdf', kind: 'pdf', bytes: pdf, createdAt: Date.now() });
      store.addLibraryItem({ type: 'file', title, kind: 'pdf', fileId: id, size: pdf.length, source: '看谱导出' });
      renderList();
      setStatus(`PDF 已生成（${pages.length} 页）并存进谱库：“${title}”，到“我的 → 谱库 / 曲库 → 我的导入”点开就能看。`);
    } catch (err) {
      setStatus('导出 PDF 失败：' + (err && err.message ? err.message : err));
    } finally {
      btn.disabled = false;
    }
  });

  $('#scZoomIn').addEventListener('click', () => {
    if (state.mode === 'img') {
      state.imgScale = clamp(state.imgScale * 1.15, 0.6, 3.5);
      const img = scPdf.querySelector('.sheet-img');
      if (img) img.style.width = Math.round(state.imgScale * 100) + '%';
      return;
    }
    if (state.mode === 'pdf') {
      state.pdfScale = clamp(state.pdfScale * 1.15, 0.5, 3.2);
      renderPdfPages().catch(() => {});
      return;
    }
    if (!state.api) return;
    state.atScale = clamp(state.atScale * 1.1, 0.6, 2.0);
    state.api.settings.display.scale = state.atScale;
    state.api.updateSettings();
    state.api.render();
  });
  $('#scZoomOut').addEventListener('click', () => {
    if (state.mode === 'img') {
      state.imgScale = clamp(state.imgScale / 1.15, 0.6, 3.5);
      const img = scPdf.querySelector('.sheet-img');
      if (img) img.style.width = Math.round(state.imgScale * 100) + '%';
      return;
    }
    if (state.mode === 'pdf') {
      state.pdfScale = clamp(state.pdfScale / 1.15, 0.5, 3.2);
      renderPdfPages().catch(() => {});
      return;
    }
    if (!state.api) return;
    state.atScale = clamp(state.atScale / 1.1, 0.6, 2.0);
    state.api.settings.display.scale = state.atScale;
    state.api.updateSettings();
    state.api.render();
  });

  /* ============================================================
     初始化
     ============================================================ */
  renderList();
  if (app.focus && app.focus.fileId) {
    openSavedFile(app.focus.fileId).catch((err) => setStatus('打开失败：' + (err && err.message ? err.message : err)));
  } else if (app.focus && app.focus.tex) {
    showTex(app.focus.tex, { title: app.focus.title || '六线谱', desc: app.focus.desc || '', level: app.focus.level || '生成' });
  } else {
    selectScore((app.focus && app.focus.scoreId) || 'twinkle');
  }

  return {
    dispose() {
      stopAlpha();
      if (state.api) {
        try { state.api.destroy(); } catch (err) { /* ignore */ }
        state.api = null;
      }
      try { if (state.pdfDoc) state.pdfDoc.destroy(); } catch (err) { /* ignore */ }
      state.pdfDoc = null;
      if (state.imgUrl) { try { URL.revokeObjectURL(state.imgUrl); } catch (err) { /* ignore */ } }
      state.imgUrl = '';
    },
  };
}

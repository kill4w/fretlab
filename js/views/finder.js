// 找谱（爬虫）：后端 Edge Function 搜吉他社 + Ultimate Guitar，抓谱页内容
import * as store from '../store.js';
import * as fileStore from '../fileStore.js';
import { esc, uid } from '../util.js';

const API = '/functions/v1/app';

export function mount(root, app) {
  root.innerHTML = `
    <div class="view-head">
      <div>
        <p class="eyebrow">TAB FINDER</p>
        <h2>找谱</h2>
        <p class="view-sub">输入歌名或歌手：自动去 吉他社（中文歌）和 Ultimate Guitar（英文歌）搜谱，点开直接看谱、存进谱库。自用爬虫。</p>
      </div>
    </div>

    <section class="card">
      <form class="search-row" id="fdForm" autocomplete="off">
        <input type="search" id="fdQ" class="text-input grow" placeholder="歌名 或 歌手，例如：真的爱你 / Beyond / Back in Black" maxlength="60" aria-label="搜索关键词">
        <button class="btn btn-accent" id="fdSubmit" type="submit">搜索谱子</button>
      </form>
      <p class="hint" id="fdStatus">搜索会同时查 吉他社 和 Ultimate Guitar；能直接看的（图片谱 / 文字谱 / 和弦谱）排在前面。点了“查看”就能抓谱面。</p>
      <div class="fd-results" id="fdResults"></div>
    </section>

    <section class="card" id="fdDetail" hidden>
      <div class="card-head">
        <h3 id="fdDetailTitle">谱子详情</h3>
        <button class="btn btn-sm" id="fdDetailClose" type="button">关闭</button>
      </div>
      <div id="fdDetailBody"></div>
    </section>

    <section class="card">
      <div class="card-head"><h3>直接抓链接 / 手动粘贴</h3><span class="card-sub">支持吉他社、Ultimate Guitar 的谱页链接；贴文本则离线保存</span></div>
      <form class="search-row" id="fdUrlForm">
        <input type="url" id="fdUrl" class="text-input grow" placeholder="https://www.jitashe.org/tab/12345/ 或 https://tabs.ultimate-guitar.com/tab/...">
        <button class="btn btn-sm" type="submit">抓取链接</button>
      </form>
      <div class="toolbar">
        <input type="text" id="fdPasteName" class="text-input grow" placeholder="谱名（可选，默认“粘贴的谱”）" maxlength="60">
      </div>
      <textarea id="fdPaste" class="textarea" rows="5" placeholder="也可以把别处复制来的六线谱 / 和弦谱文本贴在这里，直接存进谱库"></textarea>
      <div class="toolbar"><button class="btn btn-sm" id="fdPasteSave" type="button">保存粘贴的谱</button></div>
    </section>
  `;

  const $ = (s) => root.querySelector(s);
  const qEl = $('#fdQ');
  const submitBtn = $('#fdSubmit');
  const statusEl = $('#fdStatus');
  const resultsEl = $('#fdResults');
  const detailCard = $('#fdDetail');
  const detailTitle = $('#fdDetailTitle');
  const detailBody = $('#fdDetailBody');
  const urlForm = $('#fdUrlForm');
  const urlInput = $('#fdUrl');

  const state = {
    results: [],
    lastQuery: '',
    detail: null,
    busy: false,
  };

  function setStatus(text, kind) {
    statusEl.textContent = text || '';
    statusEl.className = 'hint' + (kind ? ' hint--' + kind : '');
  }

  async function apiGet(path) {
    let res;
    try {
      res = await fetch(API + path, { headers: { Accept: 'application/json' } });
    } catch (err) {
      throw new Error('连不上找谱服务：' + (err && err.message ? err.message : '网络错误'));
    }
    let data = null;
    try { data = await res.json(); } catch (err) { /* 非 JSON（比如本地 404 页面） */ }
    if (!res.ok || !data || data.ok !== true) {
      const code = data && data.error ? data.error : 'HTTP ' + res.status;
      if (res.status === 404 || res.status === 501) {
        throw new Error('找谱后端还没启用（本地静态预览不运行后端函数）。发布后的站点上才能用爬虫。');
      }
      throw new Error('找谱服务报错：' + code);
    }
    return data;
  }

  const SOURCE_LABEL = { jitashe: '吉他社', ug: 'Ultimate Guitar' };
  const CAN_VIEW_JITA = new Set(['图片谱', '文字谱', '和弦谱', 'PDF谱', '弹唱谱']);

  function rankOf(r) {
    if (r.source === 'jitashe') return CAN_VIEW_JITA.has(r.type) ? 0 : 2;
    if (r.source === 'ug') return 1;
    return 3;
  }

  function viewTagHTML(r) {
    if (r.source === 'ug') return '<span class="view-tag is-ok">可直接看文本</span>';
    if (r.source === 'jitashe' && CAN_VIEW_JITA.has(r.type)) return '<span class="view-tag is-ok">可直接看</span>';
    if (r.source === 'jitashe') return '<span class="view-tag">文件谱 · 需导入</span>';
    return '';
  }

  function renderResults() {
    if (!state.results.length) {
      resultsEl.innerHTML = '';
      return;
    }
    resultsEl.innerHTML = state.results.map((r, i) => `
      <div class="fd-result">
        <span class="src-badge src-${esc(r.source)}">${esc(SOURCE_LABEL[r.source] || r.source)}</span>
        <div class="fd-result-main">
          <strong>${esc(r.title || '未命名')}</strong>
          <span class="fd-result-meta">${[r.artist, r.type, r.tags && r.tags.length ? r.tags.join(' / ') : ''].filter(Boolean).map(esc).join(' · ') || '&nbsp;'} ${viewTagHTML(r)}</span>
        </div>
        <button class="btn btn-sm" type="button" data-open-idx="${i}">查看</button>
      </div>
    `).join('');
  }

  async function doSearch(q) {
    const query = (q || '').trim();
    if (!query) { setStatus('先输入歌名或歌手。', 'warn'); return; }
    if (state.busy) return;
    state.busy = true;
    submitBtn.disabled = true;
    resultsEl.innerHTML = '';
    setStatus('正在搜索 吉他社 + Ultimate Guitar…');
    try {
      const data = await apiGet('/api/search?q=' + encodeURIComponent(query));
      state.results = Array.isArray(data.results) ? data.results : [];
      state.results.sort((a, b) => rankOf(a) - rankOf(b));
      state.lastQuery = query;
      renderResults();
      const errs = Array.isArray(data.errors) ? data.errors : [];
      let s = `“${query}” 找到 ${state.results.length} 条结果`;
      if (errs.length) s += `；部分源失败：${errs.map((e) => `${SOURCE_LABEL[e.source] || e.source || '?'}（${e.message || '超时/被拦'}）`).join('，')}`;
      setStatus(s + '。点“查看”抓取谱面内容。');
      if (!state.results.length && errs.length === 0) setStatus(`“${query}” 没搜到谱，换个关键词或试试英文名。`, 'warn');
    } catch (err) {
      setStatus(err.message || '搜索失败', 'error');
    } finally {
      state.busy = false;
      submitBtn.disabled = false;
    }
  }

  async function openDetail(url) {
    if (!url) return;
    detailCard.hidden = false;
    detailTitle.textContent = '正在抓取…';
    detailBody.innerHTML = '<p class="hint">后端正在抓取谱页…</p>';
    detailCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const data = await apiGet('/api/fetch?url=' + encodeURIComponent(url));
      state.detail = data;
      renderDetail(data);
    } catch (err) {
      detailTitle.textContent = '抓取失败';
      detailBody.innerHTML = `<p class="hint hint--error">${esc(err.message || '抓取失败')}</p>`;
    }
  }

  function libraryActionsHTML() {
    return `
      <div class="toolbar fd-actions">
        <button class="btn btn-accent btn-sm" type="button" id="fdSave">保存到谱库</button>
        <a class="btn btn-sm btn-link" id="fdOpenSrc" target="_blank" rel="noopener noreferrer">打开原页面</a>
        <label class="btn btn-accent btn-sm file-btn" id="fdPickFile" hidden>选择已下载的 GTP / 谱文件直接看谱
          <input type="file" id="fdFile" accept=".gp,.gp3,.gp4,.gp5,.gpx,.gp7,.xml,.musicxml,.mxl,.pdf,.atex,.tex,.png,.jpg,.jpeg,.webp" hidden>
        </label>
      </div>
    `;
  }

  function renderDetail(d) {
    detailTitle.textContent = d.title || '谱子详情';
    const src = d.sourceUrl || '';
    let body = '';
    if (d.kind === 'text') {
      body = `<div class="fd-meta-line">${esc(SOURCE_LABEL[d.source] || d.source || '')}${d.artist ? ' · ' + esc(d.artist) : ''}${d.meta ? ' · ' + esc(d.meta) : ''}</div>
        <pre class="tab-pre" tabindex="0">${esc(d.text || '')}</pre>`;
    } else if (d.kind === 'images') {
      const imgs = Array.isArray(d.images) ? d.images : [];
      body = `<div class="fd-meta-line">${esc(SOURCE_LABEL[d.source] || d.source || '')} · 图片谱 ${imgs.length} 张 · 点图片全屏看，可缩放/长按保存</div>
        <div class="fd-images">${imgs.map((u, i) => `<img loading="lazy" class="tab-img" alt="谱图 ${i + 1}" src="${API}/api/image?url=${encodeURIComponent(u)}">`).join('')}</div>`;
    } else {
      const files = Array.isArray(d.files) ? d.files : [];
      body = `<div class="fd-meta-line">${esc(SOURCE_LABEL[d.source] || d.source || '')}${d.artist ? ' · ' + esc(d.artist) : ''}</div>
        ${d.summary ? `<p class="fd-summary">${esc(d.summary)}</p>` : ''}
        <div class="fd-linkcard">
          <strong>这份是文件版（GTP / PDF 等）：下载后可在 App 内直接看谱</strong>
          <p class="hint">吉他社的 GTP 附件需要登录才能下载（我们不做绕过登录）。步骤：① 点下面“打开原页面”登录并下载 .gp5 / .gpx / .pdf；② 回到这里点「选择已下载的 GTP / 谱文件直接看谱」，选刚下载的文件——直接在 App 里像 Guitar Pro 一样看谱/播放，还能在曲库点“导出 PDF”。${d.note ? ' ' + esc(d.note) : ''}${files.length ? ' 页面里找到的文件：' + files.map(esc).join('、') : ''}</p>
        </div>`;
    }
    detailBody.innerHTML = body + libraryActionsHTML() + (src ? '' : '');
    const openBtn = $('#fdOpenSrc');
    if (openBtn && src) openBtn.href = src; else if (openBtn) openBtn.hidden = true;
    const pickFile = $('#fdPickFile');
    if (pickFile) {
      pickFile.hidden = d.kind !== 'link';
      const bin = $('#fdFile');
      if (bin) {
        bin.addEventListener('change', async () => {
          const f = bin.files && bin.files[0];
          bin.value = '';
          if (!f) return;
          try {
            const name = f.name || '谱文件';
            const ext = (name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
            let kind = '';
            if (/^\.(gp|gp3|gp4|gp5|gpx|gp7|xml|musicxml|mxl)$/.test(ext)) kind = 'gp';
            else if (ext === '.pdf') kind = 'pdf';
            else if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp') kind = 'img';
            else if (ext === '.atex' || ext === '.tex') kind = 'tex';
            if (!kind) { setStatus('不支持的文件类型：请选 .gp3/.gp4/.gp5/.gpx/.gp7/.musicxml/.pdf/.atex 或图片。', 'warn'); return; }
            const bytes = kind === 'tex' ? new TextEncoder().encode(await f.text()) : await f.arrayBuffer();
            const id = uid();
            const mime = kind === 'pdf' ? 'application/pdf' : kind === 'img' ? (f.type || 'image/png') : kind === 'tex' ? 'text/plain' : 'application/octet-stream';
            await fileStore.putFile({ id, name, mime, kind, bytes, createdAt: Date.now() });
            const title = name.replace(/\.[^.]+$/, '');
            store.addLibraryItem({ type: 'file', title, fileId: id, kind, size: bytes.byteLength || bytes.length, source: d.title || '找谱导入' });
            setStatus(`已导入「${name}」，正在曲库打开看谱…`);
            app.navigate('scores', { fileId: id });
          } catch (err) {
            setStatus('导入失败：' + (err && err.message ? err.message : err), 'warn');
          }
        });
      }
    }
    const saveBtn = $('#fdSave');
    if (saveBtn) {
      saveBtn.hidden = d.kind === 'link';
      saveBtn.addEventListener('click', () => {
        store.addLibraryItem({
          type: d.kind === 'images' ? 'images' : 'text',
          title: d.title || '未命名谱',
          artist: d.artist || '',
          source: SOURCE_LABEL[d.source] || d.source || '',
          url: src,
          text: d.kind === 'text' ? d.text : '',
          images: d.kind === 'images' ? (d.images || []) : [],
        });
        saveBtn.textContent = '已保存 ✓';
        saveBtn.disabled = true;
        if (app && app.toast) app.toast('已保存到谱库，去“我的”查看');
      });
    }
  }

  $('#fdForm').addEventListener('submit', (e) => {
    e.preventDefault();
    doSearch(qEl.value);
  });

  resultsEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open-idx]');
    if (!b) return;
    const r = state.results[Number(b.dataset.openIdx)];
    if (r) openDetail(r.url);
  });

  $('#fdDetailClose').addEventListener('click', () => { detailCard.hidden = true; });

  urlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const u = (urlInput.value || '').trim();
    if (!/^https?:\/\//i.test(u)) { setStatus('链接要以 http:// 或 https:// 开头。', 'warn'); return; }
    openDetail(u);
  });

  $('#fdPasteSave').addEventListener('click', () => {
    const text = ($('#fdPaste').value || '').trim();
    if (!text) { setStatus('先粘贴谱文本再保存。', 'warn'); return; }
    const name = ($('#fdPasteName').value || '').trim() || '粘贴的谱';
    store.addLibraryItem({ type: 'text', title: name, text, source: '手动粘贴' });
    $('#fdPaste').value = '';
    setStatus(`已保存“${name}”到谱库，去“我的”查看。`, 'ok');
    if (app && app.toast) app.toast('已保存到谱库');
  });

  return {
    dispose() { /* 无持续任务 */ },
  };
}

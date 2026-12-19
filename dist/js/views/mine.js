// 我的：练习统计 + 谱库 + 跟弹成绩 + 升级
import * as store from '../store.js';
import * as fileStore from '../fileStore.js';
import { DRILLS } from '../data.js';
import { STRING_LABELS } from '../theory.js';
import { draftToAlphaTex } from '../atex.js';
import { buildMultiPagePdf } from '../sheet.js';
import { exportTextToJpegPages, exportImagesToJpegPages } from '../scoreExport.js';
import { esc, uid, fmtMinutes, fmtTimeMs, fmtTime } from '../util.js';

const API = '/functions/v1/app';

function dateStr(ts) {
  try {
    const d = new Date(ts);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  } catch (err) {
    return '';
  }
}

export function mount(root, app) {
  function render() {
    const today = store.getTodaySeconds();
    const streak = store.getStreak();
    const total = store.getTotalSeconds();
    const days = store.getLast7Days();
    const maxDay = Math.max(60, ...days.map((d) => d.seconds));
    const lib = store.getLibrary();
    const drillRows = DRILLS.map((d) => ({ d, s: store.getDrillStat(d.id) })).filter((x) => x.s && (x.s.bestAcc || x.s.bestBpm || x.s.currentBpm));

    root.innerHTML = `
      <div class="view-head">
        <div>
          <p class="eyebrow">MY ROOM</p>
          <h2>我的</h2>
          <p class="view-sub">练习时长、连续打卡、跟弹成绩和你存的谱子。数据只存在这台设备的浏览器里（自用，暂不做云同步）。</p>
        </div>
      </div>

      <div class="grid-3">
        <div class="card stat-card"><span class="stat-label">今日练习</span><strong class="stat-num">${fmtMinutes(today)}</strong><span class="stat-sub">点“跟弹 / 节拍器 / 扒歌播放”会自动计时</span></div>
        <div class="card stat-card"><span class="stat-label">连续打卡</span><strong class="stat-num">${streak} 天</strong><span class="stat-sub">每天练满 1 分钟算一天</span></div>
        <div class="card stat-card"><span class="stat-label">累计练习</span><strong class="stat-num">${fmtMinutes(total)}</strong><span class="stat-sub">${Math.round(total / 60)} 分钟 = ${(total / 3600).toFixed(1)} 小时</span></div>
      </div>

      <section class="card">
        <div class="card-head"><h3>最近 7 天</h3><span class="card-sub">柱子越高 = 那天练得越久</span></div>
        <div class="week-chart" role="img" aria-label="最近 7 天练习时长">
          ${days.map((d) => {
            const pct = Math.max(3, Math.round((d.seconds / maxDay) * 100));
            return `<div class="week-col" title="${d.key} · ${fmtMinutes(d.seconds)}">
              <span class="week-val">${d.seconds >= 60 ? Math.round(d.seconds / 60) + '分' : d.seconds > 0 ? Math.round(d.seconds) + '秒' : ''}</span>
              <div class="week-bar-wrap"><i class="week-bar" style="height:${pct}%"></i></div>
              <span class="week-day">${esc(d.label)}</span>
            </div>`;
          }).join('')}
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h3>跟弹成绩</h3><span class="card-sub">“最高 BPM”是达标（准确率 ≥ 80%）过的最新速度</span></div>
        ${drillRows.length ? `
          <div class="table-wrap">
            <table class="stat-table">
              <thead><tr><th>练习句</th><th>级别</th><th>当前 BPM</th><th>最高 BPM</th><th>最佳准确率</th></tr></thead>
              <tbody>
                ${drillRows.map(({ d, s }) => `<tr>
                  <td>${esc(d.title)}</td>
                  <td>${esc(d.level)}</td>
                  <td>${s.currentBpm || d.bpmStart}</td>
                  <td>${s.bestBpm || '—'}</td>
                  <td>${s.bestAcc != null ? s.bestAcc + '%' : '—'}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        ` : '<p class="hint">还没有跟弹记录。去“跟弹练习”开麦克风判定弹一遍，成绩会记在这里。</p>'}
      </section>

      <section class="card">
        <div class="card-head"><h3>我的谱库</h3><span class="card-sub">找谱爬到的、手动粘贴的、听写板保存的都在这里</span></div>
        ${lib.length ? `<div class="lib-list">${lib.map((it) => libItemHTML(it)).join('')}</div>` : '<p class="hint">谱库还是空的。去“找谱”搜一首歌保存下来，或者在“扒歌室”的听写板存一条草稿。</p>'}
      </section>

      <section class="card" id="myUpdate">
        <div class="card-head"><h3>关于与升级</h3><span class="card-sub">安卓 App 从 GitHub Release 检查更新并直接安装；网页版随站点更新</span></div>
        <div class="toolbar">
          <span class="ver-chip" id="myVer">版本读取中…</span>
          <button class="btn btn-sm" id="myCheckUpdate" type="button">检查更新</button>
          <button class="btn btn-accent btn-sm" id="myDoUpdate" type="button" hidden>下载并安装</button>
        </div>
        <div class="update-notes" id="myUpdateMsg"></div>
      </section>
    `;

    root.querySelectorAll('.lib-item').forEach((item) => {
      const id = item.dataset.id;
      const toggleBtn = item.querySelector('[data-act="toggle"]');
      const delBtn = item.querySelector('[data-act="del"]');
      const body = item.querySelector('.lib-body');
      if (toggleBtn) toggleBtn.addEventListener('click', () => {
        body.hidden = !body.hidden;
        toggleBtn.textContent = body.hidden ? '查看' : '收起';
      });
      if (delBtn) delBtn.addEventListener('click', () => {
        store.removeLibraryItem(id);
        render();
        if (app && app.toast) app.toast('已删除');
      });
    });
    const openFileBtns = root.querySelectorAll('[data-open-file]');
    openFileBtns.forEach((b) => b.addEventListener('click', () => {
      if (app && app.navigate) app.navigate('scores', { fileId: b.dataset.openFile });
    }));
    const draftBtns = root.querySelectorAll('[data-draft-score]');
    draftBtns.forEach((b) => b.addEventListener('click', () => {
      const it = store.getLibrary().find((x) => x.id === b.dataset.draftScore);
      if (!it) return;
      const tex = draftToAlphaTex(it.events || [], { bpm: it.bpm || 96, offset: 0, title: it.title || '听写草稿' });
      if (tex && app && app.navigate) {
        app.navigate('scores', { tex, title: `${it.title || '听写草稿'} · 六线谱`, desc: '由听写草稿按记录时间量化生成', level: '听写生成' });
      }
    }));
    const savePdf = async (it, pagesPromise, btn) => {
      const name = (it.title || '谱').replace(/\.(pdf|txt)$/i, '');
      if (btn) { btn.disabled = true; btn.textContent = '生成中…'; }
      try {
        if (app && app.toast) app.toast('正在生成 PDF…');
        const pages = await pagesPromise;
        const pdf = buildMultiPagePdf(pages);
        const id = uid();
        await fileStore.putFile({ id, name: name + '.pdf', mime: 'application/pdf', kind: 'pdf', bytes: pdf, createdAt: Date.now() });
        store.addLibraryItem({ type: 'file', title: name, kind: 'pdf', fileId: id, size: pdf.length, source: '谱库导出' });
        render();
        if (app && app.toast) app.toast(`PDF 已生成（${pages.length} 页）并存进谱库：${name}`);
      } catch (err) {
        if (btn) { btn.disabled = false; btn.textContent = '存为 PDF'; }
        if (app && app.toast) app.toast('生成 PDF 失败：' + (err && err.message ? err.message : err));
      }
    };
    root.querySelectorAll('[data-pdf-text]').forEach((b) => b.addEventListener('click', () => {
      const it = store.getLibrary().find((x) => x.id === b.dataset.pdfText);
      if (!it) return;
      savePdf(it, exportTextToJpegPages(it.text || '', { title: it.title || '' }), b);
    }));
    root.querySelectorAll('[data-pdf-images]').forEach((b) => b.addEventListener('click', () => {
      const it = store.getLibrary().find((x) => x.id === b.dataset.pdfImages);
      if (!it) return;
      const urls = (Array.isArray(it.images) ? it.images : []).map((u) => `${API}/api/image?url=${encodeURIComponent(u)}`);
      savePdf(it, exportImagesToJpegPages(urls), b);
    }));

    bindUpdateCard();
  }

  /* ---------- 关于与升级（仅安卓 App 生效） ---------- */
  function bindUpdateCard() {
    const verEl = root.querySelector('#myVer');
    const upMsg = root.querySelector('#myUpdateMsg');
    const checkBtn = root.querySelector('#myCheckUpdate');
    const doBtn = root.querySelector('#myDoUpdate');
    if (!verEl || !checkBtn) return;
    let latestAssetUrl = '';

    (async () => {
      try {
        const r = await fetch(API + '/api/app/version', { headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error('web');
        const j = await r.json();
        if (!j || j.ok !== true) throw new Error('web');
        verEl.textContent = `App 版本 v${j.versionName}（${j.versionCode}）`;
      } catch (err) {
        verEl.textContent = '网页版（浏览器打开）';
        checkBtn.disabled = true;
        checkBtn.title = '自动升级只在安卓 App 里可用';
        upMsg.innerHTML = '提示：安卓 App 里这里会显示版本号并一键检查/下载/安装新版本。手机还没装 App？<a class="lib-src" href="https://cdn.jsdelivr.net/gh/kill4w/fretlab@main/apk/FretLab.apk" download>直接下载 FretLab.apk（约 16MB）</a>，下载完点开安装即可（连不上可试 <a class="lib-src" href="https://github.com/kill4w/fretlab/releases/latest" target="_blank" rel="noopener noreferrer">GitHub Release</a>）。';
      }
    })();

    checkBtn.addEventListener('click', async () => {
      upMsg.textContent = '正在检查 GitHub 最新 Release…';
      checkBtn.disabled = true;
      doBtn.hidden = true;
      try {
        const r = await fetch(API + '/api/app/update-check', { headers: { Accept: 'application/json' } });
        let j = null;
        try { j = await r.json(); } catch (err) { /* ignore */ }
        if (!r.ok || !j || j.ok !== true) throw new Error((j && (j.message || j.error)) || ('HTTP ' + r.status));
        if (!j.hasUpdate) {
          upMsg.textContent = `已是最新版本（v${j.currentVersion}）。` + (j.note ? ' ' + j.note : '');
          return;
        }
        latestAssetUrl = j.apkUrl || '';
        upMsg.innerHTML = '发现新版本 ' + esc(j.latestVersion || '') + '（当前 v' + esc(j.currentVersion || '') + '）' +
          (j.note ? '<br><span class="hint">' + esc(j.note) + '</span>' : '') +
          (j.notes ? '<pre class="update-pre">' + esc(j.notes) + '</pre>' : '');
        doBtn.hidden = !latestAssetUrl;
        doBtn.disabled = false;
      } catch (err) {
        upMsg.textContent = '检查更新失败：' + (err && err.message ? err.message : err);
      } finally {
        checkBtn.disabled = false;
      }
    });

    doBtn.addEventListener('click', async () => {
      if (!latestAssetUrl) return;
      doBtn.disabled = true;
      upMsg.textContent = '正在下载新版 APK…';
      try {
        const r = await fetch(API + '/api/app/update-download?url=' + encodeURIComponent(latestAssetUrl));
        let j = null;
        try { j = await r.json(); } catch (err) { /* ignore */ }
        if (!r.ok || !j || j.ok !== true) throw new Error((j && (j.message || j.error)) || ('HTTP ' + r.status));
        upMsg.textContent = '下载完成，已调起系统安装器：按提示点“安装”即可（如提示允许安装未知应用，请允许本应用）。';
      } catch (err) {
        upMsg.textContent = '下载失败：' + (err && err.message ? err.message : err);
        doBtn.disabled = false;
      }
    });
  }

  function libItemHTML(it) {
    const typeLabel = it.type === 'images' ? '图片谱' : it.type === 'dictation' ? '听写草稿' : it.type === 'file' ? (it.kind === 'pdf' ? 'PDF 谱' : it.kind === 'img' ? '乐谱图片' : '导入谱文件') : '文本谱';
    let content = '';
    if (it.type === 'file') {
      content = `<div class="toolbar"><button class="btn btn-accent btn-sm" type="button" data-open-file="${esc(it.fileId)}">打开看谱 / 播放 →</button></div>
        <p class="hint">文件存在本机（IndexedDB）里，点按钮会跳到“曲库”的谱面查看器打开。</p>`;
    } else if (it.type === 'images') {
      const imgs = Array.isArray(it.images) ? it.images : [];
      content = `<div class="toolbar"><button class="btn btn-sm" type="button" data-pdf-images="${esc(it.id)}">存为 PDF</button></div>
        <div class="fd-images">${imgs.map((u, i) => `<img loading="lazy" class="tab-img" alt="谱图 ${i + 1}" src="${API}/api/image?url=${encodeURIComponent(u)}">`).join('')}</div>`;
    } else if (it.type === 'dictation') {
      const evs = Array.isArray(it.events) ? it.events : [];
      content = `<div class="toolbar"><button class="btn btn-accent btn-sm" type="button" data-draft-score="${esc(it.id)}">看六线谱 →</button></div>
        <ol class="draft-list">${evs.map((e) => `<li class="draft-item"><span class="draft-time">${fmtTimeMs(e.t || 0)}</span><span class="draft-note">${STRING_LABELS[e.string] || '?'} ${e.fret} 品 → <b>${esc(e.name || '')}</b></span></li>`).join('')}</ol>`;
    } else {
      content = `<div class="toolbar"><button class="btn btn-sm" type="button" data-pdf-text="${esc(it.id)}">存为 PDF</button></div>
        <pre class="tab-pre" tabindex="0">${esc(it.text || '')}</pre>`;
    }
    const metaBits = [it.source, it.bpm ? it.bpm + ' BPM' : '', dateStr(it.createdAt)].filter(Boolean).join(' · ');
    const srcLink = it.url ? ` <a class="lib-src" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">原页面 ↗</a>` : '';
    return `<div class="lib-item" data-id="${esc(it.id)}">
      <div class="lib-head">
        <span class="lib-type">${typeLabel}</span>
        <div class="lib-main">
          <strong>${esc(it.title || '未命名')}</strong>
          <span class="lib-meta">${esc(metaBits)}</span>
        </div>
        <button class="btn btn-sm" type="button" data-act="toggle">查看</button>
        <button class="btn btn-sm btn-danger" type="button" data-act="del">删除</button>
      </div>
      <div class="lib-body" hidden>${content}${srcLink}</div>
    </div>`;
  }

  render();
  return { dispose() {} };
}

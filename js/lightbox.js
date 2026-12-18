// 全屏看图（谱图）：点击放大、缩放/翻页、长按或点“保存图片”存到手机相册/下载
let overlay = null;
let state = { images: [], idx: 0, zoom: 1, fitW: 320 };

function remoteOf(src) {
  try {
    const u = new URL(src, location.href);
    const inner = u.searchParams.get('url');
    if (inner && /^https?:\/\//i.test(inner)) return inner;
    return u.href;
  } catch (err) {
    return src;
  }
}

export function saveImage(src) {
  if (!src) return;
  const remote = remoteOf(src);
  if (window.FretLabNative && typeof window.FretLabNative.saveImage === 'function' && /^https?:\/\//i.test(remote)) {
    try {
      window.FretLabNative.saveImage(remote);
      return;
    } catch (err) { /* 退回浏览器下载 */ }
  }
  const a = document.createElement('a');
  a.href = src;
  a.download = 'FretLab_tab_' + Date.now() + (/\.png(\?|$)/i.test(src) ? '.png' : '.jpg');
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function flashTip(text) {
  if (!overlay) return;
  const tip = overlay.querySelector('#lbTip');
  if (!tip) return;
  tip.textContent = text;
  clearTimeout(flashTip.t);
  flashTip.t = setTimeout(() => { tip.textContent = '双击放大/还原 · 长按图片保存'; }, 1800);
}

function setZoom(z) {
  state.zoom = Math.max(1, Math.min(4, z));
  applyZoom();
}

function applyZoom() {
  const img = overlay.querySelector('#lbImg');
  if (!img) return;
  img.style.width = Math.round(state.fitW * state.zoom) + 'px';
  img.style.maxWidth = 'none';
  img.style.height = 'auto';
}

function show(i) {
  const n = state.images.length;
  if (!n) return;
  state.idx = ((i % n) + n) % n;
  const img = overlay.querySelector('#lbImg');
  const stage = overlay.querySelector('#lbStage');
  img.src = state.images[state.idx];
  state.zoom = 1;
  const availW = Math.max(120, (stage.clientWidth || window.innerWidth) - 16);
  const availH = Math.max(160, (stage.clientHeight || window.innerHeight - 120) - 12);
  state.fitW = Math.min(availW, 1400);
  img.onload = () => {
    if (state.images[state.idx] !== img.src) return; // 已翻到别的图
    const ratio = img.naturalHeight / Math.max(1, img.naturalWidth);
    state.fitW = Math.max(80, Math.min(availW, availH / Math.max(0.01, ratio), img.naturalWidth || availW));
    applyZoom();
  };
  img.style.width = state.fitW + 'px';
  overlay.querySelector('#lbCount').textContent = n > 1 ? `${state.idx + 1} / ${n}` : '';
  overlay.querySelector('.lb-prev').style.visibility = n > 1 ? 'visible' : 'hidden';
  overlay.querySelector('.lb-next').style.visibility = n > 1 ? 'visible' : 'hidden';
}

function ensureOverlay() {
  if (overlay) return overlay;
  overlay = document.createElement('div');
  overlay.className = 'lightbox';
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '谱图查看');
  overlay.innerHTML = `
    <div class="lb-bar">
      <span class="lb-count" id="lbCount"></span>
      <span class="lb-tip" id="lbTip">双击放大/还原 · 长按图片保存</span>
      <button class="btn btn-sm" type="button" data-lb="zoomout" aria-label="缩小">−</button>
      <button class="btn btn-sm" type="button" data-lb="zoomin" aria-label="放大">＋</button>
      <button class="btn btn-sm btn-accent" type="button" data-lb="save">保存图片</button>
      <button class="btn btn-sm" type="button" data-lb="close">关闭</button>
    </div>
    <div class="lb-stage" id="lbStage">
      <button class="lb-nav lb-prev" type="button" data-lb="prev" aria-label="上一张">‹</button>
      <img class="lb-img" id="lbImg" alt="谱图">
      <button class="lb-nav lb-next" type="button" data-lb="next" aria-label="下一张">›</button>
    </div>
  `;
  document.body.appendChild(overlay);
  const img = overlay.querySelector('#lbImg');
  const stage = overlay.querySelector('#lbStage');

  overlay.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lb]');
    if (!b) {
      if (e.target === overlay || e.target === stage) closeLightbox();
      return;
    }
    const act = b.dataset.lb;
    if (act === 'close') closeLightbox();
    else if (act === 'zoomin') setZoom(state.zoom * 1.35);
    else if (act === 'zoomout') setZoom(state.zoom / 1.35);
    else if (act === 'save') { saveImage(state.images[state.idx]); flashTip('已开始保存到手机“下载”文件夹…'); }
    else if (act === 'prev') show(state.idx - 1);
    else if (act === 'next') show(state.idx + 1);
  });

  // 双击放大 / 还原
  let lastTap = 0;
  img.addEventListener('click', (e) => {
    e.stopPropagation();
    const now = Date.now();
    if (now - lastTap < 320) {
      setZoom(state.zoom > 1.4 ? 1 : 2.2);
      lastTap = 0;
    } else {
      lastTap = now;
    }
  });

  // 长按保存（触摸 / 鼠标）
  let pressTimer = 0;
  const startPress = () => {
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      saveImage(state.images[state.idx]);
      flashTip('已触发保存图片…');
    }, 600);
  };
  const cancelPress = () => clearTimeout(pressTimer);
  img.addEventListener('touchstart', startPress, { passive: true });
  img.addEventListener('touchend', cancelPress);
  img.addEventListener('touchmove', cancelPress);
  img.addEventListener('mousedown', startPress);
  img.addEventListener('mouseup', cancelPress);
  img.addEventListener('mouseleave', cancelPress);
  img.addEventListener('contextmenu', (e) => e.preventDefault());

  stage.addEventListener('wheel', (e) => {
    if (overlay.hidden) return;
    e.preventDefault();
    setZoom(state.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
  }, { passive: false });

  document.addEventListener('keydown', (e) => {
    if (!overlay || overlay.hidden) return;
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft') show(state.idx - 1);
    else if (e.key === 'ArrowRight') show(state.idx + 1);
  });
  return overlay;
}

export function openLightbox(images, index = 0) {
  ensureOverlay();
  state.images = (images || []).slice();
  state.idx = index;
  overlay.hidden = false;
  document.body.classList.add('lb-open');
  requestAnimationFrame(() => show(index));
}

export function closeLightbox() {
  if (!overlay) return;
  overlay.hidden = true;
  document.body.classList.remove('lb-open');
}

export function initLightbox() {
  ensureOverlay();
  document.addEventListener('click', (e) => {
    const img = e.target.closest ? e.target.closest('img.tab-img') : null;
    if (!img) return;
    if (overlay && !overlay.hidden) return;
    const box = img.closest('.fd-images, .lib-body') || document;
    const imgs = Array.from(box.querySelectorAll('img.tab-img'));
    const idx = Math.max(0, imgs.indexOf(img));
    openLightbox(imgs.map((x) => x.src), idx);
  });
}

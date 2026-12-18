// 应用入口：导航 + 视图切换 + 全局提示
import * as store from './store.js';
import * as practice from './views/practice.js';
import * as drills from './views/drills.js';
import * as scores from './views/scores.js';
import * as jam from './views/jam.js';
import * as studio from './views/studio.js';
import * as finder from './views/finder.js';
import * as lessons from './views/lessons.js';
import * as mine from './views/mine.js';
import { initLightbox } from './lightbox.js';

const VIEWS = {
  practice: { label: '练习台', mod: practice },
  drills: { label: '跟弹练习', mod: drills },
  scores: { label: '曲库', mod: scores },
  jam: { label: 'Jam 伴奏', mod: jam },
  studio: { label: '扒歌室', mod: studio },
  finder: { label: '找谱', mod: finder },
  lessons: { label: '课程', mod: lessons },
  mine: { label: '我的', mod: mine },
};

const viewEl = document.getElementById('view');
const toastEl = document.getElementById('toast');
let current = null;
let toastTimer = 0;

const app = {
  focus: null,
  navigate(id, params) {
    if (!VIEWS[id]) id = 'practice';
    app.focus = params || null;
    if (parseHash() === id) show(id);
    else location.hash = '#/' + id;
  },
  toast(text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-show'), 2200);
  },
};

function parseHash() {
  const m = location.hash.match(/^#\/?([a-z]+)/);
  return m && VIEWS[m[1]] ? m[1] : 'practice';
}

function show(id) {
  if (current && typeof current.dispose === 'function') {
    try { current.dispose(); } catch (err) { /* ignore */ }
  }
  current = null;
  document.querySelectorAll('.nav-link').forEach((a) => {
    const active = a.dataset.view === id;
    a.classList.toggle('is-active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = `${VIEWS[id].label} · 电吉他练习台`;
  try {
    current = VIEWS[id].mod.mount(viewEl, app) || null;
  } catch (err) {
    console.error(err);
    viewEl.innerHTML = `<div class="card"><h3>这个页面加载出错了</h3><p class="hint hint--error">${String(err && err.message ? err.message : err)}</p></div>`;
  }
  app.focus = null;
  window.scrollTo({ top: 0 });
}

document.querySelectorAll('.nav-link').forEach((a) => {
  a.addEventListener('click', (e) => {
    e.preventDefault();
    app.navigate(a.dataset.view, null);
  });
});

window.addEventListener('hashchange', () => show(parseHash()));
window.addEventListener('beforeunload', () => store.flushPractice());
setInterval(() => store.flushPractice(), 20000);
document.addEventListener('visibilitychange', () => { if (document.hidden) store.flushPractice(); });

initLightbox();
show(parseHash());

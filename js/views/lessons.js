// 课程：两套内容 —— 实操衔接课（18 节） + 乐理课堂（3 阶段 12 课，带小测）
import { LESSONS } from '../data.js';
import { THEORY_LESSONS, THEORY_STAGES } from '../theoryData.js';
import * as store from '../store.js';
import { esc } from '../util.js';

export function mount(root, app) {
  const state = {
    tab: (app.focus && app.focus.tab === 'theory') ? 'theory' : (store.getSettings().learnTab === 'theory' && !(app.focus && app.focus.tab === 'practical') ? 'theory' : 'practical'),
  };

  root.innerHTML = `
    <div class="view-head">
      <div>
        <p class="eyebrow">LESSONS</p>
        <h2>课程</h2>
        <p class="view-sub">两套内容：<b>实操衔接课</b> 18 节（护弦、强力和弦、推弦、扒歌、录音自查……每节都能跳到对应工具）；<b>乐理课堂</b> 12 课，从“认识音符”一路到“即兴与扒歌”，每课配小测。</p>
      </div>
    </div>
    <div class="seg-tabs" id="lsTabs">
      <button type="button" class="seg-btn" data-tab="practical">实操衔接课</button>
      <button type="button" class="seg-btn" data-tab="theory">乐理课堂</button>
    </div>
    <div id="lsBody"></div>
  `;

  const lsTabs = root.querySelector('#lsTabs');
  const lsBody = root.querySelector('#lsBody');

  function theoryDone() {
    return store.getSettings().theoryDone || {};
  }

  function renderTabs() {
    lsTabs.querySelectorAll('.seg-btn').forEach((b) => {
      const active = b.dataset.tab === state.tab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
  }

  function actionAttrs(a) {
    return `data-view="${esc(a.view)}" data-tool="${esc(a.tool || '')}" data-drill="${esc(a.drill || '')}" data-score-id="${esc(a.scoreId || '')}"`;
  }

  function renderPractical() {
    lsBody.innerHTML = `
      <div class="lesson-grid">
        ${LESSONS.map((l, i) => `
          <details class="card lesson-card"${i === 0 ? ' open' : ''}>
            <summary>
              <div class="lesson-top">
                <h3>${esc(l.title)}</h3>
                <span class="lesson-min">${l.minutes} 分钟</span>
              </div>
              <p class="lesson-sub">${esc(l.summary)}</p>
            </summary>
            <div class="lesson-body">
              <ul>
                ${l.points.map((p) => `<li>${esc(p)}</li>`).join('')}
              </ul>
              <button class="btn btn-accent btn-sm lesson-go" type="button" ${actionAttrs(l.action)}>${esc(l.action.label)} →</button>
            </div>
          </details>
        `).join('')}
      </div>
    `;
  }

  function renderTheory() {
    const done = theoryDone();
    const total = THEORY_LESSONS.length;
    const doneCount = THEORY_LESSONS.filter((l) => done[l.id]).length;
    lsBody.innerHTML = `
      <div class="theory-progress card">
        <span class="ver-chip">已掌握 ${doneCount} / ${total} 课</span>
        <div class="theory-bar"><i style="width:${Math.round((doneCount / total) * 100)}%"></i></div>
        <span class="hint" style="margin:0">每课读完点小测，两道都答对自动标记“已掌握”。顺序按 1→2→3 阶段来最顺。</span>
      </div>
      ${THEORY_STAGES.map((st) => {
        const list = THEORY_LESSONS.filter((l) => l.stage === st.id);
        const stDone = list.filter((l) => done[l.id]).length;
        return `
          <section class="theory-stage">
            <div class="theory-stage-head">
              <h3>${esc(st.name)}</h3>
              <span class="theory-stage-prog" data-stage-prog="${st.id}">${stDone} / ${list.length}</span>
            </div>
            <div class="lesson-grid">
              ${list.map((l) => `
                <details class="card lesson-card theory-card" data-lesson="${l.id}">
                  <summary>
                    <div class="lesson-top">
                      <h3>${esc(l.title)}</h3>
                      <span class="lesson-min">${l.minutes} 分钟</span>
                    </div>
                    <p class="lesson-sub">${esc(l.summary)}</p>
                    <span class="theory-done-tag" ${done[l.id] ? '' : 'hidden'}>✓ 已掌握</span>
                  </summary>
                  <div class="lesson-body">
                    <ul>${l.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
                    <div class="quiz-block">
                      ${l.quiz.map((qz, qi) => `
                        <div class="quiz-q" data-qi="${qi}">
                          <p class="quiz-q-title">小测 ${qi + 1}/${l.quiz.length}：${esc(qz.q)}</p>
                          <div class="quiz-opts">
                            ${qz.options.map((o, oi) => `<button type="button" class="quiz-opt" data-opt="${oi}">${esc(o)}</button>`).join('')}
                          </div>
                          <p class="quiz-explain" hidden>${esc(qz.explain)}</p>
                        </div>
                      `).join('')}
                    </div>
                    ${l.action ? `<button class="btn btn-accent btn-sm lesson-go" type="button" ${actionAttrs(l.action)}>${esc(l.action.label)} →</button>` : ''}
                  </div>
                </details>
              `).join('')}
            </div>
          </section>
        `;
      }).join('')}
    `;
  }

  function render() {
    renderTabs();
    if (state.tab === 'theory') renderTheory();
    else renderPractical();
  }

  lsTabs.addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn');
    if (!b || b.dataset.tab === state.tab) return;
    state.tab = b.dataset.tab;
    store.setSettings({ learnTab: state.tab });
    render();
  });

  lsBody.addEventListener('click', (e) => {
    const go = e.target.closest('.lesson-go');
    if (go) {
      const params = {};
      if (go.dataset.tool) params.tool = go.dataset.tool;
      if (go.dataset.drill) params.drill = go.dataset.drill;
      if (go.dataset.scoreId) params.scoreId = go.dataset.scoreId;
      app.navigate(go.dataset.view, Object.keys(params).length ? params : null);
      return;
    }
    const opt = e.target.closest('.quiz-opt');
    if (!opt) return;
    const qEl = opt.closest('.quiz-q');
    const card = opt.closest('.theory-card');
    if (!qEl || !card) return;
    const lessonId = card.dataset.lesson;
    const lesson = THEORY_LESSONS.find((l) => l.id === lessonId);
    if (!lesson) return;
    const qi = Number(qEl.dataset.qi);
    const qz = lesson.quiz[qi];
    if (opt.disabled) return;
    const chosen = Number(opt.dataset.opt);
    const explainEl = qEl.querySelector('.quiz-explain');
    if (chosen === qz.a) {
      opt.classList.add('is-correct');
      qEl.querySelectorAll('.quiz-opt').forEach((b) => { b.disabled = true; });
      explainEl.hidden = false;
      // 检查是否全部答对
      const allOk = Array.from(card.querySelectorAll('.quiz-q')).every((q) => q.querySelector('.quiz-opt.is-correct'));
      if (allOk) {
        const done = { ...(theoryDone()), [lessonId]: true };
        store.setSettings({ theoryDone: done });
        const tag = card.querySelector('.theory-done-tag');
        if (tag) tag.hidden = false;
        // 更新进度
        const doneCount = THEORY_LESSONS.filter((l) => done[l.id]).length;
        const chip = lsBody.querySelector('.ver-chip');
        if (chip) chip.textContent = `已掌握 ${doneCount} / ${THEORY_LESSONS.length} 课`;
        const bar = lsBody.querySelector('.theory-bar i');
        if (bar) bar.style.width = Math.round((doneCount / THEORY_LESSONS.length) * 100) + '%';
        const stProg = lsBody.querySelector(`[data-stage-prog="${lesson.stage}"]`);
        if (stProg) {
          const list = THEORY_LESSONS.filter((l) => l.stage === lesson.stage);
          stProg.textContent = `${list.filter((l) => done[l.id]).length} / ${list.length}`;
        }
      }
    } else {
      opt.classList.add('is-wrong');
      opt.disabled = true;
    }
  });

  render();

  return { dispose() {} };
}

// 衔接课：给“有点基础但不多”的 8 节小课
import { LESSONS } from '../data.js';
import { esc } from '../util.js';

export function mount(root, app) {
  root.innerHTML = `
    <div class="view-head">
      <div>
        <p class="eyebrow">LESSONS</p>
        <h2>衔接课</h2>
        <p class="view-sub">8 节短课，每节 2~4 分钟看完就能去练。内容按“有点基础但不多”写的：音准、护弦、强力和弦、五声、推弦、节奏、和弦、扒歌。</p>
      </div>
    </div>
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
            <button class="btn btn-accent btn-sm lesson-go" type="button"
              data-view="${esc(l.action.view)}"
              data-tool="${esc(l.action.tool || '')}"
              data-drill="${esc(l.action.drill || '')}"
              data-score-id="${esc(l.action.scoreId || '')}">${esc(l.action.label)} →</button>
          </div>
        </details>
      `).join('')}
    </div>
  `;

  root.querySelectorAll('.lesson-go').forEach((btn) => {
    btn.addEventListener('click', () => {
      const params = {};
      if (btn.dataset.tool) params.tool = btn.dataset.tool;
      if (btn.dataset.drill) params.drill = btn.dataset.drill;
      if (btn.dataset.scoreId) params.scoreId = btn.dataset.scoreId;
      app.navigate(btn.dataset.view, Object.keys(params).length ? params : null);
    });
  });

  return { dispose() {} };
}

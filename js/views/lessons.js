// 课程：两套内容 —— 实操衔接课（18 节） + 乐理课堂（3 阶段 12 课，带小测） + 练耳·音名听辨
import { LESSONS, SKILL_LESSONS } from '../data.js';
import { THEORY_LESSONS, THEORY_STAGES } from '../theoryData.js';
import { pluck, resumeAudio } from '../audio.js';
import * as store from '../store.js';
import { esc } from '../util.js';

const EAR_LETTERS = [
  { pc: 0, letter: 'C', sol: 'Do' },
  { pc: 2, letter: 'D', sol: 'Re' },
  { pc: 4, letter: 'E', sol: 'Mi' },
  { pc: 5, letter: 'F', sol: 'Fa' },
  { pc: 7, letter: 'G', sol: 'Sol' },
  { pc: 9, letter: 'A', sol: 'La' },
  { pc: 11, letter: 'B', sol: 'Si' },
];
const EAR_RANGES = {
  low: { min: 40, max: 60, label: '低音区（E2–C4）' },
  mid: { min: 52, max: 76, label: '中音区（E3–E5）' },
  high: { min: 64, max: 86, label: '高音区（E4–D6）' },
};
const EAR_OPEN = [40, 45, 50, 55, 59, 64];
const EAR_STRING_NAMES = ['6弦', '5弦', '4弦', '3弦', '2弦', '1弦'];

function earNoteName(midi, mode) {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const item = EAR_LETTERS.find((x) => x.pc === pc);
  const octave = Math.floor(Math.round(midi) / 12) - 1;
  if (!item) return `#${octave}`;
  return mode === 'solfege' ? `${item.sol}（${item.letter}${octave}）` : `${item.letter}${octave}（${item.sol}）`;
}

function earPositions(midi) {
  const out = [];
  for (let s = 5; s >= 0; s--) {
    const f = midi - EAR_OPEN[s];
    if (f >= 0 && f <= 12) out.push(`${EAR_STRING_NAMES[s]} ${f} 品`);
    if (out.length >= 2) break;
  }
  return out.join(' / ') || '超出开放把位';
}

export function mount(root, app) {
  const initTab = (app.focus && app.focus.tab) || store.getSettings().learnTab || 'practical';
  const state = {
    tab: ['theory', 'ear', 'skills'].includes(initTab) ? initTab : 'practical',
  };
  const ear = {
    cur: null,
    phase: 'idle', // idle | asking | answered
    total: 0,
    ok: 0,
    streak: 0,
    best: Number(store.getSettings().earBest) || 0,
    range: 'mid',
    mode: 'name',
  };

  root.innerHTML = `
    <div class="view-head">
      <div>
        <p class="eyebrow">LESSONS</p>
        <h2>课程</h2>
        <p class="view-sub">四块内容：<b>实操衔接课</b> 18 节；<b>电吉他技巧篇</b> 12 节（闷音→击勾弦→滑弦→推弦→揉弦→节奏与经典 Riff，每节直达跟弹练习或曲谱）；<b>乐理课堂</b> 12 课（每课配小测）；<b>练耳 · 音名听辨</b>——随机弹一个音，练到能直接说出它是 C/D/E 哪个音。</p>
      </div>
    </div>
    <div class="seg-tabs" id="lsTabs">
      <button type="button" class="seg-btn" data-tab="practical">实操衔接课</button>
      <button type="button" class="seg-btn" data-tab="skills">电吉他技巧篇</button>
      <button type="button" class="seg-btn" data-tab="theory">乐理课堂</button>
      <button type="button" class="seg-btn" data-tab="ear">练耳 · 音名听辨</button>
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

  /* ---------- 练耳 · 音名听辨 ---------- */
  function earStatText() {
    const rate = ear.total ? Math.round((ear.ok / ear.total) * 100) : 0;
    return `正确 ${ear.ok} / ${ear.total}${ear.total ? `（${rate}%）` : ''} · 连对 ${ear.streak} · 最佳连对 ${ear.best}`;
  }

  function renderEarOptions() {
    const wrap = lsBody.querySelector('#lsEarOpts');
    if (!wrap) return;
    wrap.innerHTML = EAR_LETTERS.map((x) => `<button type="button" class="ear-opt" data-pc="${x.pc}" data-letter="${x.letter}">
        <b>${ear.mode === 'solfege' ? esc(x.sol) : esc(x.letter)}</b>
        <span>${ear.mode === 'solfege' ? x.letter : esc(x.sol)}</span>
      </button>`).join('');
  }

  function earUpdateUi() {
    const statEl = lsBody.querySelector('#lsEarStat');
    if (statEl) statEl.textContent = earStatText();
    const playBtn = lsBody.querySelector('#lsEarPlay');
    if (playBtn) {
      if (ear.phase === 'answered') playBtn.textContent = '下一题 ▶';
      else if (ear.phase === 'asking') playBtn.textContent = '▶ 再听一遍';
      else playBtn.textContent = '▶ 播放题目';
    }
  }

  function earNewQuestion(autoPlay) {
    const prevPc = ear.cur ? ((ear.cur.midi % 12) + 12) % 12 : -1;
    const rg = EAR_RANGES[ear.range] || EAR_RANGES.mid;
    const pool = [];
    for (let m = rg.min; m <= rg.max; m++) {
      const pc = ((m % 12) + 12) % 12;
      if (EAR_LETTERS.some((x) => x.pc === pc)) pool.push(m);
    }
    let midi = pool[Math.floor(Math.random() * pool.length)];
    // 尽量换一个音名（不总是同一个唱名），同一音名换八度不影响难度
    let guard = 0;
    while (pool.length > 1 && ((midi % 12) + 12) % 12 === prevPc && guard++ < 10) midi = pool[Math.floor(Math.random() * pool.length)];
    ear.cur = { midi };
    ear.phase = 'asking';
    const wrap = lsBody.querySelector('#lsEarOpts');
    if (wrap) wrap.querySelectorAll('.ear-opt').forEach((b) => { b.disabled = false; b.classList.remove('is-correct', 'is-wrong'); });
    const fb = lsBody.querySelector('#lsEarFb');
    if (fb) { fb.textContent = '已弹出一个音：它是 C/D/E/F/G/A/B 里的哪一个？（听不出就点“再听一遍”）'; fb.className = 'ear-feedback'; }
    earUpdateUi();
    if (autoPlay) {
      resumeAudio();
      pluck(ear.cur.midi, { gain: 0.92 });
    }
  }

  function renderEar() {
    lsBody.innerHTML = `
      <div class="card ear-card">
        <div class="toolbar">
          <label class="field">音域
            <select id="lsEarRange" class="text-input">
              ${Object.entries(EAR_RANGES).map(([k, v]) => `<option value="${k}"${k === ear.range ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}
            </select>
          </label>
          <label class="field">答题显示
            <select id="lsEarMode" class="text-input">
              <option value="name"${ear.mode === 'name' ? ' selected' : ''}>音名 C D E F G A B</option>
              <option value="solfege"${ear.mode === 'solfege' ? ' selected' : ''}>唱名 Do Re Mi …</option>
            </select>
          </label>
          <span class="ver-chip" id="lsEarStat">${esc(earStatText())}</span>
        </div>
        <div class="ear-stage">
          <button class="btn btn-accent ear-play" id="lsEarPlay" type="button">${ear.phase === 'answered' ? '下一题 ▶' : ear.phase === 'asking' ? '▶ 再听一遍' : '▶ 播放题目'}</button>
          <span class="hint" id="lsEarTip">用法：点“播放题目”听一个随机吉他音，然后选出它的音名。先练到稳定 10 连对，再去“扒歌室”对真实歌曲用“识别当前位置的音”验证。</span>
        </div>
        <div class="ear-opts" id="lsEarOpts"></div>
        <p class="ear-feedback" id="lsEarFb">点“播放题目”开始：每次只弹一个音，不赶时间。</p>
      </div>
    `;
    ear.phase = 'idle';
    ear.cur = null;
    renderEarOptions();
  }

  function renderSkills() {
    lsBody.innerHTML = `
      <div class="card skill-intro">
        <p class="hint" style="margin:0">按“零基础电吉他技巧篇”的常见顺序整理：<b>五和弦/护弦 → 闷音 → 击弦勾弦 → 滑弦 → 推弦 → 揉弦 → 节奏与经典 Riff</b>。每节课点按钮可直接跳到跟弹练习或对应曲谱；文字为原创整理，参考公开教程（如 B 站“帅帅是把电吉他”技巧篇）的课程脉络。</p>
      </div>
      <div class="lesson-grid">
        ${SKILL_LESSONS.map((l, i) => `
          <details class="card lesson-card"${i === 0 ? ' open' : ''}>
            <summary>
              <div class="lesson-top">
                <h3>${esc(l.title)}</h3>
                <span class="lesson-min">${l.minutes} 分钟</span>
              </div>
              <p class="lesson-sub">${esc(l.summary)}</p>
            </summary>
            <div class="lesson-body">
              <ul>${l.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
              <button class="btn btn-accent btn-sm lesson-go" type="button" ${actionAttrs(l.action)}>${esc(l.action.label)} →</button>
            </div>
          </details>
        `).join('')}
      </div>
    `;
  }

  function render() {
    renderTabs();
    if (state.tab === 'theory') renderTheory();
    else if (state.tab === 'ear') renderEar();
    else if (state.tab === 'skills') renderSkills();
    else renderPractical();
  }

  lsTabs.addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn');
    if (!b || b.dataset.tab === state.tab) return;
    state.tab = b.dataset.tab;
    store.setSettings({ learnTab: state.tab });
    render();
  });

  lsBody.addEventListener('change', (e) => {
    if (e.target.id === 'lsEarRange') {
      ear.range = e.target.value;
      earNewQuestion(false);
      const fb = lsBody.querySelector('#lsEarFb');
      if (fb) fb.textContent = '音域已切换：点“听这道题”听新题。';
      const playBtn = lsBody.querySelector('#lsEarPlay');
      if (playBtn) playBtn.textContent = '▶ 听这道题';
      return;
    }
    if (e.target.id === 'lsEarMode') {
      ear.mode = e.target.value;
      renderEarOptions();
      if (ear.cur && ear.phase !== 'idle') {
        // 模式切换后保持当前题：重建选项并保留状态标签
        const wrap = lsBody.querySelector('#lsEarOpts');
        if (wrap && ear.phase === 'answered') {
          wrap.querySelectorAll('.ear-opt').forEach((b) => { b.disabled = true; if (Number(b.dataset.pc) === (((ear.cur.midi % 12) + 12) % 12)) b.classList.add('is-correct'); });
        }
      }
    }
  });

  lsBody.addEventListener('click', (e) => {
    if (e.target.closest('#lsEarPlay')) {
      resumeAudio();
      if (ear.phase === 'answered' || ear.phase === 'idle') {
        earNewQuestion(true);
      } else if (ear.cur) {
        pluck(ear.cur.midi, { gain: 0.92 });
      }
      return;
    }
    const earOpt = e.target.closest('.ear-opt');
    if (earOpt && ear.cur && ear.phase === 'asking') {
      const pc = Number(earOpt.dataset.pc);
      const correctPc = ((ear.cur.midi % 12) + 12) % 12;
      ear.phase = 'answered';
      ear.total++;
      const wrap = lsBody.querySelector('#lsEarOpts');
      if (wrap) wrap.querySelectorAll('.ear-opt').forEach((b) => {
        b.disabled = true;
        const bpc = Number(b.dataset.pc);
        if (bpc === correctPc) b.classList.add('is-correct');
        if (bpc === pc && pc !== correctPc) b.classList.add('is-wrong');
      });
      const fb = lsBody.querySelector('#lsEarFb');
      const ans = earNoteName(ear.cur.midi, ear.mode);
      if (pc === correctPc) {
        ear.ok++;
        ear.streak++;
        if (ear.streak > ear.best) {
          ear.best = ear.streak;
          store.setSettings({ earBest: ear.best });
        }
        if (fb) {
          fb.className = 'ear-feedback is-ok';
          fb.textContent = `✓ 对！这是 ${ans}（${earPositions(ear.cur.midi)}）。连对 ${ear.streak} 题${ear.streak >= 10 ? '，已经稳了，去真实歌曲上试试！' : ''}`;
        }
      } else {
        ear.streak = 0;
        const picked = EAR_LETTERS.find((x) => x.pc === pc);
        const pickedName = picked ? (ear.mode === 'solfege' ? picked.sol : picked.letter) : '?';
        if (fb) {
          fb.className = 'ear-feedback is-bad';
          fb.textContent = `✗ 这是 ${ans}，不是 ${pickedName}。常见位置：${earPositions(ear.cur.midi)}。再听一遍记住它的颜色，然后下一题。`;
        }
        pluck(ear.cur.midi, { gain: 0.92 });
      }
      earUpdateUi();
      return;
    }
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

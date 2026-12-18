// 本地存储：设置、谱库、练习记录（自用，全部存在浏览器 localStorage）
import { uid } from './util.js';

const KEY = 'fretlab-v1';

const DEFAULT_STATE = {
  settings: {
    scale: 'minorPent',
    root: 9,
    showNames: true,
    tuning: 'standard',
    metroBpm: 92,
    metroSig: 4,
    metroSub: 2,
    metroAccent: true,
    metroRamp: false,
  },
  library: [],
  logs: {},
  drills: {},
};

function cloneDefault() {
  return JSON.parse(JSON.stringify(DEFAULT_STATE));
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return cloneDefault();
    const d = JSON.parse(raw);
    const base = cloneDefault();
    return {
      settings: { ...base.settings, ...(d && d.settings ? d.settings : {}) },
      library: Array.isArray(d && d.library) ? d.library : [],
      logs: d && d.logs && typeof d.logs === 'object' ? d.logs : {},
      drills: d && d.drills && typeof d.drills === 'object' ? d.drills : {},
    };
  } catch (err) {
    return cloneDefault();
  }
}

let state = load();

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (err) { /* 隐私模式下静默失败 */ }
}

/* ---------- 设置 ---------- */
export function getSettings() {
  return state.settings;
}
export function setSettings(patch) {
  Object.assign(state.settings, patch);
  save();
}

/* ---------- 练习时长 ---------- */
export function dateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addPracticeSeconds(sec) {
  if (!(sec > 0)) return;
  const k = dateKey();
  state.logs[k] = Math.min(6 * 3600, (state.logs[k] || 0) + sec);
  save();
}

export function getTodaySeconds() {
  return Math.round(state.logs[dateKey()] || 0);
}

export function getTotalSeconds() {
  let sum = 0;
  for (const k of Object.keys(state.logs)) sum += state.logs[k] || 0;
  return Math.round(sum);
}

export function getLast7Days() {
  const out = [];
  const now = new Date();
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push({
      key: dateKey(d),
      label: i === 0 ? '今天' : '周' + weekdays[d.getDay()],
      seconds: Math.round(state.logs[dateKey(d)] || 0),
    });
  }
  return out;
}

export function getStreak() {
  let streak = 0;
  const now = new Date();
  for (let i = 0; i < 400; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const sec = state.logs[dateKey(d)] || 0;
    if (sec >= 60) streak++;
    else if (i === 0) continue; // 今天还没练够也不打断连续记录
    else break;
  }
  return streak;
}

// 练习计时凭条：组件开始时 startPractice(tag)，结束时 stopPractice(tag)，自动累计时长
const tickets = new Map();
export function startPractice(tag) {
  if (!tickets.has(tag)) tickets.set(tag, Date.now());
}
export function stopPractice(tag) {
  const t = tickets.get(tag);
  if (t) {
    tickets.delete(tag);
    addPracticeSeconds((Date.now() - t) / 1000);
  }
}
export function flushPractice() {
  const nowMs = Date.now();
  for (const [tag, t] of tickets) {
    addPracticeSeconds((nowMs - t) / 1000);
    tickets.set(tag, nowMs);
  }
}

/* ---------- 跟弹练习成绩 ---------- */
export function getDrillStat(id) {
  return state.drills[id] || null;
}
export function setDrillStat(id, patch) {
  state.drills[id] = { ...(state.drills[id] || {}), ...patch };
  save();
}

/* ---------- 谱库 ---------- */
export function getLibrary() {
  return state.library;
}
export function addLibraryItem(item) {
  const it = { id: uid(), createdAt: Date.now(), ...item };
  state.library.unshift(it);
  if (state.library.length > 200) state.library.length = 200;
  save();
  return it;
}
export function removeLibraryItem(id) {
  state.library = state.library.filter((x) => x.id !== id);
  save();
}

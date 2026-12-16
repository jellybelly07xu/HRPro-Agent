/* ── 基础工具：DOM、格式化、Toast、Modal、图表 ── */
import { decisionStatusLabel, relTime, riskLabel as riskText, ruleStatusLabel, t } from './i18n.js';
import { getPolicy, riskLevel } from './policy.js';
import { ensureECharts } from './assets.js';

export const h = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** 防止数据里的尖括号/引号破坏模板 */
export const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export const attr = (v) => esc(v).replace(/`/g, '&#96;');

export const fmt = {
  num(v, d = 0) {
    if (v === null || v === undefined || v === '') return '—';
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    return n.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: Math.max(d, 2) });
  },
  pct(v, d = 1) {
    if (v === null || v === undefined || v === '') return '—';
    return `${fmt.num(v, d)}%`;
  },
  money(v) {
    if (v === null || v === undefined || v === '') return '—';
    return `¥${fmt.num(v, 0)}`;
  },  date(v) {
    if (!v) return '—';
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return s;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  datetime(v) {
    if (!v) return '—';
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  },
  rel(v) {
    return relTime(v);
  },
};

export const TONE = { good: 'good', ok: 'ok', warn: 'warn', bad: 'bad', info: 'info' };

/* ── Toast ── */
export function toast(message, kind = 'ok', ms = 3200) {
  const root = $('#toast-root');
  if (!root) return;
  const el = h(`<div class="toast ${kind}">${esc(message)}</div>`);
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateX(12px)';
    el.style.transition = 'all .18s';
    setTimeout(() => el.remove(), 220);
  }, ms);
}

/* ── 加载遮罩 ── */
let loadDepth = 0;
let showTimer = null;
/**
 * 只有「耗时超过 160ms」的操作才显示遮罩，避免快速请求把界面闪来闪去；
 * 遮罩本身 pointer-events: none，不会挡住弹窗点击。
 */
export function loading(on) {
  loadDepth = Math.max(0, loadDepth + (on ? 1 : -1));
  const el = $('#loading');
  if (!el) return;
  if (loadDepth > 0) {
    if (!showTimer && el.hidden) {
      showTimer = setTimeout(() => {
        showTimer = null;
        if (loadDepth > 0) el.hidden = false;
      }, 160);
    }
  } else {
    if (showTimer) { clearTimeout(showTimer); showTimer = null; }
    el.hidden = true;
  }
}
window.__hrLoadingDepth = () => loadDepth;

/* ── Modal ── */
let modalStack = [];
export function openModal({ title, body, footer, wide = false, onMount, onClose }) {
  const root = $('#modal-root');
  const mask = h(`<div class="modal-mask"><div class="modal" style="${wide ? 'width:min(1080px,100%)' : ''}"></div></div>`);
  const modal = $('.modal', mask);
  modal.innerHTML = `
    <div class="modal-head">
      <h2>${esc(title)}</h2>
      <button class="close-x" data-close aria-label="关闭">×</button>
    </div>
    <div class="modal-body">${body}</div>
    ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
  `;
  root.appendChild(mask);
  const rec = { mask, onClose };
  modalStack.push(rec);

  const close = () => {
    if (!mask.isConnected) return;
    mask.remove();
    modalStack = modalStack.filter((m) => m !== rec);
    onClose?.();
  };
  mask.addEventListener('click', (e) => {
    if (e.target === mask || e.target.closest('[data-close]')) close();
  });
  const onKey = (e) => {
    if (e.key === 'Escape' && modalStack.at(-1) === rec) {
      document.removeEventListener('keydown', onKey);
      close();
    }
  };
  document.addEventListener('keydown', onKey);
  onMount?.(modal, close);
  return { modal, close };
}

export function confirmModal({ title, message, danger = false, okText = '确认' }) {
  return new Promise((resolve) => {
    let done = false;
    const { modal, close } = openModal({
      title,
      body: `<p style="margin:0 0 6px;color:var(--muted);font-size:13px">${esc(message)}</p>`,
      footer: `<button class="btn ghost" data-close>取消</button>
               <button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okText)}</button>`,
      onClose: () => { if (!done) resolve(false); },
    });
    $('[data-ok]', modal).addEventListener('click', () => { done = true; close(); resolve(true); });
  });
}

/* ── ECharts 生命周期管理（库按需加载，未就绪时自动排队） ── */
const charts = [];

function mountChart(el, option) {
  if (!el || !el.isConnected || typeof echarts === 'undefined') return null;
  // 同一容器重复 init 会泄漏 canvas，先回收旧的
  const old = charts.find((c) => c.getDom() === el);
  if (old) {
    try { old.dispose(); } catch { /* noop */ }
    charts.splice(charts.indexOf(old), 1);
  }
  const inst = echarts.init(el, null, { renderer: 'canvas' });
  inst.setOption(option);
  charts.push(inst);
  return inst;
}

export function initChart(el, option) {
  if (!el) return null;
  if (window.echarts) return mountChart(el, option);
  // 库还没到：等加载完再画（页面可能已切走，用 isConnected 判断）
  ensureECharts()
    .then(() => mountChart(el, option))
    .catch((err) => console.warn('[chart] ECharts 加载失败', err));
  return null;
}

export function disposeCharts() {
  while (charts.length) {
    const c = charts.pop();
    try { c.dispose(); } catch { /* noop */ }
  }
}
window.addEventListener('resize', () => charts.forEach((c) => c.resize()));

export const CHART_COLORS = {
  accent: '#2563eb',
  accent2: '#3b82f6',
  good: '#16a34a',
  warn: '#d97706',
  bad: '#dc2626',
  violet: '#7c3aed',
  grid: 'rgba(123, 144, 171, .28)',
  axis: '#5b7391',
  text: '#1f3b5c',
};

/** 统一坐标轴/提示样式，避免每个图表重复写 */
export function baseOption(extra = {}) {
  return {
    animationDuration: 480,
    textStyle: { color: CHART_COLORS.text, fontFamily: 'Segoe UI, PingFang SC, Microsoft YaHei, sans-serif' },
    tooltip: {
      backgroundColor: 'rgba(255, 255, 255, .97)',
      borderColor: '#d3e1f0',
      borderWidth: 1,
      textStyle: { color: '#152a42', fontSize: 12 },
      ...(extra.tooltip || {}),
    },
    grid: { left: 44, right: 18, top: 28, bottom: 30, ...(extra.grid || {}) },
    ...extra,
  };
}

export function axisX(data, extra = {}) {
  return {
    type: 'category',
    data,
    boundaryGap: extra.boundaryGap ?? true,
    axisLine: { lineStyle: { color: CHART_COLORS.grid } },
    axisTick: { show: false },
    axisLabel: { color: CHART_COLORS.axis, fontSize: 11 },
    ...extra,
  };
}

export function axisY(extra = {}) {
  return {
    type: 'value',
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: CHART_COLORS.grid, type: 'dashed' } },
    axisLabel: { color: CHART_COLORS.axis, fontSize: 11 },
    ...extra,
  };
}

/* ── 小组件 ── */
export const pill = (text, cls = 'neutral', dot = false) =>
  `<span class="pill ${cls}${dot ? ' dot' : ''}">${esc(text)}</span>`;

export const trendPill = (trend, delta) => {
  const key = `trend.${trend || 'unknown'}`;
  const cls = { up: 'good', down: 'bad', flat: 'ok', unknown: 'neutral' }[trend] || 'neutral';
  const icon = { up: '↗', down: '↘', flat: '→', unknown: '·' }[trend] || '·';
  const d = delta === undefined || delta === null || Number(delta) === 0
    ? ''
    : ` ${Number(delta) > 0 ? '+' : ''}${fmt.num(delta, 1)}`;
  return pill(`${icon} ${t(key)}${d}`, cls);
};

export const levelPill = (level) => ({
  high: pill(t('level.high'), 'good', true),
  medium: pill(t('level.medium'), 'ok', true),
  low: pill(t('level.low'), 'warn', true),
  block: pill(t('level.block'), 'bad', true),
}[level] || pill('—', 'neutral'));

export const statusPill = (status) => {
  const cls = { draft: 'neutral', in_review: 'warn', approved: 'good', rejected: 'bad', closed: 'info' }[status] || 'neutral';
  return pill(decisionStatusLabel(status), cls, true);
};

export const ruleStatusPill = (status) => {
  const cls = { active: 'good', draft: 'warn', archived: 'neutral' }[status] || 'neutral';
  return pill(ruleStatusLabel(status), cls, true);
};

/** 颜色分档来自服务端政策，界面不再写死 ±5 / ±10 */
export const scoreColor = (v, target = getPolicy().thresholds.kpi.good) => {
  const band = getPolicy().thresholds.kpi;
  if (v === null || v === undefined) return 'var(--muted-2)';
  if (v >= target + band.bandUp) return 'var(--accent)';
  if (v >= target) return 'var(--good)';
  if (v >= target - band.bandWarn) return 'var(--warn)';
  return 'var(--bad)';
};

export const riskPill = (v) => {
  const level = { high: 'bad', mid: 'warn', low: 'good' }[riskLevel(v)] || 'neutral';
  const word = riskText(v);
  return pill(`${word} ${v ?? 0}`, level, true);
};

/* ── 空状态 ── */
export const emptyState = (text, action = '') => `
  <div class="empty">
    <div style="font-size:26px;opacity:.35;margin-bottom:8px">◌</div>
    <div>${esc(text)}</div>
    ${action ? `<div style="margin-top:14px">${action}</div>` : ''}
  </div>`;

/**
 * 页面数据加载失败时的兜底：绝不停在「加载中…」。
 * 显示原因 + 重新加载按钮，用户能自己恢复。
 */
export function showLoadError(view, message = '') {
  if (!view) return;
  view.innerHTML = `
    <div class="card">
      <div class="empty">
        <div style="font-size:15px;font-weight:600;color:var(--bad)">${esc(t('common.loadFailed'))}</div>
        <div class="tiny muted" style="margin-top:8px;line-height:1.8">
          ${esc(message || t('err.network'))}<br/>
          ${esc(t('boot.retryHint') || '')}
        </div>
        <div style="margin-top:16px">
          <button class="btn primary" onclick="location.reload()">${esc(t('common.reload'))}</button>
        </div>
      </div>
    </div>`;
}

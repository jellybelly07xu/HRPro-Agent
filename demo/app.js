import { api, guard, getAccessKey, setAccessKey } from './lib/api.js';
import { disposeCharts, esc, h, toast } from './lib/ui.js';
import { applyStaticI18n, getLang, LANGUAGES, onLangChange, setLang, t } from './lib/i18n.js';
import { setOverview } from './lib/cache.js';
import { loadPolicy } from './lib/policy.js';
import { maybeOpenOnboarding } from './pages/onboarding.js';

/**
 * 页面按路由懒加载：首屏只需要 app.js + lib/，语言弹窗能更早出现。
 * 每个模块只会被请求一次（ES module 自带缓存）。
 */
const routes = {
  overview: { title: 'page.overview', sub: 'page.overview.sub', load: () => import('./pages/overview.js'), fn: 'renderOverview' },
  rules: { title: 'page.rules', sub: 'page.rules.sub', load: () => import('./pages/rules.js'), fn: 'renderRules' },
  employees: { title: 'page.employees', sub: 'page.employees.sub', load: () => import('./pages/employees.js'), fn: 'renderEmployees' },
  kpi: { title: 'page.kpi', sub: 'page.kpi.sub', load: () => import('./pages/kpi.js'), fn: 'renderKpi' },
  decisions: { title: 'page.decisions', sub: 'page.decisions.sub', load: () => import('./pages/decisions.js'), fn: 'renderDecisions' },
  assistant: { title: 'page.assistant', sub: 'page.assistant.sub', load: () => import('./pages/assistant.js'), fn: 'renderAssistant' },
  profile: { title: 'page.profile', sub: 'page.profile.sub', load: () => import('./pages/profile.js'), fn: 'renderProfile' },
  settings: { title: 'page.settings', sub: 'page.settings.sub', load: () => import('./pages/settings.js'), fn: 'renderSettings' },
};

export const state = {
  meta: null,
  settings: null,
  pending: 0,
};

export function navigate(hash) {
  if (location.hash === hash) renderPage();
  else location.hash = hash;
}

function currentKey() {
  const key = (location.hash.replace(/^#\/?/, '') || 'overview').split('?')[0];
  return routes[key] ? key : 'overview';
}

/** 给页面渲染加超时，避免任何一步卡住时界面永远停在「加载中…」 */
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}超时（${ms / 1000}s）`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function renderPage() {
  const key = currentKey();
  const route = routes[key];
  disposeCharts();

  document.querySelectorAll('#nav a').forEach((a) => {
    a.classList.toggle('active', a.dataset.route === key);
  });
  document.getElementById('page-title').textContent = t(route.title);
  const subEl = document.getElementById('page-sub');
  const subText = t(route.sub);
  subEl.textContent = subText === route.sub ? '' : subText;
  subEl.hidden = !subEl.textContent;
  document.getElementById('topbar-actions').innerHTML = '';
  const view = document.getElementById('view');
  view.innerHTML = `<div class="card"><div class="empty" data-i18n="common.loadingPage">${esc(t('common.loadingPage'))}</div></div>`;

  try {
    await withTimeout((async () => {
      const mod = await route.load();
      const render = mod[route.fn];
      if (typeof render !== 'function') throw new Error(`页面模块缺少导出 ${route.fn}`);
      await render(view, { navigate, state, refreshShell, rerender: renderPage });
    })(), 12000, '页面加载');
  } catch (err) {
    console.error(err);
    view.innerHTML = `<div class="card"><div class="empty">
      <div style="color:var(--bad);font-weight:600">${esc(t('common.loadFailed'))}</div>
      <div class="tiny muted" style="margin-top:6px">${esc(err.message)}</div>
      <div style="margin-top:14px"><button class="btn" onclick="location.reload()">${esc(t('common.reload'))}</button></div>
    </div></div>`;
  }
}

export async function refreshShell() {
  const [ov, meta] = await Promise.all([
    guard(api.overview(), '获取总览'),
    state.meta ? Promise.resolve(state.meta) : guard(api.meta(), '获取元数据'),
    loadPolicy(true),
  ]);
  if (meta) state.meta = meta;
  if (!ov) return;
  setOverview(ov);
  state.pending = ov.stats.pendingReviews;
  document.getElementById('brand-company').textContent = ov.company || t('app.subtitle');
  const badge = document.getElementById('nav-pending');
  badge.hidden = !ov.stats.pendingReviews;
  badge.textContent = ov.stats.pendingReviews;
  const llm = document.getElementById('llm-state');
  if (ov.llm?.configured) {
    llm.textContent = t('boot.llmReady', { model: ov.llm.model });
    llm.classList.remove('off');
  } else {
    llm.textContent = t('boot.ruleEngine');
    llm.classList.add('off');
  }
}

/* ── 语言切换 ── */

const LANG_SEEN_KEY = 'hrpro.langChosen';

function bindLanguagePicker() {
  const select = document.getElementById('lang-select');
  select.value = getLang();
  select.addEventListener('change', () => {
    setLang(select.value);
    localStorage.setItem(LANG_SEEN_KEY, '1');
    toast(t('common.saved'));
  });
}

/** 首次进入时让用户选语言（已选过则直接跳过） */
function maybeAskLanguage() {
  if (localStorage.getItem(LANG_SEEN_KEY)) return;
  const root = document.getElementById('modal-root');
  const mask = h(`<div class="modal-mask">
    <div class="modal" style="width:min(440px,100%)">
      <div class="modal-head"><h2>${esc(t('boot.langPromptTitle'))}</h2></div>
      <div class="modal-body">
        <div class="tiny muted" style="margin-bottom:6px">${esc(t('boot.langPromptDesc'))}</div>
        <div class="lang-choice">
          <button data-lang="zh-CN"><span class="lg-name">简体中文</span><span class="lg-sub">Chinese</span></button>
          <button data-lang="en-US"><span class="lg-name">English</span><span class="lg-sub">English</span></button>
        </div>
      </div>
    </div>
  </div>`);
  root.appendChild(mask);
  mask.querySelectorAll('[data-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setLang(btn.dataset.lang);
      localStorage.setItem(LANG_SEEN_KEY, '1');
      document.getElementById('lang-select').value = getLang();
      mask.remove();
    });
  });
}

window.addEventListener('hashchange', renderPage);

/* ── 分享访问密钥：其他电脑打开时输入一次，存本机浏览器 ── */

let keyGateOpen = false;

function showKeyGate(message = '') {
  if (keyGateOpen) return;
  keyGateOpen = true;
  const root = document.getElementById('modal-root');
  const mask = h(`<div class="modal-mask" id="key-gate">
    <div class="modal" style="width:min(440px,100%)">
      <div class="modal-head"><h2>${esc(t('key.title'))}</h2></div>
      <div class="modal-body">
        <div class="tiny muted" style="margin-bottom:10px">${esc(t('key.hint'))}</div>
        <div class="field">
          <label>${esc(t('key.label'))}</label>
          <input id="key-input" autocomplete="off" placeholder="${esc(t('key.placeholder'))}" />
        </div>
        ${message ? `<div class="tiny" style="color:var(--bad);margin-top:6px">${esc(message)}</div>` : ''}
        <div class="row" style="justify-content:flex-end;gap:8px;margin-top:16px">
          <button class="btn primary" id="key-submit">${esc(t('key.enter'))}</button>
        </div>
      </div>
    </div>
  </div>`);
  root.appendChild(mask);
  const input = mask.querySelector('#key-input');
  const submit = async () => {
    const key = input.value.trim();
    if (!key) { input.focus(); return; }
    try {
      const resp = await fetch('/api/auth', { headers: { 'x-hr-key': key } });
      const auth = await resp.json();
      if (!auth.authorized) {
        mask.querySelector('.field').insertAdjacentHTML('afterend', `<div class="tiny" style="color:var(--bad);margin-top:6px">${esc(t('key.wrong'))}</div>`);
        return;
      }
      setAccessKey(key);
      location.reload();
    } catch {
      input.focus();
    }
  };
  mask.querySelector('#key-submit').addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  input.focus();
}

window.addEventListener('hr-need-key', () => showKeyGate(t('key.expired')));

/** 启动前确认是否需要访问密钥；需要且未通过时显示输入框，不再继续加载数据 */
async function ensureAccess() {
  try {
    const resp = await fetch('/api/auth', {
      headers: getAccessKey() ? { 'x-hr-key': getAccessKey() } : {},
    });
    const auth = await resp.json();
    if (auth.required && !auth.authorized) {
      showKeyGate('');
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

onLangChange(async () => {
  await loadPolicy(true);
  applyStaticI18n();
  document.getElementById('lang-select').value = getLang();
  renderPage();
  refreshShell();
});

(async function boot() {
  // 脚本已经开始执行：关闭 index.html 里的兜底提示
  window.__hrBooted = true;
  try {
    applyStaticI18n();
    bindLanguagePicker();
    if (!(await ensureAccess())) return;
    maybeAskLanguage();
    await refreshShell();
    if (!location.hash) location.hash = '#/overview';
    await renderPage();
    // 首次使用：语言选完之后再弹配置向导，避免两个弹窗叠在一起
    await maybeOpenOnboarding({ navigate, state, refreshShell, rerender: renderPage });
  } catch (err) {
    console.error('[boot]', err);
  }
})();

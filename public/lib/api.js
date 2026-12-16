import { loading, toast } from './ui.js';
import { getLang, t, translateServerMessage } from './i18n.js';

const ACTOR = '林策（HRBP）';

/** 访问密钥由服务端分享时设置；本机访问会由服务端自动放行 */
export const getAccessKey = () => localStorage.getItem('hrpro.key') || '';
export const setAccessKey = (k) => localStorage.setItem('hrpro.key', String(k || '').trim());
export const clearAccessKey = () => localStorage.removeItem('hrpro.key');

async function request(method, path, body, opts = {}) {
  // GET 只渲染占位符，不显示全局遮罩；只有写操作/导入才提示忙碌
  const showBusy = opts.busy ?? method !== 'GET';
  if (showBusy) loading(true);
  try {
    const resp = await fetch(path, {
      method,
      headers: {
        'content-type': 'application/json',
        // header 只允许 ASCII，中文名用 URL 编码，服务端再解码
        'x-hr-actor': encodeURIComponent(ACTOR),
        'x-hr-lang': getLang(),
        ...(getAccessKey() ? { 'x-hr-key': getAccessKey() } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await resp.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    if (!resp.ok) {
      if (resp.status === 401 && data?.code === 'ACCESS_KEY_REQUIRED') {
        window.dispatchEvent(new CustomEvent('hr-need-key'));
      }
      const raw = data?.error || `HTTP ${resp.status}`;
      const err = new Error(translateServerMessage(raw));
      err.rawMessage = raw;
      err.details = data?.details;
      err.status = resp.status;
      err.code = data?.code;
      throw err;
    }
    return data;
  } catch (err) {
    if (!err.status) err.message = `${t('err.network')}：${err.message}`;
    throw err;
  } finally {
    if (showBusy) loading(false);
  }
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b ?? {}),
  put: (p, b) => request('PUT', p, b ?? {}),
  del: (p, b) => request('DELETE', p, b),

  overview: () => api.get('/api/overview'),
  meta: () => api.get('/api/meta'),
  settings: () => api.get('/api/settings'),
  saveSettings: (b) => api.put('/api/settings', b),

  employees: (params = {}) => api.get(`/api/employees?${new URLSearchParams(params)}`),
  employee: (id) => api.get(`/api/employees/${encodeURIComponent(id)}`),
  employeeRadar: (id) => api.get(`/api/employees/${encodeURIComponent(id)}/radar`),
  saveEmployee: (b, id) => (id ? api.put(`/api/employees/${id}`, b) : api.post('/api/employees', b)),
  deleteEmployee: (id) => api.del(`/api/employees/${id}`),

  kpi: () => api.get('/api/kpi'),
  addKpi: (b) => api.post('/api/kpi', b),
  deleteKpi: (id) => api.del(`/api/kpi/${id}`),

  rules: (params = {}) => api.get(`/api/rules?${new URLSearchParams(params)}`),
  rule: (id) => api.get(`/api/rules/${id}`),
  createRule: (b) => api.post('/api/rules', b),
  updateRule: (id, b) => api.put(`/api/rules/${id}`, b),
  deleteRule: (id, reason) => api.del(`/api/rules/${id}`, { reason }),
  publishRule: (id, reason) => api.post(`/api/rules/${id}/publish`, { reason }),
  archiveRule: (id, reason) => api.post(`/api/rules/${id}/archive`, { reason }),
  rollbackRule: (id, versionId, reason) => api.post(`/api/rules/${id}/rollback`, { versionId, reason }),
  rulesExport: () => api.get('/api/rules-export'),
  rulesImport: (rules) => api.post('/api/rules-import', { rules }),
  ruleTemplates: () => api.get('/api/rule-templates'),
  applyRuleTemplates: (codes = []) => api.post('/api/rule-templates/apply', { codes }),
  parseRuleFile: (b) => api.post('/api/rules/parse', b),
  parseRuleText: (b) => api.post('/api/rules/parse', b),
  importRuleText: (b) => api.post('/api/rules/import-text', b),
  ruleDocument: (all = false) => api.get(`/api/rules/document?all=${all ? '1' : '0'}`),

  me: () => api.get('/api/me'),
  saveMe: (b) => api.put('/api/me', b),

  completeOnboarding: (b = {}) => api.post('/api/onboarding/complete', b),
  reopenOnboarding: () => api.post('/api/onboarding/reopen', {}),

  feishuStatus: () => api.get('/api/feishu/status'),
  saveFeishu: (b) => api.put('/api/feishu/config', b),
  testFeishu: () => api.post('/api/feishu/test', {}),
  previewFeishu: () => api.post('/api/feishu/preview', {}),
  feishuImport: () => api.post('/api/feishu/import', {}),

  decisions: (params = {}) => api.get(`/api/decisions?${new URLSearchParams(params)}`),
  teamActions: () => api.get('/api/team-actions'),
  decision: (id) => api.get(`/api/decisions/${id}`),
  createDecision: (b) => api.post('/api/decisions', b),
  reevaluate: (id) => api.post(`/api/decisions/${id}/reevaluate`),
  submitDecision: (id, b) => api.post(`/api/decisions/${id}/submit`, b),
  reviewDecision: (id, b) => api.post(`/api/decisions/${id}/review`, b),
  sendDecision: (id, b) => api.post(`/api/decisions/${id}/send`, b),
  closeDecision: (id) => api.post(`/api/decisions/${id}/close`),
  simulate: (b) => api.post('/api/simulate', b),

  reviewers: () => api.get('/api/reviewers'),
  saveReviewer: (b, id) => (id ? api.put(`/api/reviewers/${id}`, b) : api.post('/api/reviewers', b)),
  deleteReviewer: (id) => api.del(`/api/reviewers/${id}`),

  audit: (params = {}) => api.get(`/api/audit?${new URLSearchParams(params)}`),
  importData: (b) => api.post('/api/import', b),
  testLLM: () => api.post('/api/llm/test'),
  llmPrompt: () => api.get('/api/llm/prompt'),
  policy: () => api.get('/api/policy'),
  preflight: (body) => api.post('/api/preflight', body),
  decisionPreflight: (id, body = {}) => api.post(`/api/decisions/${id}/preflight`, body),
  decisionException: (id, body) => api.post(`/api/decisions/${id}/exception`, body),
  parseCustomRules: (text) => api.post('/api/rules/parse-custom', { text }),
  ask: (body) => api.post('/api/assistant/ask', body),
  kpiScoring: () => api.get('/api/kpi/scoring'),
  suggestWeights: (body = {}) => api.post('/api/kpi/weights/suggest', body),
};

/** 统一捕获错误并提示，返回 null 让调用方短路 */
export async function guard(promise, ctx = '操作') {
  try {
    return await promise;
  } catch (err) {
    let msg = `${ctx}${t('common.failed')}：${err.message}`;
    // 服务端自检/校验的结构化结果优先展示，界面不自行拼规则
    const violations = err.details?.violations;
    if (Array.isArray(violations) && violations.length) {
      msg += `（${violations.map((v) => v.message || v.label).join('；')}）`;
    } else if (err.details?.errors?.length) {
      msg += `（${err.details.errors.join('；')}）`;
    }
    toast(msg, 'error', 5200);
    console.error('[api]', ctx, err);
    return null;
  }
}

export const CURRENT_ACTOR = ACTOR;

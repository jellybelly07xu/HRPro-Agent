import { LANGS, MESSAGES, RULE_I18N, normalizeLang, RULE_TITLE_EN, RULE_CATEGORY_EN, RULE_SOURCE_EN } from '../shared/i18n.js';
export { RULE_TITLE_EN, RULE_CATEGORY_EN, RULE_SOURCE_EN };
import { riskLevel } from './policy.js';

const STORAGE_KEY = 'hrpro.lang';
const listeners = new Set();

export const LANGUAGES = LANGS;

export function getLang() {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored) return normalizeLang(stored);
  return normalizeLang(navigator.language || 'zh-CN');
}

export function setLang(code) {
  const lang = normalizeLang(code);
  localStorage.setItem(STORAGE_KEY, lang);
  document.documentElement.lang = lang === 'en-US' ? 'en' : 'zh-CN';
  emit();
  return lang;
}

export function onLangChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) {
    try { fn(getLang()); } catch (err) { console.error('[i18n] listener failed', err); }
  }
}

/** t(key, params) —— 找不到键时回退中文，再回退键名 */
export function t(key, params) {
  const lang = getLang();
  let text = MESSAGES[lang]?.[key] ?? MESSAGES['zh-CN'][key] ?? key;
  if (params && typeof params === 'object') {
    for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v));
  }
  return text;
}

export const isEN = () => getLang() === 'en-US';

/** 英文单复数：unit(n, 'unit.person')；中文直接返回「人」 */
export function unit(n, key) {
  const base = t(key);
  if (!isEN()) return base;
  return Number(n) === 1 ? base : `${base}s`;
}

/** 相对时间 */
export function relTime(iso) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff)) return '';
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return t('time.justNow');
  if (minutes < 60) return t(minutes === 1 ? 'time.minuteAgo' : 'time.minutesAgo', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t(hours === 1 ? 'time.hourAgo' : 'time.hoursAgo', { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return t(days === 1 ? 'time.dayAgo' : 'time.daysAgo', { n: days });
  return new Date(iso).toISOString().slice(0, 10);
}

/** 结构化动作计划 → 当前语言的一句话 */
export function planText(item) {
  if (!item) return '';
  if (item.kind === 'block') return t('dec.planBlock');
  if (item.kind === 'support') {
    return isEN()
      ? `Keep "${hitTitle(item)}" as supporting evidence (weight ${item.weight}): ${describeTrace(item.trace, "") || item.explanation}`
      : `保留「${item.title}」作为支持依据（权重 ${item.weight}）：${item.explanation}`;
  }
  if (item.kind === 'oppose') {
    return isEN()
      ? `Address "${hitTitle(item)}" with evidence or an improvement deadline: ${describeTrace(item.trace, "") || item.explanation}`
      : `针对「${item.title}」补充对证材料或设定改进期限：${item.explanation}`;
  }
  return isEN() ? hitAdvice({ ruleCode: item.ruleCode, advice: item.advice }) : item.advice;
}

/** 决策时间线文案本地化（服务端写入的中文） */
/** 把中文结论/议题类型替换成英文（审计与时间线里服务端存的是中文） */
const VERDICT_ZH_KEY = {
  '不通过（触发硬性禁止）': 'hardBlock',
  '不通过（反对依据成立）': 'against',
  '建议通过 / 强推荐': 'strong',
  '需补充信息再议': 'discuss',
  '建议不通过': 'reject',
  '建议通过': 'pass',
  '建议本周内处理': 'actionUrgent',
  '建议近期安排': 'actionSoon',
  '例行跟进即可': 'actionRoutine',
};

function localizeVerdicts(text) {
  let out = String(text);
  if (!isEN()) return out;
  for (const zh of Object.keys(VERDICT_ZH_KEY)) {
    const en = t(`verdict.${VERDICT_ZH_KEY[zh]}`);
    out = out.split(zh).join(en);
  }
  const types = ['promotion', 'salary', 'pip', 'warning', 'termination', 'recognize', 'transfer', 'feedback', 'oneOnOne', 'coaching', 'goal', 'support', 'retention', 'custom'];
  for (const k of types) {
    const zh = MESSAGES['zh-CN'][`scope.${k}`] || MESSAGES['zh-CN'][`type.${k}`] || '';
    if (zh && zh !== t(`scope.${k}`)) out = out.split(zh).join(t(`scope.${k}`));
  }
  return out.replace(/（置信度 (\d+)%）/g, ' (confidence $1%)');
}

export function timelineText(message) {
  if (!isEN()) return message;
  return localizeVerdicts(String(message)
    .replace(/^生成 AI 决策建议（草稿）$/, 'AI recommendation generated (draft)')
    .replace(/^已提交审核人「(.+?)」：/, 'Submitted to reviewer "$1": ')
    .replace(/^已提交审核人「(.+?)」$/, 'Submitted to reviewer "$1"')
    .replace(/^审核通过，决策结果：/, 'Approved. Outcome: ')
    .replace(/^审核驳回：/, 'Rejected: ')
    .replace(/^审核驳回$/, 'Rejected')
    .replace(/^审核批注：/, 'Review comment: ')
    .replace(/^决策结果已发送给 (.+?)（(.+?)）$/, 'Outcome sent to $1 ($2)')
    .replace(/^按最新规则库重新评估：/, 'Re-evaluated with the latest rules: ')
    .replace(/^登记例外审批：(.+?) 同意 —— (.+)$/, 'Exception recorded: $1 approved — $2')
    .replace(/^人工归档$/, 'Archived manually'));
}

/** 审计摘要的英文重写（动作码不变，只翻说明文字） */
export function auditSummary(summary) {
  if (!isEN()) return summary;
  const out = String(summary)
    .replace(/^新建规则 (R-\d+) (.+)$/, (m, code, title) => `Created rule ${code} ${RULE_TITLE_EN[code] || title}`)
    .replace(/^删除规则 (R-\d+) (.+?)（快照已保留）$/, (m, code, title) => `Deleted rule ${code} ${RULE_TITLE_EN[code] || title} (snapshot kept)`)
    .replace(/^新建规则/, 'Created rule')
    .replace(/^修改规则/, 'Updated rule')
    .replace(/^发布规则/, 'Published rule')
    .replace(/^停用规则/, 'Disabled rule')
    .replace(/^删除规则/, 'Deleted rule')
    .replace(/^规则 (.+) 回滚到 v(\d+)，生成 v(\d+)/, 'Rule $1 rolled back to v$2 as v$3')
    .replace(/^装载 (\d+) 条默认管理规则/, 'Seeded $1 default rules')
    .replace(/^新增审核人/, 'Added reviewer')
    .replace(/^更新审核人/, 'Updated reviewer')
    .replace(/^删除审核人/, 'Deleted reviewer')
    .replace(/^新增员工/, 'Added employee')
    .replace(/^更新员工/, 'Updated employee')
    .replace(/^删除员工/, 'Deleted employee')
    .replace(/^更新系统设置/, 'Updated settings')
    .replace(/^提交给审核人/, 'Sent to reviewer')
    .replace(/^决策结果发送至/, 'Outcome sent to')
    .replace(/^登记例外审批（批准人 (.+?)）$/, 'Exception recorded (approved by $1)')
    .replace(/^审核通过 → /, 'Approved → ')
    .replace(/^审核通过$/, 'Approved')
    .replace(/被驳回$/, 'rejected')
    .replace(/ 新增审核批注$/, ' comment added')
    .replace(/^按最新规则库重新评估：/, 'Re-evaluated: ')
    .replace(/^录入 (.+) (\d{4}-\d{2}) KPI：/, 'Entered KPI for $1 $2: ')
    .replace(/^更新 (.+) (\d{4}-\d{2}) KPI：/, 'Updated KPI for $1 $2: ')
    .replace(/^导入 (\w+)：新增员工 (\d+)，更新 (\d+)，KPI (\d+) 行/, 'Imported: $2 created, $3 updated, $4 KPI rows')
    .replace(/^删除 (\d{4}-\d{2}) KPI 记录$/, 'Deleted KPI record for $1');
  return localizeVerdicts(out);
}

export function langLabel(code) {
  return LANGS.find((l) => l.code === code)?.label ?? code;
}

/** 给 <html> 打上 lang，并应用静态文案（index.html 里的 data-i18n） */
export function applyStaticI18n() {
  const lang = getLang();
  window.__hrLang = lang;
  document.documentElement.lang = lang === 'en-US' ? 'en' : 'zh-CN';
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder));
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.setAttribute('title', t(el.dataset.i18nTitle));
  });
}

/* ────────── 领域标签辅助 ────────── */

/** 规则类型（长 / 短） */
export function typeLabel(type, short = false) {
  return t(`type.${type}${short ? '.short' : ''}`);
}

/** 决策场景（长 / 短） */
export function scopeLabel(scope, short = false) {
  if (!scope) return '';
  const key = `scope.${scope}${short ? '.short' : ''}`;
  const v = t(key);
  return v === key ? scope : v;
}

/** 员工在职状态 */
export function statusLabel(status) {
  const key = `status.${status}`;
  const v = t(key);
  return v === key ? status : v;
}

/** 用工类型存的是中文值（全职/实习/兼职/外包），界面按语言显示 */
export function employmentLabel(value) {
  const key = ({ 全职: 'status.fullTime', 实习: 'status.intern', 兼职: 'status.partTime', 外包: 'status.outsource' })[value];
  return key ? t(key) : (value || t('status.fullTime'));
}

/** 决策单状态 */
export function decisionStatusLabel(status) {
  const key = `decision.${status}`;
  const v = t(key);
  return v === key ? status : v;
}

/** 规则状态 */
export function ruleStatusLabel(status) {
  const key = `rule.${status}`;
  const v = t(key);
  return v === key ? status : v;
}

/** 引擎结论：优先用 verdictKey，旧数据按 level 兜底 */
export function verdictLabel(engine = {}) {
  const key = engine.verdictKey
    || (engine.level === 'block' ? 'hardBlock'
      : engine.level === 'high' ? 'strong'
        : engine.level === 'medium' ? 'pass'
          : 'discuss');
  return t(`verdict.${key}`);
}

/** 结论等级 */
export function levelLabel(level) {
  const key = `level.${level}`;
  const v = t(key);
  return v === key ? (level || '') : v;
}

/** 规则命中方向 */
export function callLabel(call) {
  const key = `call.${call}`;
  const v = t(key);
  return v === key ? call : v;
}

export function trendLabel(trend) {
  const key = `trend.${trend || 'unknown'}`;
  const v = t(key);
  return v === key ? (trend || '') : v;
}

export function riskLabel(value) {
  // 分档阈值来自服务端政策，避免前后端各写一套
  const level = riskLevel(value);
  const key = level === 'high' ? 'risk.high' : level === 'mid' ? 'risk.mid' : 'risk.low';
  return t(key);
}

export function operatorSymbol(op) {
  const map = { '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte', '==': 'eq', '!=': 'neq' };
  return t(`op.symbol.${map[op] || 'eq'}`);
}

export function fieldLabel(ref) {
  if (!ref) return '';
  const key = `field.${ref}`;
  const v = t(key);
  if (v !== key) return v;
  // 没有登记的中文字段（自定义规则）保留原写法
  return String(ref);
}

/**
 * 内置规则的标题 / 建议：中文取原文，英文取 RULE_I18N 对照。
 * 管理者自己写的规则没有对照时保留原文（不能瞎翻）。
 */
export function ruleText(rule, field) {
  if (!rule) return '';
  if (!isEN()) return rule[field] ?? '';
  const entry = RULE_I18N[rule.code];
  if (entry && entry[field]) return entry[field];
  return rule[field] ?? '';
}

/** 把命中项的规则标题 / 建议本地化 */
export function hitTitle(hit) {
  return ruleText({ code: hit.ruleCode, title: hit.title }, 'title');
}

export function hitAdvice(hit) {
  return ruleText({ code: hit.ruleCode, advice: hit.advice }, 'advice');
}

function fmtValue(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? t('common.yes') : t('common.no');
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
  if (Array.isArray(v)) return v.join('/');
  return String(v);
}

/**
 * 用结构化 trace 重建「可解释」句子，这样切换语言时条件说明也能跟着变。
 * trace 形如 { kind:'cmp', ref, op, actual, expected } 或 { kind:'and', children:[...] }
 */
export function describeTrace(trace, fallback = '') {
  if (!trace) return fallback;
  if (trace.kind === 'and' || trace.kind === 'or') {
    const parts = (trace.children || []).map((c) => describeTrace(c)).filter(Boolean);
    if (!parts.length) return fallback;
    return parts.join(trace.kind === 'and' ? ' ∧ ' : ' ∨ ');
  }
  if (trace.kind === 'not') {
    return `¬(${(trace.children || []).map((c) => describeTrace(c)).join(' ∧ ')})`;
  }
  if (trace.kind !== 'cmp') return fallback;
  const ref = String(trace.ref || '');
  // 恒真前置约束：不暴露 const:true
  if (ref === 'const:true' && String(trace.expected) === 'true') return t('field.anyTermination');
  const label = fieldLabel(ref);
  const actual = trace.actual;
  const actualText = actual === undefined || actual === null || actual === ''
    ? ''
    : `（${isEN() ? 'now' : '当前'} ${fmtValue(actual)}）`;
  if (trace.op === 'between') {
    return `${label} ${t('op.between')} ${fmtValue(trace.expected)} / ${fmtValue(trace.expected2)}${actualText}`;
  }
  return `${label} ${operatorSymbol(trace.op)} ${fmtValue(trace.expected)}${actualText}`;
}

/** 命中项的条件说明：优先用 trace 重建，其次用服务端给的原文 */
export function hitExplanation(hit) {
  const rebuilt = describeTrace(hit.trace, '');
  if (!isEN()) return hit.explanation || rebuilt;
  return rebuilt || hit.explanation;
}

/* ────────── 服务端消息翻译（覆盖常见业务错误） ────────── */

const SERVER_MESSAGE_EN = {
  '资源不存在': 'Resource not found',
  '员工不存在': 'Employee not found',
  '规则不存在': 'Rule not found',
  '版本不存在': 'Version not found',
  '建议单不存在': 'Recommendation not found',
  '审核人不存在': 'Reviewer not found',
  'KPI 记录不存在': 'KPI record not found',
  '接口不存在': 'Endpoint not found',
  '文件不存在': 'File not found',
  '请求体不是合法 JSON': 'Request body is not valid JSON',
  '请求体过大（上限 30MB）': 'Request body too large (30MB limit)',
  '请求参数有误': 'Invalid request parameters',
  '服务器内部错误': 'Internal server error',
  '方法不允许': 'Method not allowed',
  '规则校验未通过': 'Rule validation failed',
  '规则标题不能为空': 'Rule title is required',
  '规则类型不合法': 'Invalid rule type',
  '至少要选择一个适用决策场景': 'Select at least one decision scenario',
  '该类型规则必须配置触发条件': 'This rule type requires trigger conditions',
  '操作指引规则需要填写建议内容': 'Guidance rules need advice text',
  '「且/或」至少需要两个子条件': 'AND/OR needs at least two sub-conditions',
  '条件运算符不合法': 'Invalid condition operator',
  '条件缺少字段': 'Condition is missing a field',
  '条件嵌套过深': 'Condition nesting too deep',
  '评分规则的权重需在 0–100 之间': 'Score-rule weight must be between 0 and 100',
  '规则已处于发布状态': 'Rule is already published',
  '该建议单已在审核中': 'This recommendation is already in review',
  '该建议单已审核通过并归档': 'This recommendation is already approved and archived',
  '该建议单尚未提交审核': 'This recommendation has not been submitted for review',
  '该建议单已结束': 'This recommendation is already closed',
  '只有草稿或已驳回的建议单可以重新评估': 'Only drafts or rejected recommendations can be re-evaluated',
  '只有审核通过的建议单可以发送结果': 'Only approved recommendations can send an outcome',
  '审核动作不合法': 'Invalid review action',
  '提交审核': 'Submit for review',
  '审核': 'Review',
  '发送结果': 'Send outcome',
  '重新评估': 'Re-evaluate',
  '预览导入': 'Preview import',
  '导入数据': 'Import data',
  '加载员工': 'Load employees',
  '加载规则库': 'Load rules',
  '加载建议单': 'Load recommendations',
  '加载建议详情': 'Load recommendation details',
  '加载员工详情': 'Load employee details',
  '加载员工库': 'Load employee library',
  '加载 KPI 看板': 'Load KPI dashboard',
  '加载画像对比': 'Load profile comparison',
  '加载版本': 'Load versions',
  '加载审核人': 'Load reviewers',
  '加载设置': 'Load settings',
  '加载审计日志': 'Load audit log',
  '获取总览': 'Load overview',
  '获取元数据': 'Load metadata',
  '保存员工': 'Save employee',
  '删除员工': 'Delete employee',
  '保存 KPI': 'Save KPI',
  '保存规则': 'Save rule',
  '新建规则': 'Create rule',
  '发布规则': 'Publish rule',
  '停用规则': 'Disable rule',
  '删除规则': 'Delete rule',
  '回滚': 'Roll back',
  '导入规则': 'Import rules',
  '导出规则库': 'Export rule library',
  '生成建议': 'Generate recommendation',
  '试算': 'Preview',
  '审核通过': 'Approve',
  '提交审核人': 'Send to reviewer',
  '保存审核人': 'Save reviewer',
  '删除审核人': 'Delete reviewer',
  '保存设置': 'Save settings',
  '保存大模型配置': 'Save LLM configuration',
  '测试大模型': 'Test LLM',
  '筛选规则': 'Filter rules',
  '筛选审计': 'Filter audit log',
  '导出文案': 'Export text',
  '没有可导入的数据行': 'No data rows to import',
  '单次导入最多 5000 行，请分批': 'At most 5000 rows per import; split the file',
  '未找到对应员工，请先导入员工库或填写正确工号/姓名': 'Employee not found — import the roster first or check the ID/name',
  '月份格式应为 2026-03 或 2026/3': 'Month must look like 2026-03',
  '员工姓名不能为空': 'Employee name is required',
  '审核人姓名不能为空': 'Reviewer name is required',
  '没有可导入的规则': 'No rules to import',
  '还没有配置审核人，请先在「审核人」中添加至少一位': 'No reviewers configured — add at least one first',
};

export function translateServerMessage(message) {
  if (!isEN()) return message;
  const text = String(message || '');
  if (SERVER_MESSAGE_EN[text]) return SERVER_MESSAGE_EN[text];
  // 形如「未知决策场景: xxx」这类带参数的提示
  for (const [zh, en] of Object.entries(SERVER_MESSAGE_EN)) {
    if (text.startsWith(zh)) return text.replace(zh, en);
  }
  return text;
}

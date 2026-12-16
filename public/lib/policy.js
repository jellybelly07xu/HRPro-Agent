/**
 * 服务端政策（policy）的客户端只读副本。
 *
 * 界面不自己判断：阈值、分组、枚举、动作映射、工具说明、自检项全部来自
 * `GET /api/policy`。这里的默认值只在接口失败时兜底，用于避免白屏。
 */

let cache = null;
let loading = null;

const FALLBACK = {
  version: 'offline',
  thresholds: {
    kpi: { good: 100, warn: 90, neutral: 60, max: 120 },
    risk: { high: 60, mid: 40 },
    attendance: { warn: 92, critical: 80 },
    stability: { volatile: 12 },
    tenure: { onboardingMonths: 6 },
  },
  projectStatuses: [
    { key: 'ongoing', label: '进行中', tone: 'good' },
    { key: 'planning', label: '筹备中', tone: 'info' },
    { key: 'done', label: '已完成', tone: 'neutral' },
    { key: 'paused', label: '已暂停', tone: 'warn' },
  ],
  importColumns: ['工号', '姓名', '部门', '岗位', '职级', '入职日期', '状态', '月薪', '薪酬分位', '用工类型', '直属主管', '邮箱', '手机', '标签', '备注'],
  actionTypeMap: {},
  decisionGroups: {
    management: { label: '日常管理动作', requiresYearEnd: false },
    yearEnd: { label: '年终决策', requiresYearEnd: true, requiredFields: [] },
  },
  radarStandards: [],
  tools: [],
};

export function getPolicy() {
  return cache || FALLBACK;
}

export async function loadPolicy(force = false) {
  if (cache && !force) return cache;
  if (loading) return loading;
  loading = fetch('/api/policy', { headers: { 'x-hr-lang': localStorage.getItem('hrpro.lang') || 'zh-CN' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data && data.thresholds) cache = data;
      return getPolicy();
    })
    .catch(() => getPolicy())
    .finally(() => { loading = null; });
  return loading;
}

/** 便捷读取：阈值 */
export const th = () => getPolicy().thresholds;

/** KPI 分数 → 色标（阈值来自服务端） */
export function kpiTone(value) {
  const t = th().kpi;
  if (value === null || value === undefined) return 'var(--muted-2)';
  if (value >= t.good) return 'var(--good)';
  if (value >= t.warn) return 'var(--warn)';
  return 'var(--bad)';
}

/** 离职风险 → 等级键 */
export function riskLevel(value) {
  const t = th().risk;
  if (value >= t.high) return 'high';
  if (value >= t.mid) return 'mid';
  return 'low';
}

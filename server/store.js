import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildProfile,
  buildProfiles,
  createRule,
  describeCondition,
  evaluateDecision,
  publishRule,
  rulesForScope,
  suggestManagementActions,
  usableRules,
  RULE_SCOPES,
} from './engine.js';
import { auditIn, db, mutate } from './db.js';
import { enhanceWithLLM, llmConfigured } from './llm.js';
import { runPreflight, POLICY_VERSION, SCORE_GUIDES } from './policy.js';
import {
  bad,
  clamp,
  deepClone,
  monthsBetween,
  normalizeMonth,
  normalizeText,
  notFound,
  nowISO,
  round,
  toNumber,
  uid,
} from './util.js';

export const DECISION_LIFECYCLE = ['draft', 'in_review', 'approved', 'rejected', 'closed'];

/* ────────────────────────── 员工字段映射 ────────────────────────── */

const EMP_ALIASES = {
  employeeNo: ['工号', '员工编号', '员工号', '员工ID', '编号', 'empno', 'employeeNo', 'id', '员工工号'],
  name: ['姓名', '员工姓名', '名字', 'name', '员工'],
  department: ['部门', '所属部门', '一级部门', 'department', 'dept'],
  role: ['岗位', '职位', '职务', 'role', 'position', 'title', '岗位名称'],
  level: ['职级', '职等', '级别', 'level', 'grade'],
  hireDate: ['入职日期', '入职时间', '入司日期', 'hireDate', 'hire_date', 'date'],
  status: ['状态', '在职状态', '员工状态', 'status'],
  employmentType: ['用工类型', '用工性质', '合同类型', 'employmentType', 'type'],
  email: ['邮箱', 'email', '邮件'],
  phone: ['手机', '电话', '手机号', 'phone', 'mobile'],
  manager: ['直属主管', '主管', '上级', '汇报对象', 'manager'],
  currentSalary: ['月薪', '当前月薪', '薪资', '基本工资', 'salary', 'currentSalary'],
  salaryPercentile: ['薪资分位', '薪酬分位', 'salaryPercentile'],
  basePerformance: ['基础绩效', '绩效基线', 'basePerformance'],
  activePip: ['绩效改进中', 'PIP', '是否PIP', 'activePip'],
  disciplineRecord: ['处分记录', '是否有处分', '处分', 'disciplineRecord'],
  tags: ['标签', '员工标签', 'tags'],
  note: ['备注', '说明', 'note', 'remark'],
};

const KPI_ALIASES = {
  employeeNo: ['工号', '员工编号', '员工号', '员工ID', 'empno', 'employeeNo'],
  name: ['姓名', '员工姓名', 'name'],
  month: ['月份', '月度', '考核月份', 'month', '期间', '周期'],
  score: ['KPI', 'KPI得分', '绩效分', '绩效得分', '总分', '考核得分', 'score'],
  target: ['目标', '目标分', 'target', '目标值'],
  rating: ['评级', '等级', '绩效等级', 'rating', 'grade'],
  attendance: ['出勤天数', '出勤', '实际出勤', 'attendance'],
  workdays: ['应出勤', '应出勤天数', '工作日', 'workdays'],
  late: ['迟到次数', '迟到', 'late'],
  absence: ['缺勤天数', '缺勤', '旷工', 'absence'],
  overtime: ['加班时长', '加班', 'overtime'],
  projects: ['项目数', '项目', 'projects'],
  ability: ['专业能力', '能力', 'ability'],
  collaboration: ['协作沟通', '协作', 'collaboration'],
  growth: ['成长潜力', '成长', 'growth'],
  performance: ['业绩产出', '业绩', 'performance'],
  note: ['备注', '说明', 'note'],
};

const normKey = (k) => String(k ?? '').replace(/\s|_|（|）|\(|\)/g, '').toLowerCase();

function buildHeaderMap(headers, aliases) {
  const map = {};
  const used = new Set();
  for (const [field, names] of Object.entries(aliases)) {
    for (const h of headers) {
      const nk = normKey(h);
      if (used.has(h)) continue;
      if (names.some((n) => normKey(n) === nk)) {
        map[field] = h;
        used.add(h);
        break;
      }
    }
  }
  return map;
}

function cell(row, map, field) {
  const h = map[field];
  return h === undefined ? undefined : row[h];
}

/** Excel 序列日期 / 各种字符串日期 → ISO yyyy-mm-dd */
export function toISODate(v) {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 60000) {
    // Excel 1900 日期序列
    const ms = Math.round((v - 25569) * 86400 * 1000);
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = normalizeText(v);
  let m = s.match(/^(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
  if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return '';
}

function toBool(v) {
  if (v === true || v === 1) return true;
  if (v === false || v === 0 || v === null || v === undefined) return false;
  const s = normalizeText(v).toLowerCase();
  return ['是', '有', 'true', 'y', 'yes', '1', '√', '在', '启用'].includes(s);
}

function splitTags(v) {
  if (Array.isArray(v)) return v.map(normalizeText).filter(Boolean);
  const s = normalizeText(v);
  if (!s) return [];
  return s.split(/[、,，;；|/]+/).map((x) => x.trim()).filter(Boolean);
}

/**
 * 解析导入载荷 → 标准化记录
 * payload: { rows: object[], fields?: {field: columnName}, mode: 'auto'|'employees'|'kpi' }
 */
export function parseImport(payload) {
  const rows = Array.isArray(payload?.rows) ? payload.rows : null;
  if (!rows || !rows.length) throw bad('没有可导入的数据行');
  if (rows.length > 5000) throw bad('单次导入最多 5000 行，请分批');
  const headers = [...new Set(rows.flatMap((r) => Object.keys(r || {})))];

  const empMap = { ...buildHeaderMap(headers, EMP_ALIASES), ...(payload.fields?.employees || {}) };
  const kpiMap = { ...buildHeaderMap(headers, KPI_ALIASES), ...(payload.fields?.kpi || {}) };

  const hasKpiCols = ['month', 'score', 'rating'].some((f) => kpiMap[f]) && !payload.mode?.startsWith('emp');
  const hasEmpCols = Boolean(empMap.name || empMap.employeeNo);

  let mode = payload.mode;
  if (!mode || mode === 'auto') {
    mode = hasKpiCols && hasEmpCols && kpiMap.month ? 'combined' : 'employees';
  }

  const employees = [];
  const kpiRows = [];
  const problems = [];

  rows.forEach((row, i) => {
    const line = i + 2; // 表头占第 1 行
    const empNo = normalizeText(cell(row, empMap, 'employeeNo'));
    const name = normalizeText(cell(row, empMap, 'name'));

    if (mode === 'employees' || mode === 'combined') {
      if (!name && !empNo) {
        problems.push({ line, level: 'error', message: '姓名与工号均为空，已跳过' });
        return;
      }
      employees.push({
        employeeNo: empNo,
        name: name || empNo,
        department: normalizeText(cell(row, empMap, 'department')) || '未分配部门',
        role: normalizeText(cell(row, empMap, 'role')) || '未填写岗位',
        level: normalizeText(cell(row, empMap, 'level')),
        hireDate: toISODate(cell(row, empMap, 'hireDate')),
        status: normalizeText(cell(row, empMap, 'status')) || 'active',
        employmentType: normalizeText(cell(row, empMap, 'employmentType')) || '全职',
        email: normalizeText(cell(row, empMap, 'email')),
        phone: normalizeText(cell(row, empMap, 'phone')),
        manager: normalizeText(cell(row, empMap, 'manager')),
        currentSalary: toNumber(cell(row, empMap, 'currentSalary'), null),
        salaryPercentile: toNumber(cell(row, empMap, 'salaryPercentile'), null),
        basePerformance: toNumber(cell(row, empMap, 'basePerformance'), null),
        activePip: toBool(cell(row, empMap, 'activePip')),
        disciplineRecord: toBool(cell(row, empMap, 'disciplineRecord')),
        tags: splitTags(cell(row, empMap, 'tags')),
        note: normalizeText(cell(row, empMap, 'note')),
        _line: line,
      });
    }

    if (mode === 'kpi' || mode === 'combined') {
      const month = normalizeMonth(cell(row, kpiMap, 'month'));
      if (!month) {
        problems.push({ line, level: 'warn', message: '缺少月份，KPI 行已跳过' });
        return;
      }
      kpiRows.push({
        employeeNo: empNo,
        employeeName: name,
        month,
        score: toNumber(cell(row, kpiMap, 'score'), null),
        target: toNumber(cell(row, kpiMap, 'target'), null),
        rating: normalizeText(cell(row, kpiMap, 'rating')),
        attendance: toNumber(cell(row, kpiMap, 'attendance'), null),
        workdays: toNumber(cell(row, kpiMap, 'workdays'), 22),
        late: toNumber(cell(row, kpiMap, 'late'), 0),
        absence: toNumber(cell(row, kpiMap, 'absence'), 0),
        overtime: toNumber(cell(row, kpiMap, 'overtime'), 0),
        projects: toNumber(cell(row, kpiMap, 'projects'), null),
        dims: {
          ability: toNumber(cell(row, kpiMap, 'ability'), null),
          collaboration: toNumber(cell(row, kpiMap, 'collaboration'), null),
          growth: toNumber(cell(row, kpiMap, 'growth'), null),
          performance: toNumber(cell(row, kpiMap, 'performance'), null),
        },
        note: normalizeText(cell(row, kpiMap, 'note')),
        _line: line,
      });
    }
  });

  if (!employees.length && !kpiRows.length) {
    throw bad('未能解析出任何有效记录，请检查表头是否包含「姓名/工号/月份/KPI得分」等列', { headers, problems: problems.slice(0, 20) });
  }

  return { mode, headers, empMap, kpiMap, employees, kpiRows, problems };
}

/* ────────────────────────── 员工库 ────────────────────────── */

function findEmp(s, key) {
  const k = normalizeText(key);
  if (!k) return null;
  return s.employees.find((e) => e.id === k)
    || s.employees.find((e) => e.employeeNo && e.employeeNo === k)
    || s.employees.find((e) => e.name === k)
    || null;
}

export function listEmployees({ q = '', department = '', status = '' } = {}) {
  const s = db();
  const profiles = buildProfiles(s.employees, s.kpi, s.settings);
  let list = s.employees.map((e) => ({
    ...e,
    tenureMonths: monthsBetween(e.hireDate),
    profile: profiles.get(e.id),
  }));
  if (q) {
    const k = q.toLowerCase();
    list = list.filter((e) => [e.name, e.employeeNo, e.department, e.role, e.level, ...(e.tags || [])]
      .filter(Boolean).some((v) => String(v).toLowerCase().includes(k)));
  }
  if (department) list = list.filter((e) => e.department === department);
  if (status) list = list.filter((e) => e.status === status);
  list.sort((a, b) => String(a.employeeNo || a.name).localeCompare(String(b.employeeNo || b.name), 'zh-Hans-CN'));
  return list;
}

export function departments() {
  const s = db();
  const map = new Map();
  for (const e of s.employees) {
    const d = e.department || '未分配部门';
    map.set(d, (map.get(d) || 0) + 1);
  }
  return [...map.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

export function employeeDetail(id) {
  const s = db();
  const emp = findEmp(s, id);
  if (!emp) throw notFound('员工不存在');
  const rows = s.kpi.filter((r) => r.employeeId === emp.id);
  const profile = buildProfile(emp, rows, s.settings);
  const allProfiles = buildProfiles(s.employees, s.kpi, s.settings);
  const deptPeers = [...allProfiles.values()].filter((p) => {
    const e = s.employees.find((x) => x.id === p.employeeId);
    return e?.department === emp.department;
  });
  const rank = deptPeers
    .filter((p) => p.last3Avg > profile.last3Avg).length + 1;
  const decisions = s.decisions
    .filter((d) => d.employeeId === emp.id)
    .map((d) => summarizeDecision(d));

  return {
    employee: emp,
    tenureMonths: profile.tenureMonths,
    profile,
    kpiRows: rows.sort((a, b) => String(a.month).localeCompare(String(b.month))),
    rank: { inDepartment: rank, departmentSize: deptPeers.length },
    decisions,
    history: {
      summary: `入职 ${profile.tenureMonths} 个月，近3月均分 ${profile.last3Avg}，趋势${
        profile.trend === 'up' ? '上行' : profile.trend === 'down' ? '下行' : profile.trend === 'flat' ? '平稳' : '数据不足'
      }。`,
    },
  };
}

export async function upsertEmployee(input, actor = 'admin') {
  const patch = {
    name: normalizeText(input.name),
    employeeNo: normalizeText(input.employeeNo),
    department: normalizeText(input.department) || '未分配部门',
    role: normalizeText(input.role) || '未填写岗位',
    level: normalizeText(input.level),
    hireDate: toISODate(input.hireDate),
    status: normalizeText(input.status) || 'active',
    employmentType: normalizeText(input.employmentType) || '全职',
    email: normalizeText(input.email),
    phone: normalizeText(input.phone),
    manager: normalizeText(input.manager),
    currentSalary: toNumber(input.currentSalary, null),
    salaryPercentile: toNumber(input.salaryPercentile, null),
    basePerformance: toNumber(input.basePerformance, null),
    activePip: toBool(input.activePip),
    disciplineRecord: toBool(input.disciplineRecord),
    tags: splitTags(input.tags),
    note: normalizeText(input.note),
  };
  if (!patch.name) throw bad('员工姓名不能为空');
  return mutate((s) => {
    const existing = input.id ? findEmp(s, input.id) : (patch.employeeNo ? s.employees.find((e) => e.employeeNo === patch.employeeNo) : null);
    if (existing) {
      Object.assign(existing, patch, { updatedAt: nowISO() });
      auditIn(s, { actor, action: 'employee.update', targetType: 'employee', targetId: existing.id, summary: `更新员工 ${existing.name}` });
      return deepClone(existing);
    }
    const emp = {
      id: uid('emp'),
      ...patch,
      createdAt: nowISO(),
      updatedAt: nowISO(),
    };
    s.employees.push(emp);
    auditIn(s, { actor, action: 'employee.create', targetType: 'employee', targetId: emp.id, summary: `新增员工 ${emp.name}` });
    return deepClone(emp);
  });
}

export async function deleteEmployee(id, actor = 'admin') {
  return mutate((s) => {
    const emp = findEmp(s, id);
    if (!emp) throw notFound('员工不存在');
    s.employees = s.employees.filter((e) => e.id !== emp.id);
    s.kpi = s.kpi.filter((r) => r.employeeId !== emp.id);
    auditIn(s, { actor, action: 'employee.delete', targetType: 'employee', targetId: emp.id, summary: `删除员工 ${emp.name} 及其 KPI 记录` });
    return { ok: true };
  });
}

/* ────────────────────────── KPI ────────────────────────── */

export async function addKpi(input, actor = 'admin') {
  const emp = findEmp(db(), input.employeeId || input.employeeNo || input.employeeName);
  if (!emp) throw bad('未找到对应员工，请先导入员工库或填写正确工号/姓名');
  const month = normalizeMonth(input.month);
  if (!month) throw bad('月份格式应为 2026-03 或 2026/3');
  const row = {
    employeeId: emp.id,
    month,
    score: toNumber(input.score, null),
    target: toNumber(input.target, db().settings.kpi.monthTarget) ?? 100,
    rating: normalizeText(input.rating),
    attendance: toNumber(input.attendance, null),
    workdays: toNumber(input.workdays, 22),
    late: toNumber(input.late, 0),
    absence: toNumber(input.absence, 0),
    overtime: toNumber(input.overtime, 0),
    projects: toNumber(input.projects, null),
    dims: input.dims ?? null,
    note: normalizeText(input.note),
  };
  return mutate((s) => {
    const idx = s.kpi.findIndex((r) => r.employeeId === emp.id && normalizeMonth(r.month) === month);
    const record = { id: idx >= 0 ? s.kpi[idx].id : uid('kpi'), ...row, updatedAt: nowISO() };
    if (idx >= 0) s.kpi[idx] = record;
    else s.kpi.push(record);
    auditIn(s, {
      actor,
      action: idx >= 0 ? 'kpi.update' : 'kpi.create',
      targetType: 'employee',
      targetId: emp.id,
      summary: `${idx >= 0 ? '更新' : '录入'} ${emp.name} ${month} KPI：${row.score ?? '空'}`,
    });
    return record;
  });
}

export async function deleteKpi(id, actor = 'admin') {
  return mutate((s) => {
    const idx = s.kpi.findIndex((r) => r.id === id);
    if (idx < 0) throw notFound('KPI 记录不存在');
    const [row] = s.kpi.splice(idx, 1);
    auditIn(s, { actor, action: 'kpi.delete', targetType: 'employee', targetId: row.employeeId, summary: `删除 ${row.month} KPI 记录` });
    return { ok: true };
  });
}

/** 看板聚合：全员 / 部门 / 月度趋势 / 分布 / 预警名单 */
export function kpiDashboard() {
  const s = db();
  const profiles = buildProfiles(s.employees, s.kpi, s.settings);
  const target = toNumber(s.settings.kpi.monthTarget, 100) ?? 100;
  const list = s.employees.map((e) => {
    const p = profiles.get(e.id);
    return {
      id: e.id,
      name: e.name,
      employeeNo: e.employeeNo,
      department: e.department,
      role: e.role,
      level: e.level,
      status: e.status,
      last3Avg: p.last3Avg,
      latest: p.latest,
      avg: p.avg,
      trend: p.trend,
      trendDelta: p.trendDelta,
      attendanceRate: p.attendanceRate,
      consecutiveBelow: p.consecutiveBelow,
      departureRisk: p.departureRisk,
      weightedScore: p.weightedScore,
      tags: p.tags,
      monthCount: p.dataPoints,
    };
  });

  // 月度趋势：所有月份按时间排序，取全员均值 + 达标率
  const monthMap = new Map();
  for (const r of s.kpi) {
    const m = normalizeMonth(r.month);
    if (!m) continue;
    if (!monthMap.has(m)) monthMap.set(m, { month: m, scores: [], target: toNumber(r.target, target) ?? target });
    const score = toNumber(r.score, toNumber(r.target, target) * 0.7);
    if (score !== null) monthMap.get(m).scores.push(score);
  }
  const months = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));

  const monthlyTrend = months.map((m) => ({
    month: m.month,
    avg: round(m.scores.reduce((a, b) => a + b, 0) / Math.max(1, m.scores.length), 1),
    target: m.target,
    count: m.scores.length,
    passRate: round((m.scores.filter((v) => v >= m.target).length / Math.max(1, m.scores.length)) * 100, 1),
  }));

  // 部门聚合
  const deptMap = new Map();
  for (const item of list) {
    const key = item.department || '未分配部门';
    if (!deptMap.has(key)) deptMap.set(key, { name: key, members: [], count: 0 });
    const d = deptMap.get(key);
    d.members.push(item);
    d.count += 1;
  }
  const deptStats = [...deptMap.values()].map((d) => {
    const vals = d.members.map((m) => m.last3Avg);
    return {
      name: d.name,
      count: d.count,
      avg: round(vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length), 1),
      passRate: round((d.members.filter((m) => m.last3Avg >= target).length / Math.max(1, d.count)) * 100, 1),
      highRisk: d.members.filter((m) => m.departureRisk >= 60).length,
      trendingDown: d.members.filter((m) => m.trend === 'down').length,
    };
  }).sort((a, b) => b.avg - a.avg);

  // 分布：以近3月均值分桶
  const buckets = [
    { label: '<80', min: -Infinity, max: 80 },
    { label: '80-89', min: 80, max: 90 },
    { label: '90-99', min: 90, max: 100 },
    { label: '100-109', min: 100, max: 110 },
    { label: '≥110', min: 110, max: Infinity },
  ];
  const distribution = buckets.map((b) => ({
    label: b.label,
    count: list.filter((x) => x.last3Avg >= b.min && x.last3Avg < b.max).length,
  }));

  const watchlist = list
    .filter((x) => x.consecutiveBelow >= 2 || x.departureRisk >= 60 || x.trend === 'down')
    .sort((a, b) => b.departureRisk - a.departureRisk || a.last3Avg - b.last3Avg)
    .slice(0, 10);

  const kpiCoverage = list.filter((x) => x.monthCount > 0).length;

  return {
    target,
    departments: deptStats,
    monthlyTrend,
    distribution,
    watchlist,
    employees: list,
    stats: {
      headcount: list.length,
      kpiCoverage,
      avgLast3: round(list.reduce((a, b) => a + b.last3Avg, 0) / Math.max(1, list.length), 1),
      passRate: round((list.filter((x) => x.last3Avg >= target).length / Math.max(1, list.length)) * 100, 1),
      highRisk: list.filter((x) => x.departureRisk >= 60).length,
      trendingDown: list.filter((x) => x.trend === 'down').length,
      belowStreak: list.filter((x) => x.consecutiveBelow >= 2).length,
      months: monthlyTrend.length,
    },
  };
}

/** 画像雷达对比：单人 vs 部门均值 vs 公司均值 */
export function radarCompare(employeeId) {
  const s = db();
  const emp = findEmp(s, employeeId);
  if (!emp) throw notFound('员工不存在');
  const profiles = buildProfiles(s.employees, s.kpi, s.settings);
  const me = profiles.get(emp.id);
  const dims = s.settings.kpi.dimensions;
  const peers = [...profiles.values()].filter((p) => {
    const e = s.employees.find((x) => x.id === p.employeeId);
    return e?.department === emp.department;
  });
  const all = [...profiles.values()];
  const aggregate = (arr) => dims.map((d) => {
    const vals = arr.map((p) => p.radar.find((r) => r.key === d.key)?.value ?? 0);
    return round(vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length), 1);
  });
  return {
    dimensions: dims.map((d) => ({ key: d.key, label: d.label, weight: d.weight })),
    self: me.radar.map((r) => r.value),
    department: aggregate(peers),
    company: aggregate(all),
    tags: me.tags,
    summary: {
      last3Avg: me.last3Avg,
      avg: me.avg,
      trend: me.trend,
      trendDelta: me.trendDelta,
      departureRisk: me.departureRisk,
      weightedScore: me.weightedScore,
      stability: me.stability,
      attendanceRate: me.attendanceRate,
      tenureMonths: me.tenureMonths,
      dataPoints: me.dataPoints,
    },
  };
}

/* ────────────────────────── 决策建议 ────────────────────────── */

export const DECISION_STATUS_LABEL = {
  draft: '草稿（AI 建议已生成）',
  in_review: '待审核',
  approved: '审核通过（已回送）',
  rejected: '已驳回',
  closed: '已归档',
};

function summarizeDecision(d) {
  return {
    id: d.id,
    code: d.code,
    employeeId: d.employeeId,
    employeeName: d.employeeName,
    department: d.department,
    decisionType: d.decisionType,
    decisionTypeLabel: d.decisionTypeLabel,
    status: d.status,
    statusLabel: DECISION_STATUS_LABEL[d.status] || d.status,
    verdict: d.engine?.verdict,
    level: d.engine?.level,
    confidence: d.engine?.confidence,
    hardBlock: Boolean(d.engine?.hardBlock),
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    reviewer: d.review?.reviewerName || '',
    reviewerStatus: d.review?.status || 'pending',
    proposedBy: d.createdBy,
    finalAction: d.final?.action || '',
  };
}

const YEAR_END_SCOPES = ['promotion', 'salary', 'warning', 'termination', 'recognize', 'transfer'];

export async function createDecision(input, actor = 'admin') {
  const s = db();
  const emp = findEmp(s, input.employeeId);
  if (!emp) throw notFound('员工不存在');
  const decisionType = normalizeText(input.decisionType) || 'custom';
  const typeMeta = (s.settings.decisionTypes || []).find((t) => t.key === decisionType);

  // 重大人事变动：统一走政策模块的自检（年终指标），界面不再自行判断
  let yearEnd = null;
  if (YEAR_END_SCOPES.includes(decisionType)) {
    const y = input.yearEnd || {};
    const pre = runPreflight({ action: 'create', employee: emp, decisionType, yearEnd: y, payload: { employeeId: emp.id } });
    const blocking = pre.checks.filter((c) => c.level === 'block');
    if (blocking.length) {
      const missing = blocking.map((c) => c.label === '年终校准指标' ? '考核周期/年度绩效得分/校准等级/部门排名' : c.label);
      throw bad(`晋升/调薪这类重大变动需要先在年终校准中录入指标：${missing.join('、')}`, {
        missing,
        violations: blocking,
      });
    }
    yearEnd = {
      period: normalizeText(y.period),
      annualScore: toNumber(y.annualScore, null),
      calibration: normalizeText(y.calibration),
      rank: normalizeText(y.rank),
      budgetNote: normalizeText(y.budgetNote),
      calibrated: Boolean(y.calibrated),
    };
  }

  const rules = rulesForScope(s.rules, decisionType);
  const rows = s.kpi.filter((r) => r.employeeId === emp.id);
  const profile = buildProfile(emp, rows, s.settings);
  const engine = evaluateDecision({
    employee: emp,
    profile,
    ruleList: rules,
    rulesRegistry: s.settings.decisionTypes,
    decisionType,
    extraText: input.extraText || '',
    settings: s.settings,
    yearEnd,
  });

  const llm = input.useLLM === false ? { ok: false, skipped: true, error: '本次未调用大模型' } : await enhanceWithLLM({
    employee: emp,
    profile,
    decisionType,
    engine,
    extraText: input.extraText || '',
    settings: s.settings,
  });

  const reviewers = (s.reviewers || []).filter((r) => r.active !== false);
  const suggestedReviewer = input.reviewerId
    ? reviewers.find((r) => r.id === input.reviewerId)
    : reviewers.find((r) => r.roles?.includes(decisionType)) || reviewers[0] || null;

  return mutate((st) => {
    st.seq.decision = (st.seq.decision || 0) + 1;
    const code = `DEC-${new Date().getFullYear()}-${String(st.seq.decision).padStart(4, '0')}`;
    const decision = {
      id: uid('dec'),
      code,
      employeeId: emp.id,
      employeeName: emp.name,
      employeeNo: emp.employeeNo,
      department: emp.department,
      role: emp.role,
      decisionType,
      decisionTypeLabel: typeMeta?.label || decisionType,
      topic: normalizeText(input.topic) || `${emp.name} · ${typeMeta?.label || decisionType}`,
      proposal: normalizeText(input.proposal),
      extraText: normalizeText(input.extraText),
      yearEnd,
      status: 'draft',
      engine,
      profileSnapshot: deepClone(profile),
      ruleVersions: rules.map((r) => ({ ruleId: r.id, version: r.version, title: r.title })),
      llm,
      review: {
        reviewerId: suggestedReviewer?.id || '',
        reviewerName: suggestedReviewer?.name || '',
        reviewerRole: suggestedReviewer?.title || typeMeta?.reviewerRole || '',
        status: 'pending',
        comments: [],
      },
      final: { action: '', note: '', decidedBy: '', decidedAt: '' },
      createdBy: actor,
      createdAt: nowISO(),
      updatedAt: nowISO(),
      timeline: [{ at: nowISO(), actor, action: 'create', message: '生成 AI 决策建议（草稿）' }],
    };
    st.decisions.unshift(decision);
    auditIn(st, {
      actor,
      action: 'decision.create',
      targetType: 'decision',
      targetId: decision.id,
      summary: `${code} ${decision.topic}：${engine.verdict}（置信度 ${engine.confidence}%）`,
    });
    return deepClone(decision);
  });
}

/** 重新评估：规则库更新后，可对已有建议单重跑引擎，保留旧结论到 revisions */
export async function reevaluateDecision(id, actor = 'admin') {
  const s = db();
  const d = s.decisions.find((x) => x.id === id);
  if (!d) throw notFound('建议单不存在');
  if (!['draft', 'rejected'].includes(d.status)) throw bad('只有草稿或已驳回的建议单可以重新评估');
  const emp = s.employees.find((e) => e.id === d.employeeId);
  if (!emp) throw notFound('员工不存在');
  const rules = rulesForScope(s.rules, d.decisionType);
  const rows = s.kpi.filter((r) => r.employeeId === emp.id);
  const profile = buildProfile(emp, rows, s.settings);
  const engine = evaluateDecision({
    employee: emp,
    profile,
    ruleList: rules,
    rulesRegistry: s.settings.decisionTypes,
    decisionType: d.decisionType,
    extraText: d.extraText || '',
    settings: s.settings,
  });
  const llm = await enhanceWithLLM({
    employee: emp,
    profile,
    decisionType: d.decisionType,
    engine,
    extraText: d.extraText || '',
    settings: s.settings,
  });
  return mutate((st) => {
    const target = st.decisions.find((x) => x.id === id);
    target.revisions = target.revisions || [];
    target.revisions.push({
      at: nowISO(),
      by: actor,
      engine: deepClone(target.engine),
      llm: deepClone(target.llm),
    });
    target.engine = engine;
    target.llm = llm;
    target.profileSnapshot = deepClone(profile);
    target.ruleVersions = rules.map((r) => ({ ruleId: r.id, version: r.version, title: r.title }));
    target.status = 'draft';
    target.review = { ...target.review, status: 'pending', comments: target.review.comments || [] };
    target.updatedAt = nowISO();
    target.timeline.push({ at: nowISO(), actor, action: 'reevaluate', message: `按最新规则库重新评估：${engine.verdict}` });
    auditIn(st, { actor, action: 'decision.reevaluate', targetType: 'decision', targetId: id, summary: `重跑建议单 ${target.code}` });
    return deepClone(target);
  });
}

/** 提交审核：把建议单发给协同审核人 */
export async function submitDecision(id, input = {}, actor = 'admin') {
  return mutate((s) => {
    const d = s.decisions.find((x) => x.id === id);
    if (!d) throw notFound('建议单不存在');
    if (d.status === 'in_review') throw bad('该建议单已在审核中');
    if (d.status === 'approved') throw bad('该建议单已审核通过并归档');
    let reviewer = null;
    if (input.reviewerId) reviewer = (s.reviewers || []).find((r) => r.id === input.reviewerId);
    if (!reviewer) reviewer = (s.reviewers || []).find((r) => r.id === d.review.reviewerId);
    if (!reviewer) reviewer = (s.reviewers || [])[0];
    if (!reviewer) throw bad('还没有配置审核人，请先在「审核人」中添加至少一位');

    // 统一自检：状态、审核人、硬约束、数据缺口
    const pre = runPreflight({ action: 'submit', decision: d, payload: { reviewerId: reviewer.id } });
    const blocking = pre.checks.filter((c) => c.level === 'block');
    if (blocking.length) {
      throw bad('提交前自检未通过', { violations: blocking });
    }

    d.status = 'in_review';
    d.review = {
      ...d.review,
      reviewerId: reviewer.id,
      reviewerName: reviewer.name,
      reviewerRole: reviewer.title || d.review.reviewerRole,
      status: 'pending',
      submittedAt: nowISO(),
      submittedBy: actor,
      note: normalizeText(input.note),
      comments: d.review.comments || [],
    };
    d.updatedAt = nowISO();
    d.timeline.push({
      at: nowISO(),
      actor,
      action: 'submit',
      message: `已提交审核人「${reviewer.name}」${input.note ? `：${normalizeText(input.note)}` : ''}`,
    });
    auditIn(s, {
      actor,
      action: 'decision.submit',
      targetType: 'decision',
      targetId: id,
      summary: `${d.code} 提交给审核人 ${reviewer.name}`,
    });
    return deepClone(d);
  });
}

/** 审核人动作：approve / reject / comment（comment 可带 finalAction & note） */
export async function reviewDecision(id, input, actor = 'admin') {
  const action = normalizeText(input.action);
  if (!['approve', 'reject', 'comment'].includes(action)) throw bad('审核动作不合法');
  return mutate((s) => {
    const d = s.decisions.find((x) => x.id === id);
    if (!d) throw notFound('建议单不存在');
    if (d.status === 'draft') throw bad('建议单尚未提交审核');
    if (d.status === 'closed' || d.status === 'approved') throw bad('该建议单已结束');

    // 统一自检：通过必须有决策结果、批注必须有内容
    const pre = runPreflight({
      action: 'review',
      decision: d,
      payload: { action, finalAction: input.finalAction, comment: input.comment },
    });
    const blocking = pre.checks.filter((c) => c.level === 'block');
    if (blocking.length) throw bad('审核前自检未通过', { violations: blocking });

    const comment = {
      at: nowISO(),
      actor,
      reviewerName: normalizeText(input.reviewerName) || d.review.reviewerName || actor,
      action,
      text: normalizeText(input.comment),
      finalAction: normalizeText(input.finalAction),
    };
    d.review.comments = [...(d.review.comments || []), comment];
    if (action === 'approve') {
      d.status = 'approved';
      d.review.status = 'approved';
      d.review.reviewedAt = nowISO();
      d.review.reviewedBy = actor;
      d.final = {
        action: normalizeText(input.finalAction) || d.engine?.verdict || '按建议执行',
        note: normalizeText(input.comment) || '审核人确认执行 AI 建议',
        decidedBy: actor,
        decidedAt: nowISO(),
      };
      d.timeline.push({ at: nowISO(), actor, action: 'approve', message: `审核通过，决策结果：${d.final.action}` });
      auditIn(s, { actor, action: 'decision.approve', targetType: 'decision', targetId: id, summary: `${d.code} 审核通过 → ${d.final.action}` });
    } else if (action === 'reject') {
      d.status = 'rejected';
      d.review.status = 'rejected';
      d.review.reviewedAt = nowISO();
      d.review.reviewedBy = actor;
      d.final = {
        action: normalizeText(input.finalAction) || '驳回，需补充材料后重新评估',
        note: normalizeText(input.comment),
        decidedBy: actor,
        decidedAt: nowISO(),
      };
      d.timeline.push({ at: nowISO(), actor, action: 'reject', message: `审核驳回${input.comment ? `：${normalizeText(input.comment)}` : ''}` });
      auditIn(s, { actor, action: 'decision.reject', targetType: 'decision', targetId: id, summary: `${d.code} 被驳回` });
    } else {
      d.timeline.push({ at: nowISO(), actor, action: 'comment', message: `审核批注：${normalizeText(input.comment)}` });
      auditIn(s, { actor, action: 'decision.comment', targetType: 'decision', targetId: id, summary: `${d.code} 新增审核批注` });
    }
    d.updatedAt = nowISO();
    return deepClone(d);
  });
}

/** 审核通过后，把结果「发送」给协同的审核人（落一份外发记录 + 状态闭环） */
export async function sendDecisionResult(id, input = {}, actor = 'admin') {
  return mutate((s) => {
    const d = s.decisions.find((x) => x.id === id);
    if (!d) throw notFound('建议单不存在');
    if (d.status !== 'approved') throw bad('只有审核通过的建议单可以发送结果');

    // 发送前统一自检：状态、决策结果、年终指标、硬约束、收件人
    const pre = runPreflight({ action: 'send', decision: d, payload: { to: input.to, channel: input.channel } });
    const blocking = pre.checks.filter((c) => c.level === 'block');
    if (blocking.length) throw bad('发送前自检未通过', { violations: blocking });

    const reviewer = (s.reviewers || []).find((r) => r.id === d.review.reviewerId) || null;
    const dispatch = {
      id: uid('dsp'),
      at: nowISO(),
      by: actor,
      to: {
        reviewerId: reviewer?.id || d.review.reviewerId || '',
        name: normalizeText(input.to) || reviewer?.name || d.review.reviewerName || '审核人',
        channel: normalizeText(input.channel) || reviewer?.email || reviewer?.phone || '站内消息',
        role: reviewer?.title || d.review.reviewerRole || '',
      },
      subject: `【决策结果】${d.code} ${d.topic}`,
      body: normalizeText(input.message) || buildResultMessage(d),
      acknowledged: false,
    };
    d.dispatches = [dispatch, ...(d.dispatches || [])];
    d.status = 'closed';
    d.updatedAt = nowISO();
    d.timeline.push({ at: nowISO(), actor, action: 'dispatch', message: `决策结果已发送给 ${dispatch.to.name}（${dispatch.to.channel}）` });
    auditIn(s, {
      actor,
      action: 'decision.dispatch',
      targetType: 'decision',
      targetId: id,
      summary: `${d.code} 决策结果发送至 ${dispatch.to.name}`,
    });
    return deepClone(d);
  });
}

function buildResultMessage(d) {
  const final = d.final || {};
  return [
    `${d.code}｜${d.topic}`,
    ``,
    `决策结论：${final.action || d.engine?.verdict || ''}`,
    `决策人：${final.decidedBy || d.review?.reviewedBy || ''}　时间：${final.decidedAt || ''}`,
    final.note ? `说明：${final.note}` : '',
    ``,
    `依据规则（${(d.ruleVersions || []).length} 条）：`,
    ...(d.ruleVersions || []).map((r) => `- ${r.title}（v${r.version}）`),
    ``,
    `请在收到后回复确认，如需调整请直接批注。`,
  ].filter(Boolean).join('\n');
}

export async function closeDecision(id, actor = 'admin') {
  return mutate((s) => {
    const d = s.decisions.find((x) => x.id === id);
    if (!d) throw notFound('建议单不存在');
    d.status = 'closed';
    d.updatedAt = nowISO();
    d.timeline.push({ at: nowISO(), actor, action: 'close', message: '人工归档' });
    auditIn(s, { actor, action: 'decision.close', targetType: 'decision', targetId: id, summary: `${d.code} 归档` });
    return deepClone(d);
  });
}

export function listDecisions({ status = '', employeeId = '', reviewerId = '' } = {}) {
  const s = db();
  let list = s.decisions.map(summarizeDecision);
  if (status) list = list.filter((d) => d.status === status);
  if (employeeId) list = list.filter((d) => d.employeeId === employeeId);
  if (reviewerId) {
    list = list.filter((d) => {
      const raw = s.decisions.find((x) => x.id === d.id);
      return raw?.review?.reviewerId === reviewerId;
    });
  }
  return {
    items: list,
    counts: DECISION_LIFECYCLE.reduce((acc, k) => {
      acc[k] = list.filter((d) => d.status === k).length;
      return acc;
    }, {}),
  };
}

export function decisionDetail(id) {
  const s = db();
  const d = s.decisions.find((x) => x.id === id);
  if (!d) throw notFound('建议单不存在');
  const emp = s.employees.find((e) => e.id === d.employeeId);
  return { ...deepClone(d), employee: emp ? deepClone(emp) : null };
}

/* ────────────────────────── 审核人 ────────────────────────── */

export function listReviewers() {
  const s = db();
  const open = s.decisions.filter((d) => d.status === 'in_review');
  return (s.reviewers || []).map((r) => ({
    ...r,
    inbox: open.filter((d) => d.review.reviewerId === r.id).length,
    decided: s.decisions.filter((d) => d.review?.reviewedBy === r.id && (d.status === 'approved' || d.status === 'rejected')).length,
  }));
}

export async function upsertReviewer(input, actor = 'admin') {
  const patch = {
    name: normalizeText(input.name),
    title: normalizeText(input.title),
    email: normalizeText(input.email),
    phone: normalizeText(input.phone),
    roles: Array.isArray(input.roles) ? input.roles.map(normalizeText) : splitTags(input.roles),
    active: input.active !== false,
    note: normalizeText(input.note),
  };
  if (!patch.name) throw bad('审核人姓名不能为空');
  return mutate((s) => {
    s.reviewers = s.reviewers || [];
    const existing = input.id ? s.reviewers.find((r) => r.id === input.id) : s.reviewers.find((r) => r.name === patch.name);
    if (existing) {
      Object.assign(existing, patch, { updatedAt: nowISO() });
      auditIn(s, { actor, action: 'reviewer.update', targetType: 'reviewer', targetId: existing.id, summary: `更新审核人 ${existing.name}` });
      return deepClone(existing);
    }
    const r = { id: uid('rev'), ...patch, createdAt: nowISO(), updatedAt: nowISO() };
    s.reviewers.push(r);
    auditIn(s, { actor, action: 'reviewer.create', targetType: 'reviewer', targetId: r.id, summary: `新增审核人 ${r.name}` });
    return deepClone(r);
  });
}

export async function deleteReviewer(id, actor = 'admin') {
  return mutate((s) => {
    const before = (s.reviewers || []).length;
    s.reviewers = (s.reviewers || []).filter((r) => r.id !== id);
    if (s.reviewers.length === before) throw notFound('审核人不存在');
    auditIn(s, { actor, action: 'reviewer.delete', targetType: 'reviewer', targetId: id, summary: '删除审核人' });
    return { ok: true };
  });
}

/* ────────────────────────── 设置 / 审计 ────────────────────────── */

export async function updateSettings(patch, actor = 'admin') {
  return mutate((s) => {
    const before = deepClone(s.settings);
    if (patch.company !== undefined) s.settings.company = normalizeText(patch.company);
    if (patch.hrOwner !== undefined) s.settings.hrOwner = normalizeText(patch.hrOwner);
    if (patch.onboarding) {
      s.settings.onboarding = {
        ...(s.settings.onboarding || {}),
        ...patch.onboarding,
      };
      if (patch.onboarding.done) s.settings.onboarding.completedAt = nowISO();
    }
    if (patch.feishu) {
      const prev = s.settings.feishu || {};
      s.settings.feishu = {
        ...prev,
        enabled: patch.feishu.enabled !== undefined ? Boolean(patch.feishu.enabled) : prev.enabled,
        appId: patch.feishu.appId !== undefined ? normalizeText(patch.feishu.appId) : prev.appId,
        appSecret: patch.feishu.appSecret !== undefined ? normalizeText(patch.feishu.appSecret) : prev.appSecret,
        baseURL: patch.feishu.baseURL !== undefined ? normalizeText(patch.feishu.baseURL) : prev.baseURL,
      };
    }
    if (patch.kpi) {
      if (Array.isArray(patch.kpi.dimensions) && patch.kpi.dimensions.length) {
        s.settings.kpi.dimensions = patch.kpi.dimensions.map((d) => ({
          key: normalizeText(d.key),
          label: normalizeText(d.label),
          weight: toNumber(d.weight, 10) ?? 10,
        })).filter((d) => d.key && d.label);
      }
      if (patch.kpi.monthTarget !== undefined) s.settings.kpi.monthTarget = toNumber(patch.kpi.monthTarget, 100) ?? 100;
    }
    if (patch.llm) {
      s.settings.llm = {
        ...s.settings.llm,
        enabled: patch.llm.enabled !== undefined ? Boolean(patch.llm.enabled) : s.settings.llm.enabled,
        baseURL: patch.llm.baseURL !== undefined ? normalizeText(patch.llm.baseURL) : s.settings.llm.baseURL,
        model: patch.llm.model !== undefined ? normalizeText(patch.llm.model) : s.settings.llm.model,
        apiKey: patch.llm.apiKey !== undefined ? normalizeText(patch.llm.apiKey) : s.settings.llm.apiKey,
        systemPrompt: patch.llm.systemPrompt !== undefined
          ? String(patch.llm.systemPrompt || '')
          : (s.settings.llm.systemPrompt || ''),
      };
    }
    if (Array.isArray(patch.decisionTypes) && patch.decisionTypes.length) {
      s.settings.decisionTypes = patch.decisionTypes.map((t) => ({
        key: normalizeText(t.key),
        label: normalizeText(t.label),
        reviewerRole: normalizeText(t.reviewerRole),
      })).filter((t) => t.key && t.label);
    }
    auditIn(s, {
      actor,
      action: 'settings.update',
      targetType: 'settings',
      summary: '更新系统设置',
      detail: { changed: Object.keys(patch) },
    });
    return { settings: maskSettings(s.settings), before: maskSettings(before) };
  });
}

/** 敏感字段脱敏后再返回给前端 */
function maskSettings(src) {
  const out = deepClone(src);
  const llm = { ...(out.llm || {}) };
  const key = llm.apiKey || '';
  llm.apiKeyMasked = key ? `${key.slice(0, 3)}****${key.slice(-4)}` : '';
  llm.apiKey = key ? `${key.slice(0, 3)}****${key.slice(-4)}` : '';
  llm.configured = llmConfigured(out);

  const feishu = { ...(out.feishu || {}) };
  const secret = feishu.appSecret || '';
  feishu.appSecretMasked = secret ? `${secret.slice(0, 3)}****${secret.slice(-2)}` : '';
  feishu.appSecret = secret ? `${secret.slice(0, 3)}****${secret.slice(-2)}` : '';
  feishu.configured = Boolean(feishu.appId && secret);

  out.llm = llm;
  out.feishu = feishu;
  return out;
}

export function publicSettings() {
  return maskSettings(db().settings);
}

export function auditLog({ limit = 200, action = '', actor = '' } = {}) {
  const s = db();
  let list = s.audit;
  if (action) list = list.filter((a) => a.action.startsWith(action));
  if (actor) list = list.filter((a) => a.actor === actor);
  return list.slice(0, clamp(limit, 1, 2000));
}

export function ruleVersionsOf(ruleId) {
  const s = db();
  return s.ruleVersions.filter((v) => v.ruleId === ruleId);
}

export function ruleDetail(id) {
  const s = db();
  const rule = s.rules.find((r) => r.id === id);
  if (!rule) throw notFound('规则不存在');
  return {
    rule,
    versions: s.ruleVersions.filter((v) => v.ruleId === id),
  };
}

export function listRules({ q = '', scope = '', type = '', status = '' } = {}) {
  const s = db();
  let list = [...s.rules];
  if (q) {
    const k = q.toLowerCase();
    list = list.filter((r) => [r.code, r.title, r.category, r.source, r.owner, r.rationale]
      .filter(Boolean).some((v) => String(v).toLowerCase().includes(k)));
  }
  if (scope) list = list.filter((r) => (r.scopes || []).includes(scope));
  if (type) list = list.filter((r) => r.type === type);
  if (status) list = list.filter((r) => r.status === status);
  list.sort((a, b) => (a.scopes?.[0] || '').localeCompare(b.scopes?.[0] || '') || (b.priority ?? 0) - (a.priority ?? 0));
  const all = s.rules;
  return {
    items: list,
    stats: {
      total: all.length,
      active: all.filter((r) => r.status === 'active').length,
      draft: all.filter((r) => r.status === 'draft').length,
      archived: all.filter((r) => r.status === 'archived').length,
      constraints: all.filter((r) => r.type === 'constraint').length,
    },
    scopes: Object.fromEntries(
      Object.keys(RULE_SCOPES)
        .map((k) => [k, all.filter((r) => (r.scopes || []).includes(k)).length]),
    ),
  };
}

/* ────────────────────────── 导入 / 导出 ────────────────────────── */

export async function importData(payload, actor = 'admin') {
  const parsed = parseImport(payload);
  const commit = payload.commit !== false;

  if (!commit) {
    return {
      preview: true,
      ...parsed,
      summary: {
        employees: parsed.employees.length,
        kpiRows: parsed.kpiRows.length,
        problems: parsed.problems.length,
      },
    };
  }

  return mutate((s) => {
    const created = [];
    const updated = [];
    const skipped = [];

    // 员工
    for (const e of parsed.employees) {
      const { _line, ...data } = e;
      let existing = null;
      if (data.employeeNo) existing = s.employees.find((x) => x.employeeNo === data.employeeNo);
      if (!existing && data.name) {
        const same = s.employees.filter((x) => x.name === data.name);
        if (same.length === 1) existing = same[0];
      }
      if (existing) {
        const merged = { ...existing, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== '' && v !== null && v !== undefined)) };
        Object.assign(existing, merged, { updatedAt: nowISO() });
        updated.push(existing.name);
      } else {
        const emp = {
          id: uid('emp'),
          ...data,
          tags: data.tags || [],
          createdAt: nowISO(),
          updatedAt: nowISO(),
        };
        s.employees.push(emp);
        created.push(emp.name);
      }
    }

    // KPI：工号优先，其次姓名唯一匹配
    for (const row of parsed.kpiRows) {
      const { _line, employeeName, ...data } = row;
      let emp = null;
      if (data.employeeNo) emp = s.employees.find((x) => x.employeeNo === data.employeeNo);
      if (!emp && employeeName) {
        const same = s.employees.filter((x) => x.name === employeeName);
        if (same.length === 1) emp = same[0];
      }
      if (!emp) {
        skipped.push({ line: _line, reason: `找不到员工「${employeeName || data.employeeNo}」，已跳过该 KPI 行` });
        continue;
      }
      const dims = data.dims && Object.values(data.dims).some((v) => v !== null && v !== undefined) ? data.dims : null;
      const record = {
        employeeId: emp.id,
        month: normalizeMonth(data.month),
        score: data.score,
        target: data.target ?? s.settings.kpi.monthTarget,
        rating: data.rating || '',
        attendance: data.attendance,
        workdays: data.workdays ?? 22,
        late: data.late ?? 0,
        absence: data.absence ?? 0,
        overtime: data.overtime ?? 0,
        projects: data.projects ?? null,
        dims,
        note: data.note || '',
        updatedAt: nowISO(),
      };
      const idx = s.kpi.findIndex((x) => x.employeeId === emp.id && normalizeMonth(x.month) === record.month);
      if (idx >= 0) {
        s.kpi[idx] = { ...s.kpi[idx], ...record };
      } else {
        s.kpi.push({ id: uid('kpi'), ...record });
      }
    }

    const summary = {
      employeesCreated: created.length,
      employeesUpdated: updated.length,
      kpiImported: parsed.kpiRows.length - skipped.length,
      kpiSkipped: skipped.length,
      problems: parsed.problems.length,
    };
    auditIn(s, {
      actor,
      action: 'import',
      targetType: 'import',
      summary: `导入 ${parsed.mode}：新增员工 ${summary.employeesCreated}，更新 ${summary.employeesUpdated}，KPI ${summary.kpiImported} 行`,
      detail: summary,
    });
    return {
      preview: false,
      mode: parsed.mode,
      summary,
      created,
      updated,
      skipped,
      problems: parsed.problems,
    };
  });
}

/* ────────────────────────── 规则模板 / 首次引导 / 飞书导入 ────────────────────────── */

/**
 * 把「行业通用规则模板」写进规则库并直接发布。
 * 模板来自 server/defaultRules.js，是市面常见做法，不是某家公司的制度，
 * 因此界面上会明确提示需要 HR 按本公司制度修改。
 */
export async function applyRuleTemplates(templates, codes, actor = 'admin') {
  const wanted = Array.isArray(codes) && codes.length
    ? templates.filter((tpl) => codes.includes(tpl.code))
    : templates;
  if (!wanted.length) throw bad('没有可应用的规则模板');

  const created = [];
  for (const tpl of wanted) {
    // 已存在同编号规则则跳过，避免重复应用
    if (db().rules.some((r) => r.code === tpl.code && r.status !== 'archived')) continue;
    const rule = await createRule({ ...tpl, reason: '应用通用规则模板' }, actor);
    await publishRule(rule.id, actor, '应用通用规则模板后自动发布');
    created.push({ id: rule.id, code: tpl.code, title: tpl.title });
  }
  return { applied: created.length, skipped: wanted.length - created.length, items: created };
}

/** 飞书同步：按工号（或姓名+邮箱）去重后写入员工库 */
export async function importEmployees(rows, actor = 'admin', source = 'import') {
  const incoming = (rows || [])
    .map((r) => ({ ...r.employee, _raw: r.raw }))
    .filter((e) => e.name || e.employeeNo);
  if (!incoming.length) throw bad('没有可导入的员工数据');

  return mutate((s) => {
    const created = [];
    const updated = [];
    for (const e of incoming) {
      const { _raw, ...patch } = e;
      let existing = null;
      if (patch.employeeNo) existing = s.employees.find((x) => x.employeeNo === patch.employeeNo);
      if (!existing && patch.email) existing = s.employees.find((x) => x.email && x.email === patch.email);
      if (!existing && patch.name) {
        const same = s.employees.filter((x) => x.name === patch.name);
        if (same.length === 1) existing = same[0];
      }
      if (existing) {
        Object.assign(existing, Object.fromEntries(
          Object.entries(patch).filter(([, v]) => v !== '' && v !== null && v !== undefined),
        ), { updatedAt: nowISO() });
        updated.push(existing.name);
      } else {
        s.employees.push({
          id: uid('emp'),
          ...patch,
          createdAt: nowISO(),
          updatedAt: nowISO(),
        });
        created.push(patch.name || patch.employeeNo);
      }
    }
    s.settings.feishu = {
      ...(s.settings.feishu || {}),
      lastSyncAt: nowISO(),
      lastSyncCount: incoming.length,
    };
    auditIn(s, {
      actor,
      action: `employee.sync.${source}`,
      targetType: 'employee',
      summary: `从${source === 'feishu' ? '飞书' : '文件'}同步员工：新增 ${created.length}，更新 ${updated.length}`,
      detail: { created: created.length, updated: updated.length },
    });
    return { created: created.length, updated: updated.length, names: [...created, ...updated] };
  });
}

/* ────────────────────────── 制度文件 → 规则草稿 / 规则文档 / 用户中心 ────────────────────────── */

/**
 * 把制度文件的条款写成「规则草稿」。
 * 类型固定为 guidance（操作指引）：因为自然语言条款推不出条件表达式，
 * 强行编条件等于造假；草稿状态不参与决策，等 HR 补全条件后发布。
 */
export async function createRulesFromClauses(items, sourceName, actor = 'admin') {
  const list = (items || [])
    .map((it) => ({
      title: normalizeText(it.title),
      body: normalizeText(it.body),
    }))
    .filter((it) => it.title || it.body);
  if (!list.length) throw bad('没有可导入的条款');
  if (list.length > 200) throw bad('单次最多导入 200 条条款，请拆分文件');

  return mutate((s) => {
    const created = [];
    for (const it of list) {
      s.seq.rule = (s.seq.rule || 0) + 1;
      const rule = {
        id: uid('rule'),
        code: `R-${String(s.seq.rule).padStart(3, '0')}`,
        title: it.title || `制度条款 ${s.seq.rule}`,
        type: 'guidance',
        scopes: ['promotion', 'salary', 'pip', 'warning', 'termination', 'recognize', 'transfer'],
        category: '制度文件',
        priority: 40,
        weight: 0,
        polarity: 'for',
        when: { kind: 'cmp', left: 'emp.status', op: '==', right: 'const:active' },
        action: { kind: 'advice', advice: it.body },
        rationale: it.body,
        source: sourceName || '上传的制度文件',
        owner: '',
        effectiveFrom: nowISO().slice(0, 10),
        note: '由制度文件自动拆分生成，需补全触发条件后发布',
        status: 'draft',
        legal: false,
        version: 0,
        createdAt: nowISO(),
        createdBy: actor,
        updatedAt: nowISO(),
        updatedBy: actor,
      };
      s.rules.unshift(rule);
      s.seq.version = (s.seq.version || 0) + 1;
      s.ruleVersions.unshift({
        id: uid('ver'),
        ruleId: rule.id,
        version: 0,
        action: 'create',
        status: 'draft',
        snapshot: deepClone(rule),
        changes: [],
        actor,
        reason: `从制度文件导入：${sourceName || '未命名文件'}`,
        at: nowISO(),
      });
      created.push({ id: rule.id, code: rule.code, title: rule.title });
    }
    auditIn(s, {
      actor,
      action: 'rule.importText',
      targetType: 'rule',
      summary: `从「${sourceName || '制度文件'}」生成 ${created.length} 条规则草稿`,
    });
    return { created: created.length, items: created };
  });
}

/** 把当前规则库整理成一份正式的规则文档（Markdown） */
export function buildRuleDocument(onlyActive = true) {
  const s = db();
  const rules = onlyActive ? s.rules.filter((r) => r.status === 'active') : s.rules;
  const grouped = new Map();
  for (const r of rules) {
    const key = (r.scopes || [])[0] || 'other';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(r);
  }
  const scopeName = (k) => ({
    promotion: '晋升', salary: '调薪', pip: '绩效改进', warning: '纪律处分',
    termination: '解除劳动合同', recognize: '评优表彰', transfer: '调岗转岗', profile: '画像', other: '其他',
  }[k] || k);

  const lines = [];
  lines.push(`# ${s.settings.company || '本公司'} 人力资源规则文档`);
  lines.push('');
  lines.push(`- 生成时间：${nowISO().slice(0, 16).replace('T', ' ')}`);
  lines.push(`- 规则数量：${rules.length} 条（仅已发布规则${onlyActive ? '' : '，含草稿'}）`);
  lines.push('- 本文档由 HRPro 规则库自动生成，可作为制度草案或评审附件');
  lines.push('');

  for (const [scope, list] of grouped) {
    lines.push(`## ${scopeName(scope)}`);
    lines.push('');
    list.forEach((r, i) => {
      lines.push(`### ${i + 1}. ${r.title}`);
      lines.push('');
      if (r.source) lines.push(`- 依据：${r.source}`);
      if (r.rationale) lines.push(`- 说明：${r.rationale}`);
      const typeName = { score: '评分规则', constraint: '硬约束', guidance: '操作指引' }[r.type] || r.type;
      lines.push(`- 类型：${typeName}${r.type === 'score' ? `（权重 ${r.weight}）` : ''}`);
      if (r.action?.advice) lines.push(`- 处置：${r.action.advice}`);
      if (r.when && r.type !== 'guidance') {
        lines.push(`- 触发条件：${describeCondition(r.when)}`);
      }
      lines.push('');
    });
  }

  if (!rules.length) {
    lines.push('> 当前没有已发布的规则。请先在「管理规则库」应用模板或新建规则。');
    lines.push('');
  }

  return { markdown: lines.join('\n'), count: rules.length };
}

/* ── 用户中心 ── */

export function meProfile() {
  const s = db();
  const me = s.settings.me || { name: '', title: '', email: '' };
  const mine = (s.audit || []).filter((a) => a.actor && me.name && a.actor.includes(me.name));
  const myDecisions = s.decisions.filter((d) => me.name && String(d.createdBy).includes(me.name));
  return {
    me,
    projects: s.settings.projects || [],
    company: s.settings.company,
    hrOwner: s.settings.hrOwner,
    stats: {
      decisions: myDecisions.length,
      pending: myDecisions.filter((d) => d.status === 'in_review').length,
      approved: myDecisions.filter((d) => d.status === 'approved' || d.status === 'closed').length,
      actions: mine.length,
      projects: (s.settings.projects || []).length,
    },
    recent: mine.slice(0, 10).map((a) => ({ at: a.at, action: a.action, summary: a.summary })),
  };
}

export function updateMe({ me = {}, projects } = {}, actor = 'admin') {
  return mutate((s) => {
    s.settings.me = {
      ...(s.settings.me || {}),
      ...(me.name !== undefined ? { name: normalizeText(me.name) } : {}),
      ...(me.title !== undefined ? { title: normalizeText(me.title) } : {}),
      ...(me.email !== undefined ? { email: normalizeText(me.email) } : {}),
    };
    if (Array.isArray(projects)) {
      s.settings.projects = projects
        .map((p) => ({
          id: p.id || uid('prj'),
          name: normalizeText(p.name),
          role: normalizeText(p.role),
          status: normalizeText(p.status) || 'ongoing',
          startDate: normalizeText(p.startDate),
          endDate: normalizeText(p.endDate),
          note: normalizeText(p.note),
        }))
        .filter((p) => p.name);
    }
    auditIn(s, {
      actor,
      action: 'settings.me',
      targetType: 'profile',
      summary: `更新个人资料：${s.settings.me.name || '未命名'}`,
    });
    return { me: s.settings.me, projects: s.settings.projects };
  });
}

/* ── 对话式分析：根据已录入数据生成可追溯报告 ── */

/**
 * 针对某员工的问题生成报告。正文只讲结论与依据（不写编号），
 * 规则编号/版本/条件/数据点等可追溯信息全部放进 appendix。
 */
export function analyzeEmployee({ employeeId, question = '', lang = 'zh' } = {}) {
  const en = lang === 'en';
  const s = db();
  const emp = findEmp(s, employeeId);
  if (!emp) throw notFound('员工不存在');

  const rows = s.kpi.filter((r) => r.employeeId === emp.id);
  const profile = buildProfile(emp, rows, s.settings);
  const activeRules = rulesForScope(usableRules(s.rules), 'feedback');
  const engine = evaluateDecision({
    employee: emp,
    profile,
    ruleList: activeRules,
    rulesRegistry: s.settings.decisionTypes,
    decisionType: 'feedback',
    extraText: '',
    settings: s.settings,
  });

  const target = s.settings.kpi.monthTarget;
  const sections = [];

  // 1) 结论
  const findings = [];
  if (profile.dataPoints === 0) {
    findings.push(en
      ? 'This employee has no monthly KPI records, so performance cannot be judged; only the employee record is available.'
      : '这位员工目前没有任何月度 KPI 记录，绩效层面无法判断，只能依据档案信息。');
  } else {
    const delta = profile.trendDelta;
    const signZh = delta > 0 ? '上行' : delta < 0 ? '下滑' : '基本持平';
    const signEn = delta > 0 ? 'upward' : delta < 0 ? 'downward' : 'flat';
    findings.push(en
      ? `3-month average ${profile.last3Avg} (target ${profile.target ?? target}), trend ${signEn}${delta ? ` (${delta > 0 ? '+' : ''}${delta})` : ''}.`
      : `近 3 个月均分 ${profile.last3Avg}（目标 ${profile.target ?? target}），趋势${signZh}${delta ? `（${delta > 0 ? '+' : ''}${delta}）` : ''}。`);
    if (profile.consecutiveBelow >= 2) {
      findings.push(en
        ? `Below target for ${profile.consecutiveBelow} months in a row — talk now and agree on improvement goals.`
        : `已连续 ${profile.consecutiveBelow} 个月低于目标，需要立即沟通并明确改进目标。`);
    }
    if (profile.stability > target * 0.12) {
      findings.push(en
        ? `Results are volatile (variation ${profile.stability}); goals or resources may be unstable.`
        : `月度波动较大（波动值 ${profile.stability}），目标或资源可能不稳定。`);
    }
  }
  sections.push({ id: 'headline', title: en ? 'Summary' : '结论', items: findings.map((f) => ({ text: f })) });

  // 2) 指标解读
  {
    const items = [];
    if (profile.dataPoints) {
      items.push(en
        ? { label: '3-month average', value: `${profile.last3Avg}`, note: `Target ${target}, ${profile.last3Avg >= target ? 'on target' : 'below target'}` }
        : { label: '近 3 月均分', value: `${profile.last3Avg}`, note: `目标 ${target}，${profile.last3Avg >= target ? '达标' : '未达标'}` });
      items.push(en
        ? { label: 'Latest month', value: `${profile.latest ?? '—'}`, note: profile.latest >= target ? 'On target' : 'Below target' }
        : { label: '最近月度', value: `${profile.latest ?? '—'}`, note: profile.latest >= target ? '当月达标' : '当月未达标' });
      items.push(en
        ? { label: 'Trend', value: profile.trend === 'up' ? 'Rising' : profile.trend === 'down' ? 'Declining' : profile.trend === 'flat' ? 'Flat' : 'Not enough data', note: `Change ${profile.trendDelta > 0 ? '+' : ''}${profile.trendDelta}` }
        : { label: '趋势', value: profile.trend === 'up' ? '上行' : profile.trend === 'down' ? '下滑' : profile.trend === 'flat' ? '持平' : '数据不足', note: `环比 ${profile.trendDelta > 0 ? '+' : ''}${profile.trendDelta} 分` });
      items.push(en
        ? { label: 'Volatility', value: `variation ${profile.stability}`, note: profile.stability > 12 ? 'Volatile' : 'Acceptable' }
        : { label: '波动幅度', value: `波动值 ${profile.stability}`, note: profile.stability > 12 ? '波动偏大' : '波动可接受' });
      items.push(en
        ? { label: 'Attendance', value: `${profile.attendanceRate}%`, note: profile.attendanceRate < 92 ? 'Below the 92% watch line' : 'Normal' }
        : { label: '出勤率', value: `${profile.attendanceRate}%`, note: profile.attendanceRate < 92 ? '低于关注线 92%' : '正常' });
      items.push(en
        ? { label: 'Data coverage', value: `${profile.dataPoints} months`, note: profile.dataPoints < 3 ? 'Small sample — treat with care' : `${profile.months[0]} to ${profile.months[profile.months.length - 1]}` }
        : { label: '数据覆盖', value: `${profile.dataPoints} 个月`, note: profile.dataPoints < 3 ? '样本偏少，结论仅供参考' : `覆盖 ${profile.months[0]} 至 ${profile.months[profile.months.length - 1]}` });
    } else {
      items.push(en
        ? { label: 'Monthly data', value: 'None', note: 'Add or import KPI first' }
        : { label: '月度数据', value: '无', note: '需要先录入或导入 KPI' });
    }
    sections.push({ id: 'indicators', title: en ? 'What the metrics show' : '指标能读出什么', items });
  }

  // 3) 发现的问题
  const issues = [];
  const gapCodes = new Set(engine.dataGaps.map((g) => g.code));
  for (const gap of engine.dataGaps) {
    issues.push({
      title: en ? (gap.messageEn || gap.message) : gap.message,
      level: gap.severity === 'high' ? 'bad' : gap.severity === 'medium' ? 'warn' : 'info',
      note: en ? (gap.howToFixEn || gap.howToFix) : gap.howToFix,
    });
  }
  for (const act of engine.managementActions) {
    if (act.code === 'steady') continue;
    // 与数据缺口重复的动作不再重复列一遍
    if ((act.code === 'data.stale' && gapCodes.has('kpi.stale')) || (act.code === 'data.first' && gapCodes.has('kpi.none'))) continue;
    issues.push({
      title: en ? (act.titleEn || act.title) : act.title,
      level: act.priority === 1 ? 'bad' : act.priority === 2 ? 'warn' : 'info',
      note: en ? (act.reasonEn || act.reason) : act.reason,
    });
  }
  sections.push({ id: 'issues', title: en ? 'Issues found' : '发现的问题', items: issues });

  // 4) 建议动作
  sections.push({
    id: 'actions',
    title: en ? 'Suggested actions' : '建议动作',
    items: engine.managementActions.map((a) => ({
      title: en ? (a.titleEn || a.title) : a.title,
      note: en ? (a.actionEn || a.action) : a.action,
      owner: en ? (a.ownerEn || a.owner) : a.owner,
      timing: en ? (a.timingEn || a.timing) : a.timing,
      priority: a.priority,
    })),
  });

  // 附录：可追溯信息（正文不出现编号与版本）
  const appendix = {
    employee: { id: emp.id, name: emp.name, employeeNo: emp.employeeNo, department: emp.department, role: emp.role },
    dataPoints: {
      months: profile.months,
      series: profile.series.map((x) => ({ month: x.month, score: x.score, target: x.target, attendance: x.attendance })),
      last3Avg: profile.last3Avg,
      trend: profile.trend,
      trendDelta: profile.trendDelta,
      stability: profile.stability,
      attendanceRate: profile.attendanceRate,
      departureRisk: profile.departureRisk,
      riskParts: profile.riskParts,
    },
    ruleHits: engine.hits.map((h) => ({
      code: h.ruleCode,
      title: h.title,
      version: h.version,
      call: h.call,
      weight: h.weight,
      explanation: h.explanation,
      trace: h.trace,
    })),
    gaps: engine.dataGaps,
    generatedAt: nowISO(),
    policyVersion: POLICY_VERSION,
  };

  return {
    employee: { id: emp.id, name: emp.name, department: emp.department, role: emp.role },
    question: String(question || ''),
    sections,
    appendix,
  };
}

/* ── KPI 评分细则 ── */

/** 供「设置」与「首次配置」展示的评分细则：权重、公式、维度来源 */
export function kpiScoringInfo(lang = 'zh') {
  const en = lang === 'en';
  const s = db();
  const dims = (s.settings.kpi.dimensions || []).map((d) => ({ key: d.key, label: d.label, weight: d.weight }));
  const total = dims.reduce((a, d) => a + (Number(d.weight) || 0), 0) || 1;
  return {
    monthTarget: s.settings.kpi.monthTarget,
    dimensions: dims.map((d) => ({ ...d, share: Math.round(((Number(d.weight) || 0) / total) * 100) })),
    totalWeight: total,
    formula: en
      ? [
          { key: 'weighted', text: 'Overall score = Σ(dimension score × weight) ÷ Σweights; dimension scores range 0–120.' },
          { key: 'sources', text: 'Performance takes the average of all months; expertise / collaboration / growth take the latest month detail; attendance takes the average attendance rate.' },
          { key: 'fallback', text: 'Missing dimensions fall back to the record baseline score, then a neutral 60; no attendance records count as 100%.' },
          { key: 'scope', text: 'Weights only affect the overall profile score and radar; they do not change monthly KPI scores or the on-target judgement (still based on target).' },
        ]
      : [
          { key: 'weighted', text: '加权画像分 = Σ(维度分 × 维度权重) ÷ Σ权重；维度分范围 0–120。' },
          { key: 'sources', text: '业绩产出取全部月份均值；专业能力/协作沟通/成长潜力取最近一个月的 KPI 明细；出勤纪律取各月出勤率均值。' },
          { key: 'fallback', text: '维度缺数据时先用档案里的基础绩效分，再没有按 60 分中性值；没有出勤记录按 100% 计。' },
          { key: 'scope', text: '权重只影响画像与雷达的综合分，不改变每月原始 KPI 分数，也不改变达标判定（达标仍按目标分）。' },
        ],
    guides: SCORE_GUIDES['kpi.radar'],
  };
}

/* ── KPI 权重推荐 ── */

const DEFAULT_WEIGHTS = { performance: 30, ability: 20, collaboration: 20, attendance: 15, growth: 15 };

function normalizeWeights(map) {
  const keys = Object.keys(map);
  const total = keys.reduce((a, k) => a + Math.max(0, Number(map[k]) || 0), 0);
  if (!total) return { ...DEFAULT_WEIGHTS };
  const out = {};
  let sum = 0;
  for (const k of keys) {
    out[k] = Math.round((Math.max(0, Number(map[k]) || 0) / total) * 100);
    sum += out[k];
  }
  // 补齐四舍五入误差，加到最大项
  const diff = 100 - sum;
  if (diff) {
    const top = keys.reduce((a, b) => (out[a] >= out[b] ? a : b));
    out[top] += diff;
  }
  return out;
}

/**
 * 推荐 KPI 权重：先看数据覆盖，再看区分度；配置了大模型可让它给一版并说明理由。
 * 返回 { weights, rationale[], source, coverage }
 */
export async function suggestKpiWeights({ useLLM = false } = {}) {
  const s = db();
  const dims = s.settings.kpi.dimensions || [];
  const keys = dims.map((d) => d.key);
  const staff = s.employees;
  const n = staff.length || 1;

  const rows = s.kpi;
  const withAttendance = staff.filter((e) => rows.some((r) => r.employeeId === e.id && r.attendance !== null && r.attendance !== undefined)).length;
  const withDims = staff.filter((e) => rows.some((r) => r.employeeId === e.id && r.dims && (r.dims.ability !== undefined || r.dims.collaboration !== undefined || r.dims.growth !== undefined))).length;

  const attendanceCov = withAttendance / n;
  const dimsCov = withDims / n;

  const base = { ...DEFAULT_WEIGHTS, ...Object.fromEntries(keys.map((k) => [k, DEFAULT_WEIGHTS[k] ?? 10])) };
  const rationale = [];
  let weights = { ...base };

  if (!staff.length) {
    return {
      weights: normalizeWeights(Object.fromEntries(keys.map((k) => [k, base[k] ?? 10]))),
      rationale: ['还没有员工数据，先使用默认权重；导入员工与 KPI 后可在设置里重新推荐。'],
      source: 'default',
      coverage: { employees: 0, kpiRows: rows.length, attendance: 0, detailDims: 0 },
    };
  }

  rationale.push(`共 ${staff.length} 名员工、${rows.length} 条月度记录；出勤覆盖 ${Math.round(attendanceCov * 100)}%，明细维度覆盖 ${Math.round(dimsCov * 100)}%。`);

  if (attendanceCov < 0.5 && weights.attendance) {
    rationale.push('出勤数据覆盖不足一半，降低「出勤纪律」权重，避免缺失数据主导分数。');
    const moved = Math.round((weights.attendance - 5) / 2);
    weights.attendance = 5;
    weights.performance += moved;
    weights.ability += moved;
  }
  if (dimsCov < 0.5 && weights.ability) {
    rationale.push('多数员工没有录入专业能力/协作/成长明细，这三项默认回退为均值，权重下调。');
    for (const k of ['ability', 'collaboration', 'growth']) {
      if (weights[k] > 10) {
        const moved = weights[k] - 10;
        weights[k] = 10;
        weights.performance += Math.round(moved / 2);
        weights.collaboration += Math.round(moved / 4);
        weights.growth += Math.round(moved / 4);
      }
    }
  }

  // 区分度：只有当该维度确有明细数据时，才按员工间差异加权（否则回退值会制造假差异）
  const profiles = buildProfiles(staff, rows, s.settings);
  const detailKeys = new Set();
  for (const r of rows) {
    if (!r.dims || typeof r.dims !== 'object') continue;
    for (const k of ['ability', 'collaboration', 'growth']) {
      if (r.dims[k] !== undefined && r.dims[k] !== null) detailKeys.add(k);
    }
  }
  const values = {};
  for (const p of profiles.values()) {
    for (const d of (p.radar || [])) (values[d.key] ||= []).push(d.value);
  }
  for (const k of keys) {
    const hasRealData = k === 'performance' || k === 'attendance' || detailKeys.has(k);
    if (!hasRealData) continue;
    const arr = values[k] || [];
    if (arr.length < 3) continue;
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    const sd = Math.sqrt(arr.reduce((a, b) => a + (b - mean) ** 2, 0) / arr.length);
    if (sd > 12) {
      weights[k] = (weights[k] || 0) + 3;
      rationale.push(`「${dims.find((d) => d.key === k)?.label || k}」在员工间差异较大（标准差 ${sd.toFixed(1)}），权重 +3。`);
    }
  }

  weights = normalizeWeights(Object.fromEntries(keys.map((k) => [k, weights[k] ?? 10])));
  rationale.push('已归一化到 100 分制；权重只在维度之间分配，不改变员工的原始 KPI 分数。');

  let source = 'heuristic';

  if (useLLM && llmConfigured(s.settings)) {
    try {
      const llm = s.settings.llm;
      const dimLines = dims.map((d) => `- ${d.key}（${d.label}）：当前权重 ${d.weight}`).join('\n');
      const resp = await fetch(`${String(llm.baseURL).replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${llm.apiKey}` },
        body: JSON.stringify({
          model: llm.model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: '你是 HR 绩效体系设计助手。只输出 JSON：{"weights":{"维度key":数字},"rationale":["一句话理由"]}。权重总和必须是 100，且只能给给定的维度 key。' },
            { role: 'user', content: `员工 ${staff.length} 人，月度记录 ${rows.length} 条，出勤覆盖 ${Math.round(attendanceCov * 100)}%，明细维度覆盖 ${Math.round(dimsCov * 100)}%。\n维度：\n${dimLines}\n请给出更适合这家公司的权重分配与理由。` },
          ],
        }),
        signal: AbortSignal.timeout(30000),
      });
      const json = await resp.json();
      const content = json?.choices?.[0]?.message?.content || '';
      const parsed = JSON.parse(String(content).replace(/^```json\s*|\s*```$/g, ''));
      const w = parsed?.weights || {};
      const picked = Object.fromEntries(keys.map((k) => [k, Number(w[k]) || base[k] || 10]));
      if (Object.values(picked).some((v) => v > 0)) {
        weights = normalizeWeights(picked);
        rationale.unshift(...(Array.isArray(parsed?.rationale) ? parsed.rationale.slice(0, 4).map(String) : []));
        source = 'llm';
      }
    } catch (err) {
      rationale.push(`大模型推荐失败（${err.message}），已改用规则推荐。`);
    }
  }

  return {
    weights,
    rationale,
    source,
    coverage: { employees: staff.length, kpiRows: rows.length, attendance: Math.round(attendanceCov * 100), detailDims: Math.round(dimsCov * 100) },
  };
}

/* ── 例外审批留痕 ── */

/** 硬约束命中时，登记一次例外审批（谁批的、为什么），写入决策单与审计 */
export async function addDecisionException(id, input = {}, actor = 'admin') {
  const reason = normalizeText(input.reason);
  const approver = normalizeText(input.approver);
  if (!reason) throw bad('请填写例外理由（为什么规则红线不适用本次情形）');
  if (!approver) throw bad('请填写批准人（谁同意了这次例外）');
  return mutate((s) => {
    const d = s.decisions.find((x) => x.id === id);
    if (!d) throw notFound('建议单不存在');
    const rec = {
      id: uid('exc'),
      at: nowISO(),
      by: actor,
      approver,
      reason,
    };
    d.exceptions = [rec, ...(d.exceptions || [])];
    d.updatedAt = nowISO();
    d.timeline.push({ at: nowISO(), actor, action: 'exception', message: `登记例外审批：${approver} 同意 —— ${reason}` });
    auditIn(s, {
      actor,
      action: 'decision.exception',
      targetType: 'decision',
      targetId: id,
      summary: `${d.code} 登记例外审批（批准人 ${approver}）`,
      detail: { approver, reason },
    });
    return deepClone(d);
  });
}

/* ── 团队管理动作清单 ── */

/** 每个人当前最该做的管理动作，按优先级排序 */
export function teamActions() {
  const s = db();
  const profiles = buildProfiles(s.employees, s.kpi, s.settings);
  const list = s.employees.map((emp) => {
    const p = profiles.get(emp.id);
    const actions = suggestManagementActions(emp, p);
    return {
      id: emp.id,
      name: emp.name,
      employeeNo: emp.employeeNo,
      department: emp.department,
      role: emp.role,
      last3Avg: p.last3Avg,
      trend: p.trend,
      departureRisk: p.departureRisk,
      dataPoints: p.dataPoints,
      priority: actions[0]?.priority ?? 3,
      topAction: actions[0] || null,
      actions,
    };
  });
  list.sort((a, b) => a.priority - b.priority || b.departureRisk - a.departureRisk || a.last3Avg - b.last3Avg);
  return {
    items: list,
    counts: {
      urgent: list.filter((x) => x.priority === 1).length,
      soon: list.filter((x) => x.priority === 2).length,
      routine: list.filter((x) => x.priority === 3).length,
    },
  };
}

export function exportEmployeesCsv() {  const s = db();
  const profiles = buildProfiles(s.employees, s.kpi, s.settings);
  const headers = ['工号', '姓名', '部门', '岗位', '职级', '入职日期', '状态', '月薪', '近3月均分', '最近月度', '趋势', '出勤率', '离职风险'];
  const lines = [headers.join(',')];
  for (const e of s.employees) {
    const p = profiles.get(e.id);
    const row = [
      e.employeeNo, e.name, e.department, e.role, e.level, e.hireDate, e.status, e.currentSalary ?? '',
      p.last3Avg, p.latest ?? '', p.trend, p.attendanceRate, p.departureRisk,
    ].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`);
    lines.push(row.join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function overview() {
  const s = db();
  const dash = kpiDashboard();
  const decisions = listDecisions();
  return {
    company: s.settings.company,
    onboarding: s.settings.onboarding || { done: false },
    needsSetup: {
      rules: s.rules.length === 0,
      employees: s.employees.length === 0,
      reviewers: (s.reviewers || []).length === 0,
      company: !s.settings.company,
    },
    stats: {
      headcount: dash.stats.headcount,
      departments: dash.departments.length,
      rules: s.rules.length,
      activeRules: s.rules.filter((r) => r.status === 'active').length,
      drafts: s.rules.filter((r) => r.status === 'draft').length,
      pendingReviews: decisions.counts.in_review || 0,
      approved: decisions.counts.approved || 0,
      decisions: s.decisions.length,
      avgLast3: dash.stats.avgLast3,
      passRate: dash.stats.passRate,
      highRisk: dash.stats.highRisk,
      kpiCoverage: dash.stats.kpiCoverage,
    },
    monthlyTrend: dash.monthlyTrend,
    departments: dash.departments,
    distribution: dash.distribution,
    watchlist: dash.watchlist,
    recentDecisions: decisions.items.slice(0, 5),
    recentAudit: s.audit.slice(0, 10),
    llm: { configured: llmConfigured(s.settings), model: s.settings.llm.model, enabled: s.settings.llm.enabled },
  };
}

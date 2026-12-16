import { auditIn, db, mutate } from './db.js';
import {
  avg,
  bad,
  clamp,
  deepClone,
  diffObjects,
  monthsBetween,
  nowISO,
  notFound,
  normalizeMonth,
  normalizeText,
  round,
  toNumber,
  uid,
} from './util.js';

/* ────────────────────────── 规则 DSL 定义 ────────────────────────── */

export const RULE_TYPES = {
  score: '评分规则',
  constraint: '硬约束（一票否决 / 风险提示）',
  guidance: '操作指引（给 HR 的处置建议）',
};

export const RULE_SCOPES = {
  feedback: '反馈沟通',
  oneOnOne: '单独交流',
  coaching: '辅导计划',
  goal: '目标澄清',
  support: '资源与协作支持',
  retention: '留才沟通',
  pip: '绩效改进计划',
  promotion: '晋升（年终）',
  salary: '调薪（年终）',
  warning: '纪律处分（年终）',
  termination: '解除劳动合同（年终）',
  recognize: '评优表彰（年终）',
  transfer: '调岗/转岗（年终）',
  profile: '员工画像标签',
};

/** 日常管理动作：不需要审批链，直接由 HR / 主管执行 */
export const MANAGEMENT_SCOPES = ['feedback', 'oneOnOne', 'coaching', 'goal', 'support', 'retention'];

/** 重大人事变动：必须先在年终校准里输入指标 */
export const YEAR_END_SCOPES = ['promotion', 'salary', 'warning', 'termination', 'recognize', 'transfer'];

export const COMPARE_OPS = {
  '>': '大于',
  '>=': '大于等于',
  '<': '小于',
  '<=': '小于等于',
  '==': '等于',
  '!=': '不等于',
  between: '介于',
  in: '属于',
  includes: '包含',
  notIncludes: '不包含',
};

const TYPE_LABEL = (t) => RULE_TYPES[t] || t;

/* ────────────────────────── 条件求值 ────────────────────────── */

export function resolveRef(expr, facts) {
  if (expr === null || expr === undefined) return undefined;
  if (typeof expr !== 'string') return expr;
  const s = expr.trim();
  if (s.startsWith('const:')) {
    const body = s.slice(6);
    if (body === 'true') return true;
    if (body === 'false') return false;
    const n = Number(body);
    return Number.isFinite(n) && body !== '' ? n : body;
  }
  if (!s.startsWith('emp.') && !s.startsWith('kpi.')) return s;
  const parts = s.split('.');
  let cur = facts;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[p];
  }
  return cur;
}

function cmp(left, op, right, right2) {
  const bothNum = typeof left === 'number' && typeof right === 'number';
  if (bothNum || ['>', '>=', '<', '<=', 'between'].includes(op)) {
    const l = toNumber(left, NaN);
    const r = toNumber(right, NaN);
    if (Number.isNaN(l) || Number.isNaN(r)) return false;
    switch (op) {
      case '>': return l > r;
      case '>=': return l >= r;
      case '<': return l < r;
      case '<=': return l <= r;
      case '==': return l === r;
      case '!=': return l !== r;
      case 'between': {
        const r2 = toNumber(right2, NaN);
        if (Number.isNaN(r2)) return false;
        return l >= Math.min(r, r2) && l <= Math.max(r, r2);
      }
      default: return false;
    }
  }
  const l = left === null || left === undefined ? '' : String(left);
  const r = right === null || right === undefined ? '' : String(right);
  switch (op) {
    case '==': return l === r;
    case '!=': return l !== r;
    case '>': return l > r;
    case '>=': return l >= r;
    case '<': return l < r;
    case '<=': return l <= r;
    case 'in': return Array.isArray(right) ? right.map(String).includes(l) : l === r;
    case 'includes': return l.includes(r);
    case 'notIncludes': return !l.includes(r);
    default: return false;
  }
}

/**
 * 统一的条件节点求值，返回 { value, trace }
 * 支持: and / or / not / 比较节点
 */
export function evalNode(node, facts, depth = 0) {
  if (!node || depth > 12) return { value: false, traces: [] };
  if (node.kind === 'and' || node.kind === 'or') {
    const kids = (node.conditions || []).map((c) => evalNode(c, facts, depth + 1));
    const value = node.kind === 'and'
      ? kids.every((k) => k.value)
      : kids.some((k) => k.value);
    return {
      value,
      traces: [{ kind: node.kind, value, children: kids.map((k) => k.traces?.[0] ?? null).filter(Boolean) }],
    };
  }
  if (node.kind === 'not') {
    const inner = evalNode(node.condition, facts, depth + 1);
    return { value: !inner.value, traces: [{ kind: 'not', value: !inner.value, children: inner.traces }] };
  }
  const leftRaw = resolveRef(node.left, facts);
  const rightRaw = resolveRef(node.right, facts);
  const right2Raw = resolveRef(node.right2, facts);
  const value = cmp(leftRaw, node.op || '>=', rightRaw, right2Raw);
  return {
    value,
    traces: [{
      kind: 'cmp',
      ref: typeof node.left === 'string' ? node.left : '(常量)',
      op: node.op,
      opLabel: COMPARE_OPS[node.op] || node.op,
      actual: leftRaw,
      expected: rightRaw,
      expected2: right2Raw,
      value,
    }],
  };
}

/** 恒真条件（如合规前置约束）在解释时直接给一句业务话术，不暴露 const:true */
function isAlwaysTrue(node) {
  return Boolean(
    node
    && node.kind === 'cmp'
    && String(node.left) === 'const:true'
    && String(node.right) === 'const:true',
  );
}

/* 把条件渲染成中文可读句子，并尽量带上实际数值，用于「可解释」 */
export function describeCondition(node, depth = 0, facts = null) {
  if (!node) return '（无条件）';
  if (isAlwaysTrue(node)) return '对任何拟解除情形均适用';
  if (node.kind === 'and') return (node.conditions || []).map((c) => describeCondition(c, depth + 1, facts)).join(' 且 ');
  if (node.kind === 'or') return `(${(node.conditions || []).map((c) => describeCondition(c, depth + 1, facts)).join(' 或 ')})`;
  if (node.kind === 'not') return `非(${describeCondition(node.condition, depth + 1, facts)})`;
  const label = node.label || fieldLabel(node.left);
  const op = COMPARE_OPS[node.op] || node.op;
  const rightRaw = resolveRef(node.right, facts);
  const right = literalLabel(rightRaw);
  const actual = facts ? resolveRef(node.left, facts) : undefined;
  const actualText = actual === undefined || actual === null || actual === '' ? '' : `（当前 ${formatActual(actual)}）`;
  if (node.op === 'between') {
    const r2 = literalLabel(resolveRef(node.right2, facts));
    return `${label} 介于 ${right} 与 ${r2}${actualText}`;
  }
  return `${label} ${op} ${right}${actualText}`;
}

function formatActual(v) {
  if (Array.isArray(v)) return v.join('/');
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(round(v, 1));
  if (typeof v === 'boolean') return v ? '是' : '否';
  const s = String(v);
  return s.length > 24 ? `${s.slice(0, 24)}…` : s;
}

const FIELD_LABELS = {
  'emp.department': '部门',
  'emp.role': '岗位',
  'emp.level': '职级',
  'emp.status': '在职状态',
  'emp.employmentType': '用工类型',
  'emp.tenureMonths': '司龄(月)',
  'emp.currentSalary': '当前月薪',
  'emp.basePerformance': '基础绩效',
  'kpi.latest': '最近月度 KPI',
  'kpi.last3Avg': '近3月 KPI 均值',
  'kpi.best3Avg': '历史峰值3月均值',
  'kpi.stability': 'KPI 波动(标准差)',
  'kpi.belowTarget': '低于目标月数',
  'kpi.consecutiveBelow': '连续低于目标月数',
  'kpi.attendanceRate': '出勤率(%)',
  'kpi.trend': 'KPI 趋势',
  'kpi.departureRisk': '离职风险分',
  'kpi.radar.performance': '业绩',
  'kpi.radar.ability': '专业能力',
  'kpi.radar.collaboration': '协作沟通',
  'kpi.radar.attendance': '出勤纪律',
  'kpi.radar.growth': '成长潜力',
};

export function fieldLabel(ref) {
  if (typeof ref !== 'string') return String(ref);
  return FIELD_LABELS[ref] || ref;
}

function literalLabel(v) {
  if (typeof v === 'string') {
    if (v.startsWith('const:')) {
      const body = v.slice(6);
      return body === 'true' ? '是' : body === 'false' ? '否' : body;
    }
    return `「${v}」`;
  }
  if (Array.isArray(v)) return v.join('/');
  return String(v);
}

/* ────────────────────────── 员工画像与 KPI 聚合 ────────────────────────── */

export function normalizeKpiRow(row) {
  const month = normalizeMonth(row.month);
  const score = clamp(toNumber(row.score ?? row.totalScore, NaN) ?? NaN, -1e9, 1e9);
  const target = toNumber(row.target ?? row.goal, 100);
  // 只有确实录了出勤天数才算有出勤数据，null 不能被当成 0 天
  const hasAttendanceInput = row.attendance !== undefined && row.attendance !== null && row.attendance !== '';
  const counts = hasAttendanceInput
    ? (toNumber(row.attendance, 0) / Math.max(1, toNumber(row.workdays ?? row.totalDays, 22))) * 100
    : null;
  const dims = row.dimensions && typeof row.dimensions === 'object' ? row.dimensions : null;
  return {
    month,
    score: Number.isFinite(score) ? score : null,
    target,
    rating: normalizeText(row.rating ?? row.grade),
    attendance: counts === null ? null : round(clamp(counts, 0, 100), 1),
    late: toNumber(row.late ?? row.lateCount, 0),
    absence: toNumber(row.absence ?? row.absentDays, 0),
    overtime: toNumber(row.overtime ?? row.overtimeHours, 0),
    projects: toNumber(row.projects, null),
    dims,
    note: normalizeText(row.note),
  };
}

function monthKey(a, b) {
  return String(a.month).localeCompare(String(b.month));
}

/** 用 KPI 明细计算画像：月度序列、趋势、稳定性、风险、雷达维度 */
export function buildProfile(employee, kpiRows = [], settings = {}) {
  const dims = settings?.kpi?.dimensions ?? [];
  const target = toNumber(settings?.kpi?.monthTarget, 100) ?? 100;
  const rows = (kpiRows || [])
    .map(normalizeKpiRow)
    .filter((r) => r.month)
    .sort(monthKey);

  const scores = rows.map((r) => (r.score === null ? target * 0.7 : r.score));
  const latest = scores.length ? scores[scores.length - 1] : null;
  const n = scores.length;
  // 前 3 / 后 3 对比；数据不足 6 个月时按「可用的前后两段」比较，避免新人永远没有趋势
  const window = n >= 6 ? 3 : n >= 2 ? Math.floor(n / 2) : 0;
  const last3 = scores.slice(-window || -3);
  const prev3 = window ? scores.slice(-window * 2, -window) : [];
  const best3 = [...scores].sort((a, b) => b - a).slice(0, 3);

  const avg3 = round(avg(last3), 1);
  const prev3Avg = round(avg(prev3), 1);
  const best3Avg = round(avg(best3), 1);
  const mean = avg(scores);
  const std = scores.length > 1
    ? Math.sqrt(avg(scores.map((s) => (s - mean) ** 2)))
    : 0;
  const below = scores.filter((s) => s < target).length;
  let consecutiveBelow = 0;
  for (let i = scores.length - 1; i >= 0; i--) {
    if (scores[i] < target) consecutiveBelow++;
    else break;
  }
  const trendDelta = prev3.length ? round(avg3 - prev3Avg, 1) : 0;
  const trendThreshold = prev3.length >= 2 ? 3 : 2;
  const trend = !prev3.length ? 'unknown' : trendDelta > trendThreshold ? 'up' : trendDelta < -trendThreshold ? 'down' : 'flat';

  const attendanceVals = rows.map((r) => r.attendance).filter((v) => v !== null);
  const attendanceRate = attendanceVals.length ? round(avg(attendanceVals), 1) : 100;
  const lateTotal = rows.reduce((a, r) => a + (r.late || 0), 0);
  const absenceTotal = rows.reduce((a, r) => a + (r.absence || 0), 0);

  const tenureMonths = monthsBetween(employee.hireDate, nowISO());

  // 五维雷达：业绩取 KPI 均值，其余优先取最近一个月的维度分；
  // 没数据时用「基础绩效分」顶，再没有就按 60 分中性值，绝不当成 0 分。
  const lastRow = rows[rows.length - 1] || {};
  const hasKpi = rows.length > 0;
  const neutral = hasKpi ? round(mean, 1) : (toNumber(employee.basePerformance, 60) ?? 60);
  const radarSource = {
    performance: hasKpi ? round(mean, 1) : neutral,
    ability: lastRow.dims?.ability ?? neutral,
    collaboration: lastRow.dims?.collaboration ?? neutral,
    attendance: attendanceRate,
    growth: lastRow.dims?.growth ?? neutral,
  };
  const radar = dims.map((d) => ({
    key: d.key,
    label: d.label,
    weight: toNumber(d.weight, 0) ?? 0,
    // 雷达轴上限 120，这里同样允许到 120，避免 110 分被压成 100
    value: round(clamp(toNumber(radarSource[d.key], 60) ?? 60, 0, 120), 1),
  }));

  const weightedScore = dims.length
    ? round(
      dims.reduce((acc, d) => acc + (toNumber(radarSource[d.key], 60) ?? 60) * (toNumber(d.weight, 0) ?? 0), 0) /
      Math.max(1, dims.reduce((acc, d) => acc + (toNumber(d.weight, 0) ?? 0), 0)),
      1,
    )
    : round(mean, 1);

  // 离职风险：低绩效 + 下滑 + 出勤 + 薪资停滞，规则透明可解释
  const riskParts = [];
  let risk = 0;
  if (std / Math.max(1, mean) > 0.2) { risk += 15; riskParts.push({ label: 'KPI 波动大', points: 15 }); }
  if (trend === 'down') { risk += 25; riskParts.push({ label: '近3月环比下滑', points: 25 }); }
  if (consecutiveBelow >= 2) { risk += 20; riskParts.push({ label: `连续 ${consecutiveBelow} 月低于目标`, points: 20 }); }
  if (attendanceRate < 92) { risk += 15; riskParts.push({ label: `出勤率 ${attendanceRate}%`, points: 15 }); }
  if (attendanceRate < 80) { risk += 10; riskParts.push({ label: '出勤严重不足', points: 10 }); }
  if (lateTotal >= 5) { risk += 10; riskParts.push({ label: `迟到 ${lateTotal} 次`, points: 10 }); }
  if (absenceTotal >= 3) { risk += 10; riskParts.push({ label: `缺勤 ${absenceTotal} 天`, points: 10 }); }
  if (tenureMonths > 0 && tenureMonths < 6) { risk += 10; riskParts.push({ label: `司龄仅 ${tenureMonths} 月`, points: 10 }); }
  if (trend === 'up') { risk -= 10; riskParts.push({ label: '近期上行', points: -10 }); }
  risk = clamp(risk, 0, 100);

  const tags = [];
  if (avg3 >= target + 8) tags.push({ tone: 'good', label: '绩效标杆' });
  if (avg3 >= target && avg3 < target + 8) tags.push({ tone: 'ok', label: '达标稳定' });
  if (avg3 < target) tags.push({ tone: 'warn', label: '绩效待改进' });
  if (consecutiveBelow >= 3) tags.push({ tone: 'bad', label: '连续不达标' });
  if (prev3.length && trendDelta >= 5) tags.push({ tone: 'good', label: '上升势头' });
  if (prev3.length && trendDelta <= -5) tags.push({ tone: 'warn', label: '下滑趋势' });
  if (attendanceRate < 90) tags.push({ tone: 'warn', label: '出勤异常' });
  if (risk >= 60) tags.push({ tone: 'bad', label: '高离职风险' });
  if (tenureMonths >= 12 && avg3 >= target + 5) tags.push({ tone: 'info', label: '晋升候选' });

  const streakOk = (() => {
    let n = 0;
    for (let i = scores.length - 1; i >= 0; i--) {
      if (scores[i] >= target) n++;
      else break;
    }
    return n;
  })();

  return {
    employeeId: employee.id,
    months: rows.map((r) => r.month),
    series: rows.map((r) => ({
      month: r.month,
      score: r.score === null ? round(target * 0.7, 1) : round(r.score, 1),
      target: r.target,
      rating: r.rating,
      attendance: r.attendance,
      late: r.late,
      absence: r.absence,
      overtime: r.overtime,
      note: r.note,
    })),
    latest: latest === null ? null : round(latest, 1),
    avg: round(mean, 1),
    last3Avg: avg3,
    best3Avg,
    stability: round(std, 1),
    belowCount: below,
    consecutiveBelow,
    target,
    attendanceRate,
    lateTotal,
    absenceTotal,
    trend,
    trendDelta,
    tenureMonths,
    radar,
    weightedScore,
    departureRisk: risk,
    riskParts,
    tags,
    promotionStreak: streakOk,
    dataPoints: rows.length,
  };
}

/** 汇总全体员工的画像 + 部门聚合，供图表直接消费 */
export function buildProfiles(employees, kpiRows, settings) {
  const byEmp = new Map();
  for (const r of kpiRows || []) {
    if (!r.employeeId) continue;
    if (!byEmp.has(r.employeeId)) byEmp.set(r.employeeId, []);
    byEmp.get(r.employeeId).push(r);
  }
  const profiles = new Map();
  for (const emp of employees || []) {
    profiles.set(emp.id, buildProfile(emp, byEmp.get(emp.id) || [], settings));
  }
  return profiles;
}

/* ────────────────────────── 决策引擎 ────────────────────────── */

function bucketOf(rule) {
  if (rule.type === 'constraint') return 'constraint';
  if (rule.type === 'guidance') return 'guidance';
  return rule.polarity === 'against' ? 'oppose' : 'support';
}

function callFor(rule) {
  if (rule.type === 'constraint') return rule.action?.kind === 'block' ? 'block' : 'warn';
  if (rule.type === 'guidance') return 'guide';
  return bucketOf(rule) === 'oppose' ? 'against' : 'for';
}

function defaultAdvice(rule, legal = true) {
  if (rule.action?.advice) return rule.action.advice;
  if (!legal) return `${rule.title}：条件成立，但该规则尚未生效，不能作为决策依据。`;
  return `${rule.title}：${describeCondition(rule.when)} → 建议重视该因素。`;
}

/**
 * 针对某个员工 + 某类决策，跑一遍规则库，给出可解释的建议。
 * 返回的每一条都带 ruleId / ruleVersion / 命中条件 / 权重，便于回查。
 */
/** 管理动作的英文文案（存进快照，界面可按语言切换） */
function actionCopyEn(code, profile) {
  const r1 = (v) => round(v, 1);
  const last3 = profile?.last3Avg;
  const streak = profile?.consecutiveBelow || 0;
  const risk = profile?.departureRisk || 0;
  const attendance = profile?.attendanceRate;
  const stability = profile?.stability || 0;
  const tenure = profile?.tenureMonths || 0;
  const latest = profile?.months?.[profile.months.length - 1] || '';
  const base = (title, reason, action, owner, timing) => ({ title, reason, action, owner, timing });
  switch (code) {
    case 'data.first':
      return base('Fill in performance data first',
        'This employee has no monthly KPI records, so any performance conclusion lacks evidence.',
        'Book a 15-minute alignment: confirm goals, scoring rules and data sources; add the last 3 months of performance.',
        'HRBP', 'Next week');
    case 'data.stale':
      return base('Performance data is stale — refresh before deciding',
        `The latest KPI record is ${latest}, not updated for months.`,
        'Add the last 2 months of performance, then schedule the conversation based on current data; the current conclusion only reflects the old period.',
        'HRBP', 'This week');
    case 'perf.streak':
      return base('Below target for consecutive months: start 1:1 coaching',
        `Below target for ${streak} months in a row (3-month average ${r1(last3)}).`,
        'Hold a 45-minute performance talk: identify blockers (ability/resources/goals), agree on 2–3 measurable targets and checkpoints.',
        'Direct manager + HRBP', 'This week');
    case 'perf.down':
      return base('Declining performance: have an individual conversation',
        `The 3-month average dropped ${Math.abs(r1(profile?.trendDelta || 0))} points.`,
        'Talk one-on-one: confirm whether goals changed, resources are short, or personal circumstances shifted. Listen first.',
        'Direct manager', 'This week');
    case 'attend':
      return base('Attendance anomaly: talk privately',
        `Attendance rate ${r1(attendance)}%, below the 92% watch line.`,
        'Ask about the cause privately (family, time zones, commute, health); check whether the work arrangement needs adjusting. Do not probe private details.',
        'Direct manager', 'Within two weeks');
    case 'retention':
      return base('Retention conversation: preventive 1:1',
        `Departure risk score ${risk}, at a level that deserves early attention.`,
        'The manager or HRBP holds an informal talk: career expectations, growth needs, pain points; record concrete improvements.',
        'HRBP', 'Within two weeks');
    case 'recognize':
      return base('Positive feedback: recognise promptly',
        `3-month average ${r1(last3)} with an upward trend.`,
        'Acknowledge the specific contribution in a team meeting, then have a development talk: ask what they want to challenge next.',
        'Direct manager', 'This month');
    case 'stability':
      return base('Volatile performance: align goals and expectations',
        `Monthly KPI variation ${r1(stability)} — results are unstable.`,
        'Check whether goals are clear and priorities keep shifting; break the monthly goal into two-week checkpoints.',
        'Direct manager', 'This month');
    case 'onboarding':
      return base('Onboarding check-in: see how they are settling in',
        `Tenure ${tenure} months — still in the ramp-up period.`,
        'Book a 30-minute onboarding check-in: are resources in place, who is hard to work with, what support is needed.',
        'Direct manager', 'Within two weeks');
    default:
      return base('Steady: routine feedback is enough',
        'The last 3 months are stable with no clear risk signal.',
        'Keep it in the regular 1:1 and give specific positive feedback; no extra intervention needed.',
        'Direct manager', 'This quarter');
  }
}

/**
 * 针对个人的管理动作建议：完全由画像信号推导，可解释、可直接执行。
 * 这是「给每个人什么反馈、谁需要单独聊」的来源，不涉及审批或重大人事决定。
 * 返回按优先级排序的 [{ code, title, reason, action, priority(1高/2中/3低), owner, timing }]
 */
export function suggestManagementActions(employee, profile) {
  const out = [];
  const add = (code, title, reason, action, priority, owner = '直属主管', timing = '本周内') => {
    const en = actionCopyEn(code, profile);
    out.push({
      code, title, reason, action, priority, owner, timing,
      titleEn: en.title, reasonEn: en.reason, actionEn: en.action,
      ownerEn: en.owner, timingEn: en.timing,
    });
  };

  const hasKpi = (profile?.dataPoints || 0) > 0;
  const trend = profile?.trend || 'unknown';
  const streak = profile?.consecutiveBelow || 0;
  const attendance = profile?.attendanceRate;
  const risk = profile?.departureRisk || 0;
  const last3 = profile?.last3Avg;

  if (!hasKpi) {
    add('data.first', '先补齐绩效数据再做判断',
      '该员工没有月度 KPI 记录，任何绩效结论都缺少依据。',
      '安排一次 15 分钟对齐：确认目标、考核口径与数据来源；把近 3 个月绩效补进系统。',
      1, 'HRBP', '下周内');
    return out;
  }

  // 数据陈旧：先更新，再谈动作
  const latestMonth = profile.months?.[profile.months.length - 1];
  if (latestMonth) {
    const [y, m] = String(latestMonth).split('-').map(Number);
    if (y && m) {
      const diff = (new Date().getFullYear() - y) * 12 + (new Date().getMonth() + 1 - m);
      if (diff >= 2) {
        add('data.stale', '绩效数据已过期，先更新再判断',
          `最近一次绩效数据停留在 ${latestMonth}，已 ${diff} 个月未更新。`,
          '先补齐最近 2 个月绩效，再基于最新数据安排沟通；当前结论只代表当时状态。',
          1, 'HRBP', '本周内');
      }
    }
  }

  if (streak >= 2) {
    add('perf.streak', '绩效连续不达标：启动一对一辅导',
      `已连续 ${streak} 个月低于目标（近3月均分 ${round(last3, 1)}）。`,
      '与员工做一次 45 分钟绩效面谈：确认卡点（能力/资源/目标），共同写下 2–3 个可量化改进目标与检查节点。',
      1, '直属主管 + HRBP', '本周内');
  } else if (trend === 'down') {
    add('perf.down', '绩效下滑：单独交流了解原因',
      `近 3 月环比下降 ${Math.abs(round(profile.trendDelta, 1))} 分。`,
      '单独沟通一次：确认是目标变化、资源不足还是个人状态；先听再判断，不要直接下结论。',
      1, '直属主管', '本周内');
  }

  if (attendance !== undefined && attendance !== null && attendance < 92) {
    add('attend', '出勤异常：单独沟通考勤',
      `出勤率 ${round(attendance, 1)}%，低于 92% 的关注线。`,
      '私下了解原因（家庭、时差、通勤、健康等），确认是否需要调整工作安排；涉及隐私不必追问细节。',
      2, '直属主管', '两周内');
  }

  if (risk >= 60) {
    add('retention', '留才沟通：预防性一对一',
      `离职风险分 ${risk}，属于需要提前关注的水平。`,
      '由直属主管或 HRBP 做一次非正式沟通：了解职业期望、成长诉求与不满点，记录可落地的改善项。',
      1, 'HRBP', '两周内');
  }

  if (trend === 'up' && (last3 || 0) >= 100) {
    add('recognize', '正向反馈：及时认可',
      `近 3 月均分 ${round(last3, 1)} 且趋势上行。`,
      '在团队例会公开肯定具体贡献，并做一次发展对话：询问下一个想挑战的方向。',
      3, '直属主管', '本月内');
  }

  if ((profile?.stability || 0) > 12) {
    add('stability', '绩效波动大：对齐目标与预期',
      `月度 KPI 标准差 ${round(profile.stability, 1)}，表现不稳定。`,
      '核对目标是否清晰、优先级是否频繁变动；把一个月的目标拆成两周检查点。',
      2, '直属主管', '本月内');
  }

  const tenure = profile?.tenureMonths || 0;
  if (tenure > 0 && tenure <= 6) {
    add('onboarding', '新人期跟进：确认融入情况',
      `司龄 ${tenure} 个月，仍在适应期。`,
      '安排一次 30 分钟 onboarding 回访：资源是否到位、与谁协作不顺、需要哪些支持。',
      2, '直属主管', '两周内');
  }

  if (!out.length) {
    add('steady', '运行平稳：例行反馈即可',
      '近 3 月指标稳定，没有明显风险信号。',
      '纳入例行 1:1，给出具体正向反馈；无需额外干预。',
      3, '直属主管', '本季度内');
  }

  const rank = (p) => p;
  return out.sort((a, b) => rank(a.priority) - rank(b.priority)).slice(0, 5);
}

/**
 * 结构化数据缺口检测：在给建议前先检查「哪些事实其实没有」。
 * 返回 [{ code, field, severity, message, howToFix }]，前端单独展示，也会拼进 risks。
 */
export function collectDataGaps(employee, profile, decisionType = '') {
  const gaps = [];
  const add = (code, field, severity, message, howToFix, messageEn, howToFixEn) =>
    gaps.push({ code, field, severity, message, howToFix, messageEn, howToFixEn });

  const known = (v) => v !== null && v !== undefined && String(v).trim() !== '';
  const months = profile?.dataPoints || 0;

  if (months === 0) {
    add('kpi.none', 'kpi', 'high', '缺少全部月度 KPI 数据：无法判断绩效水平，当前只能依据档案信息。',
      '在「员工信息库 → 录入 KPI」或导入绩效表（至少近 3 个月）',
      'No monthly KPI data at all — performance cannot be judged; only the employee record is available.',
      'Add KPI under Employees → Enter KPI, or import a performance sheet (at least 3 months).');
  } else if (months < 3) {
    add('kpi.thin', 'kpi', 'medium', `KPI 仅 ${months} 个月数据：趋势与稳定性结论可信度有限。`,
      '补充至近 3–6 个月绩效数据',
      `Only ${months} months of KPI data — trend and stability conclusions have limited confidence.`,
      'Add data up to the last 3–6 months.');
  }

  if (months > 0 && profile?.months?.length) {
    const latest = profile.months[profile.months.length - 1];
    const now = new Date();
    const [y, m] = String(latest).split('-').map(Number);
    if (y && m) {
      const diff = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m);
      if (diff >= 2) {
        add('kpi.stale', 'kpi', 'medium', `最近一次绩效数据为 ${latest}，已 ${diff} 个月未更新，结论可能过时。`,
          '补齐最近月份的 KPI 后重新评估',
          `The latest performance data is ${latest}, ${diff} months old — the conclusion may be outdated.`,
          'Add the recent months of KPI and re-evaluate.');
      }
    }
  }

  const hasAttendance = (profile?.series || []).some((s) => s.attendance !== null && s.attendance !== undefined);
  if (months > 0 && !hasAttendance) {
    add('attendance.missing', 'kpi.attendanceRate', 'medium', '缺少出勤数据：考勤类规则无法判断，出勤率按默认值处理。',
      '在 KPI 明细中补「应出勤 / 实际出勤 / 迟到 / 缺勤」',
      'No attendance data — attendance rules cannot be evaluated; attendance defaults to 100%.',
      'Fill workdays / attended days / late / absence in the KPI records.');
  }

  if (!known(employee.hireDate)) {
    add('hireDate.missing', 'emp.hireDate', 'medium', '缺少入职日期：司龄与「任职满 N 个月」类规则无法判断。',
      '在员工档案补入职日期',
      'Missing hire date — tenure and "employed N months" rules cannot be evaluated.',
      'Add the hire date to the employee record.');
  }
  if (!known(employee.role) || String(employee.role).includes('未填写')) {
    add('role.missing', 'emp.role', 'low', '未填写岗位：无法按岗位职责设定指标口径与权重。',
      '在员工档案补岗位名称',
      'Role is missing — metrics cannot be aligned to the job responsibilities.',
      'Add the role to the employee record.');
  }
  if (!known(employee.level)) {
    add('level.missing', 'emp.level', 'low', '缺少职级：晋升类判断缺少目标职级参照。',
      '在员工档案补职级',
      'Missing level — promotion decisions lack a target level reference.',
      'Add the level to the employee record.');
  }
  if (employee.currentSalary === null || employee.currentSalary === undefined) {
    const severity = decisionType === 'salary' ? 'high' : 'low';
    add('salary.missing', 'emp.currentSalary', severity, '缺少当前薪酬：调薪幅度与分位无法评估。',
      '在员工档案补月薪与薪酬分位',
      'Current salary is missing — a pay change cannot be sized or benchmarked.',
      'Add the monthly salary and pay percentile.');
  }
  if (!known(employee.manager)) {
    add('manager.missing', 'emp.manager', 'low', '缺少直属主管：无法确认管理观察与评价来源。',
      '在员工档案补直属主管',
      'Missing direct manager — the source of management observations is unclear.',
      'Add the direct manager.');
  }

  const rank = { high: 0, medium: 1, low: 2 };
  gaps.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return gaps;
}

export function evaluateDecision({ employee, profile, ruleList, rulesRegistry, decisionType, extraText = '', settings, yearEnd = null }) {
  const facts = {
    emp: {
      ...employee,
      tenureMonths: profile.tenureMonths,
      currentSalary: toNumber(employee.currentSalary, 0),
    },
    kpi: { ...profile },
    decision: { type: decisionType },
    yearEnd: yearEnd || {},
  };

  const hits = [];
  const maxSupport = { score: 0 };
  const maxOppose = { score: 0 };

  for (const rule of ruleList || []) {
    if (!rule.when) continue;
    const res = evalNode(rule.when, facts);
    const weight = toNumber(rule.weight, rule.type === 'constraint' ? 100 : rule.type === 'guidance' ? 0 : 10) ?? 0;
    const bucket = bucketOf(rule);
    if (bucket === 'support') maxSupport.score += weight;
    if (bucket === 'oppose') maxOppose.score += weight;
    if (!res.value) continue;

    const published = rule.legal !== false;
    const entry = {
      ruleId: rule.id,
      ruleCode: rule.code,
      title: rule.title,
      category: categoryName(rulesRegistry, rule.category),
      type: rule.type,
      typeLabel: TYPE_LABEL(rule.type),
      polarity: rule.polarity || 'neutral',
      call: callFor(rule),
      weight: published ? weight : 0,
      rawWeight: weight,
      priority: toNumber(rule.priority, 50) ?? 50,
      version: rule.version,
      status: rule.status,
      legal: published,
      explanation: describeCondition(rule.when, 0, facts),
      trace: res.traces?.[0] ?? null,
      advice: defaultAdvice(rule, published),
      action: rule.action ?? null,
      severity: rule.action?.severity || (rule.type === 'constraint' ? 'high' : 'normal'),
    };
    hits.push(entry);
  }

  const support = hits.filter((h) => h.call === 'for');
  const oppose = hits.filter((h) => h.call === 'against');
  const constraints = hits.filter((h) => h.call === 'block' || h.call === 'warn');
  const guidance = hits.filter((h) => h.call === 'guide');

  const supportScore = support.reduce((a, h) => a + h.weight, 0);
  const opposeScore = oppose.reduce((a, h) => a + h.weight, 0);
  const net = supportScore - opposeScore;
  const covered = maxSupport.score + maxOppose.score;

  const blocks = constraints.filter((c) => c.call === 'block');
  const hardBlock = blocks.length > 0;

  // 硬约束（恒真前置条件）本身即已判定，不应表现为「规则覆盖 0%」
  const coverage = hardBlock
    ? 100
    : covered > 0
      ? clamp(((supportScore + opposeScore) / covered) * 100, 0, 100)
      : 0;

  let verdict;
  let verdictKey;
  if (hardBlock) { verdict = '不通过（触发硬性禁止）'; verdictKey = 'hardBlock'; }
  else if (!support.length && oppose.length) { verdict = '不通过（反对依据成立）'; verdictKey = 'against'; }
  else if (net >= 60) { verdict = '建议通过 / 强推荐'; verdictKey = 'strong'; }
  else if (net >= 25) { verdict = '建议通过'; verdictKey = 'pass'; }
  else if (net > -20) { verdict = '需补充信息再议'; verdictKey = 'discuss'; }
  else { verdict = '建议不通过'; verdictKey = 'reject'; }

  let confidence;
  if (hardBlock) confidence = 95;
  else if (!covered) confidence = 20;
  else confidence = round(clamp(50 + (net / Math.max(40, covered)) * 50, 5, 98), 0);

  let level;
  if (hardBlock) level = 'block';
  else if (net >= 60) level = 'high';
  else if (net >= 20) level = 'medium';
  else level = 'low';

  // 档位：给业务同学看「高/中/低」，数字仍保留用于追溯
  const confidenceBand = hardBlock ? 'high' : confidence >= 75 ? 'high' : confidence >= 50 ? 'medium' : 'low';
  const coverageBand = coverage >= 60 ? 'high' : coverage >= 30 ? 'medium' : 'low';

  // actionPlan 保留中文纯文本（导出/审计用）；plan 是结构化版本，前端可按界面语言渲染
  const plan = [];
  if (hardBlock) plan.push({ kind: 'block' });
  support.slice(0, 4).forEach((h) => plan.push({
    kind: 'support',
    ruleCode: h.ruleCode,
    title: h.title,
    weight: h.weight,
    explanation: h.explanation,
    trace: h.trace,
  }));
  oppose.slice(0, 4).forEach((h) => plan.push({
    kind: 'oppose',
    ruleCode: h.ruleCode,
    title: h.title,
    weight: h.weight,
    explanation: h.explanation,
    trace: h.trace,
  }));
  guidance.forEach((g) => plan.push({
    kind: 'guide',
    ruleCode: g.ruleCode,
    title: g.title,
    advice: g.advice,
  }));

  const actionPlan = plan.map((item) => {
    if (item.kind === 'block') return '存在硬性禁止条款，不可推进；如管理上确有特殊需要，须走例外审批并由法务/HRD 复核。';
    if (item.kind === 'support') return `保留「${item.title}」作为支持依据（权重 ${item.weight}）：${item.explanation}`;
    if (item.kind === 'oppose') return `针对「${item.title}」补充对证材料或设定改进期限：${item.explanation}`;
    return item.advice;
  });

  const unresolved = [];
  const profileWarn = [];
  // KPI 数据本身的缺口由 dataGaps 统一呈现，这里只提示非数据类风险
  if (constraints.some((c) => c.call === 'warn')) profileWarn.push('存在风险提示项，决策前需 HR 人工确认。');
  if (extraText.trim()) profileWarn.push('已结合访谈/补充说明等非结构化信息，请人工核对原文。');

  // 结构化数据缺口：缺什么、影响哪个判断、谁来补（单独展示，不重复塞进 risks）
  const dataGaps = collectDataGaps(employee, profile, decisionType);

  // 日常管理动作：由画像信号推导，和规则引擎的结论并列展示
  const managementActions = suggestManagementActions(employee, profile);
  const isManagement = MANAGEMENT_SCOPES.includes(decisionType);

  // 日常管理动作类议题：结论看「该先做什么」，不是通过/不通过
  let finalVerdict = verdict;
  let finalVerdictKey = verdictKey;
  let finalLevel = level;
  if (isManagement) {
    const top = managementActions[0]?.priority ?? 3;
    finalVerdict = top === 1 ? '建议本周内处理' : top === 2 ? '建议近期安排' : '例行跟进即可';
    finalVerdictKey = top === 1 ? 'actionUrgent' : top === 2 ? 'actionSoon' : 'actionRoutine';
    finalLevel = top === 1 ? 'high' : top === 2 ? 'medium' : 'low';
  }

  return {
    decisionType,
    isManagement,
    managementActions,
    yearEnd: yearEnd || null,
    verdict: finalVerdict,
    verdictKey: finalVerdictKey,
    dataGaps,
    level: finalLevel,
    confidence,
    confidenceBand,
    coverageBand,
    hardBlock,
    coverage: round(coverage, 0),
    supportScore,
    opposeScore,
    net,
    counts: {
      support: support.length,
      oppose: oppose.length,
      constraint: constraints.length,
      guidance: guidance.length,
      block: blocks.length,
    },
    hits,
    support,
    oppose,
    constraints,
    guidance,
    actionPlan,
    plan,
    risks: profileWarn,
    unresolved,
    factsEcho: {
      avg: profile.avg,
      last3Avg: profile.last3Avg,
      trend: profile.trend,
      trendDelta: profile.trendDelta,
      attendanceRate: profile.attendanceRate,
      consecutiveBelow: profile.consecutiveBelow,
      tenureMonths: profile.tenureMonths,
      departureRisk: profile.departureRisk,
      weightedScore: profile.weightedScore,
    },
  };
}

function categoryName(registry, id) {
  const found = (registry || []).find((c) => c.id === id);
  return found ? found.name : id || '未分类';
}

/** 应用规则前的合法性检查，避免规则库被写坏 */
export function validateRule(input) {
  const errors = [];
  const title = normalizeText(input.title);
  if (!title) errors.push('规则标题不能为空');
  if (!RULE_TYPES[input.type]) errors.push('规则类型不合法');
  const scopes = Array.isArray(input.scopes) ? input.scopes : input.scope ? [input.scope] : [];
  if (!scopes.length) errors.push('至少要选择一个适用决策场景');
  for (const s of scopes) if (!RULE_SCOPES[s]) errors.push(`未知决策场景: ${s}`);
  if (input.type !== 'guidance' && !input.when) errors.push('该类型规则必须配置触发条件');
  if (input.type === 'guidance' && !normalizeText(input.action?.advice)) errors.push('操作指引规则需要填写建议内容');
  const walk = (node, depth = 0) => {
    if (!node) return;
    if (depth > 10) { errors.push('条件嵌套过深'); return; }
    if (node.kind === 'and' || node.kind === 'or') {
      if (!Array.isArray(node.conditions) || node.conditions.length < 2) errors.push('「且/或」至少需要两个子条件');
      (node.conditions || []).forEach((c) => walk(c, depth + 1));
      return;
    }
    if (node.kind === 'not') { walk(node.condition, depth + 1); return; }
    if (!node.op || !COMPARE_OPS[node.op]) errors.push(`条件运算符不合法: ${node.op}`);
    if (!node.left) errors.push('条件缺少字段');
  };
  walk(input.when);
  const weight = toNumber(input.weight, NaN);
  if (input.type === 'score' && (Number.isNaN(weight) || weight < 0 || weight > 100)) {
    errors.push('评分规则的权重需在 0–100 之间');
  }
  return errors;
}

/* ────────────────────────── 规则库版本管理（可追溯 / 可修改） ────────────────────────── */

export function normalizeRuleInput(s, input = {}) {
  const scopes = Array.isArray(input.scopes) ? input.scopes : input.scope ? [input.scope] : [];
  return {
    code: normalizeText(input.code) || `R-${String((s.seq.rule || 0) + 1).padStart(3, '0')}`,
    title: normalizeText(input.title),
    type: input.type,
    scopes: [...new Set(scopes)],
    category: normalizeText(input.category) || '未分类',
    priority: toNumber(input.priority, 50) ?? 50,
    weight: toNumber(input.weight, input.type === 'constraint' ? 100 : 10) ?? 10,
    polarity: input.polarity === 'against' ? 'against' : 'for',
    when: input.when ?? null,
    action: input.action ?? (input.type === 'guidance' ? { kind: 'advice', advice: normalizeText(input.advice) } : {}),
    rationale: normalizeText(input.rationale),
    source: normalizeText(input.source),
    owner: normalizeText(input.owner),
    effectiveFrom: normalizeText(input.effectiveFrom) || nowISO().slice(0, 10),
    note: normalizeText(input.note),
  };
}

/** 新建规则（草稿状态，不参与决策直到发布） */
export async function createRule(input, actor = 'admin') {
  const errors = validateRule(input);
  if (errors.length) throw bad('规则校验未通过', { errors });
  return mutate((s) => {
    s.seq.rule = (s.seq.rule || 0) + 1;
    const base = normalizeRuleInput(s, input);
    const rule = {
      id: uid('rule'),
      ...base,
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
      reason: normalizeText(input.reason) || '新建规则',
      at: nowISO(),
    });
    auditIn(s, {
      actor,
      action: 'rule.create',
      targetType: 'rule',
      targetId: rule.id,
      summary: `新建规则 ${rule.code} ${rule.title}`,
    });
    return deepClone(rule);
  });
}

/** 修改规则 = 生成新版本（旧版本快照保留，可回滚）；校验针对「合并后的完整规则」 */
export async function updateRule(id, input, actor = 'admin') {
  const existing = db().rules.find((r) => r.id === id);
  if (!existing) throw notFound('规则不存在');
  const errs = validateRule({ ...existing, ...input });
  if (errs.length) throw bad('规则校验未通过', { errors: errs });
  return mutate((s) => {
    const rule = s.rules.find((r) => r.id === id);
    if (!rule) throw notFound('规则不存在');
    const before = deepClone(rule);
    const merged = { ...rule, ...input };
    const normalized = normalizeRuleInput(s, merged);
    Object.assign(rule, normalized, {
      id: rule.id,
      code: rule.code,
      status: 'draft',
      legal: false,
      version: (rule.version || 0) + 1,
      updatedAt: nowISO(),
      updatedBy: actor,
    });
    const changes = diffObjects(before, rule).filter((c) => c.field !== 'updatedAt' && c.field !== 'updatedBy');
    s.seq.version = (s.seq.version || 0) + 1;
    s.ruleVersions.unshift({
      id: uid('ver'),
      ruleId: rule.id,
      version: rule.version,
      action: 'update',
      status: 'draft',
      snapshot: deepClone(rule),
      changes,
      actor,
      reason: normalizeText(input.reason) || '修改规则',
      at: nowISO(),
    });
    auditIn(s, {
      actor,
      action: 'rule.update',
      targetType: 'rule',
      targetId: rule.id,
      summary: `修改规则 ${rule.code} → v${rule.version}`,
      detail: { changes },
    });
    return deepClone(rule);
  });
}

export async function deleteRule(id, actor = 'admin', reason = '') {
  return mutate((s) => {
    const idx = s.rules.findIndex((r) => r.id === id);
    if (idx < 0) throw notFound('规则不存在');
    const [rule] = s.rules.splice(idx, 1);
    s.seq.version = (s.seq.version || 0) + 1;
    s.ruleVersions.unshift({
      id: uid('ver'),
      ruleId: rule.id,
      version: (rule.version || 0) + 1,
      action: 'delete',
      status: 'archived',
      snapshot: deepClone(rule),
      changes: [],
      actor,
      reason: normalizeText(reason) || '删除规则',
      at: nowISO(),
    });
    auditIn(s, {
      actor,
      action: 'rule.delete',
      targetType: 'rule',
      targetId: rule.id,
      summary: `删除规则 ${rule.code} ${rule.title}（快照已保留）`,
    });
    return { ok: true };
  });
}

/** 发布 / 停用：只有已发布且未过期的规则才参与决策 */
export async function publishRule(id, actor = 'admin', reason = '') {
  return mutate((s) => {
    const rule = s.rules.find((r) => r.id === id);
    if (!rule) throw notFound('规则不存在');
    if (rule.status === 'active') throw bad('规则已处于发布状态');
    rule.status = 'active';
    rule.legal = true;
    rule.publishedAt = nowISO();
    rule.publishedBy = actor;
    rule.updatedAt = nowISO();
    rule.updatedBy = actor;
    s.seq.version = (s.seq.version || 0) + 1;
    s.ruleVersions.unshift({
      id: uid('ver'),
      ruleId: rule.id,
      version: rule.version,
      action: 'publish',
      status: 'active',
      snapshot: deepClone(rule),
      changes: [],
      actor,
      reason: normalizeText(reason) || '发布生效',
      at: nowISO(),
    });
    auditIn(s, {
      actor,
      action: 'rule.publish',
      targetType: 'rule',
      targetId: rule.id,
      summary: `发布规则 ${rule.code} v${rule.version}`,
    });
    return deepClone(rule);
  });
}

export async function archiveRule(id, actor = 'admin', reason = '') {
  return mutate((s) => {
    const rule = s.rules.find((r) => r.id === id);
    if (!rule) throw notFound('规则不存在');
    rule.status = 'archived';
    rule.legal = false;
    rule.updatedAt = nowISO();
    rule.updatedBy = actor;
    s.seq.version = (s.seq.version || 0) + 1;
    s.ruleVersions.unshift({
      id: uid('ver'),
      ruleId: rule.id,
      version: rule.version,
      action: 'archive',
      status: 'archived',
      snapshot: deepClone(rule),
      changes: [],
      actor,
      reason: normalizeText(reason) || '停用',
      at: nowISO(),
    });
    auditIn(s, {
      actor,
      action: 'rule.archive',
      targetType: 'rule',
      targetId: rule.id,
      summary: `停用规则 ${rule.code} v${rule.version}`,
    });
    return deepClone(rule);
  });
}

/** 回滚到历史版本：生成一个内容相同的新版本，历史不会丢 */
export async function rollbackRule(id, versionId, actor = 'admin', reason = '') {
  return mutate((s) => {
    const rule = s.rules.find((r) => r.id === id);
    if (!rule) throw notFound('规则不存在');
    const ver = s.ruleVersions.find((v) => v.id === versionId && v.ruleId === id);
    if (!ver) throw notFound('版本不存在');
    const snap = ver.snapshot;
    const before = deepClone(rule);
    const keep = { id: rule.id, code: rule.code, createdAt: rule.createdAt, createdBy: rule.createdBy };
    Object.assign(rule, snap, keep, {
      status: 'draft',
      legal: false,
      version: (rule.version || 0) + 1,
      updatedAt: nowISO(),
      updatedBy: actor,
    });
    s.seq.version = (s.seq.version || 0) + 1;
    s.ruleVersions.unshift({
      id: uid('ver'),
      ruleId: rule.id,
      version: rule.version,
      action: 'rollback',
      status: 'draft',
      snapshot: deepClone(rule),
      changes: diffObjects(before, rule),
      actor,
      reason: normalizeText(reason) || `回滚到 v${snap.version}`,
      at: nowISO(),
    });
    auditIn(s, {
      actor,
      action: 'rule.rollback',
      targetType: 'rule',
      targetId: rule.id,
      summary: `规则 ${rule.code} 回滚到 v${snap.version}，生成 v${rule.version}`,
    });
    return deepClone(rule);
  });
}

/** 取出参与决策的规则：已发布 + 已到生效日 */
export function usableRules(rules) {
  const today = nowISO().slice(0, 10);
  return (rules || [])
    .filter((r) => r.status === 'active')
    .filter((r) => !r.effectiveFrom || r.effectiveFrom <= today)
    .sort((a, b) => (b.priority ?? 50) - (a.priority ?? 50));
}

export function rulesForScope(rules, decisionType) {
  return usableRules(rules).filter((r) => (r.scopes || []).includes(decisionType));
}

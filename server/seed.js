/**
 * 演示数据生成器：生成 24 名员工 + 8 个月 KPI + 几条走完流程的建议单。
 * 用法： node server/seed.js
 * 会清空并重建 data/db.json（仅用于演示环境）。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, ROOT, db, initStore, mutate } from './db.js';
import { buildProfile, buildProfiles } from './engine.js';
import * as store from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* 可复现的伪随机数（mulberry32：低位也均匀，避免出现「连续不达标 9 个月但均值 110」这类假象） */
let seed = 0x9e3779b9;
const rnd = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const round1 = (n) => Math.round(n * 10) / 10;

const DEPARTMENTS = [
  { name: '研发中心', roles: ['后端工程师', '前端工程师', '算法工程师', '测试工程师'], levels: ['P5', 'P6', 'P7'] },
  { name: '产品部', roles: ['产品经理', '产品运营'], levels: ['P5', 'P6'] },
  { name: '销售部', roles: ['销售经理', '大客户经理', '销售助理'], levels: ['P4', 'P5', 'P6'] },
  { name: '市场部', roles: ['市场专员', '品牌经理'], levels: ['P4', 'P5'] },
  { name: '人力资源部', roles: ['HRBP', '招聘专员'], levels: ['P5', 'P6'] },
];

const NAMES = [
  '张伟', '李娜', '王强', '刘洋', '陈静', '杨帆', '赵磊', '黄敏', '周涛', '吴倩',
  '徐鹏', '孙悦', '马超', '朱琳', '胡军', '郭婷', '何俊', '高雪', '林峰', '罗颖',
  '梁晨', '宋佳', '郑昊', '谢雨',
];

/** 直属主管：每个部门固定一位“部长”，且绝不会是自己 */
const DEPT_HEAD = {
  研发中心: '孙悦',
  产品部: '李娜',
  销售部: '黄敏',
  市场部: '周涛',
  人力资源部: '陈静',
};

const FIRST_MONTH = '2025-06';
const MONTHS = 9;

function monthSeq(start, n) {
  const [y, m] = start.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const total = y * 12 + (m - 1) + i;
    return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
  });
}

const MONTH_LIST = monthSeq(FIRST_MONTH, MONTHS);

/* 员工档案：为每个人设一条「画像曲线」，覆盖标杆 / 稳定 / 下滑 / 兜底 / 新人 */
const ARCHETYPES = [
  { key: 'star', weight: 2, base: 110, slope: 0.7, noise: 3, label: '标杆' },
  { key: 'steady', weight: 6, base: 103, slope: 0.1, noise: 2.5, label: '稳定达标' },
  { key: 'rise', weight: 3, base: 92, slope: 2.1, noise: 3, label: '上升期' },
  { key: 'decline', weight: 3, base: 104, slope: -1.9, noise: 3, label: '下滑' },
  { key: 'low', weight: 2, base: 82, slope: -0.5, noise: 4, label: '待改进' },
  { key: 'newbie', weight: 2, base: 94, slope: 1.6, noise: 5, label: '新人' },
];

const ARCH_POOL = ARCHETYPES.flatMap((a) => Array.from({ length: a.weight }, () => a));

function makeEmployee(i, arch) {
  const dept = DEPARTMENTS[i % DEPARTMENTS.length];
  const name = NAMES[i % NAMES.length];
  const level = pick(dept.levels);
  const role = pick(dept.roles);
  const isNewbie = arch.key === 'newbie';
  const hireMonthsAgo = isNewbie ? int(2, 5) : int(14, 72);
  const hire = new Date();
  hire.setMonth(hire.getMonth() - hireMonthsAgo);
  hire.setDate(int(1, 27));
  const empNo = `E${String(1001 + i)}`;
  return {
    id: `emp_${String(i + 1).padStart(3, '0')}`,
    employeeNo: empNo,
    name,
    department: dept.name,
    role,
    level,
    hireDate: hire.toISOString().slice(0, 10),
    status: 'active',
    employmentType: rnd() > 0.85 ? '实习' : '全职',
    email: `${empNo.toLowerCase()}@example.com`,
    phone: `138${String(int(10000000, 99999999))}`,
    manager: DEPT_HEAD[dept.name] === name ? NAMES[(i + 3) % NAMES.length] : DEPT_HEAD[dept.name],
    currentSalary: int(9, 42) * 1000,
    salaryPercentile: int(20, 92),
    basePerformance: round1(arch.base + int(-4, 4)),
    activePip: arch.key === 'low' && rnd() > 0.55,
    disciplineRecord: arch.key === 'low' && rnd() > 0.85,
    tags: [],
    note: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function makeKpiFor(emp, arch, idx) {
  const rows = [];
  MONTH_LIST.forEach((month, m) => {
    if (arch.key === 'newbie') {
      const monthsSinceHire = Math.max(0, m - (MONTHS - 5));
      if (monthsSinceHire < 0) return;
    }
    const declining = arch.key === 'decline' || arch.key === 'low';
    const drift = declining ? -2.2 * Math.max(0, m - (MONTHS - 4)) : 0;
    const base = arch.base + arch.slope * m + drift + (rnd() - 0.5) * arch.noise * 2;
    const score = round1(Math.max(52, Math.min(124, base)));
    const target = 100;
    const workdays = 21 + (m % 2);
    // 出勤：标杆全勤，待改进/下滑型有明显缺勤，保证「出勤纪律」维度真的能拉出差异
    let presence;
    if (arch.key === 'star' || arch.key === 'steady') presence = workdays - (rnd() > 0.82 ? 1 : 0);
    else if (arch.key === 'rise' || arch.key === 'newbie') presence = workdays - (rnd() > 0.6 ? int(1, 2) : 0);
    else if (arch.key === 'decline') presence = workdays - int(2, 4);
    else presence = workdays - int(3, 6);
    presence = Math.max(1, Math.min(workdays, presence));
    const absence = Math.max(0, workdays - presence);
    const late = arch.key === 'low' ? int(1, 3) : arch.key === 'decline' ? int(0, 2) : rnd() > 0.8 ? 1 : 0;
    const attendance = presence;
    const rating = score >= 105 ? 'A' : score >= 95 ? 'B+' : score >= 85 ? 'B' : 'C';
    rows.push({
      employeeId: emp.id,
      month,
      score,
      target,
      rating,
      attendance,
      workdays,
      late,
      absence,
      overtime: int(0, 22),
      projects: int(1, 5),
      dims: {
        ability: round1(Math.max(50, Math.min(125, score + int(-6, 6)))),
        collaboration: round1(Math.max(50, Math.min(125, score + int(-10, 8)))),
        growth: round1(Math.max(50, Math.min(125, score + (arch.key === 'rise' ? 6 : 0) + int(-8, 8)))),
        performance: round1(Math.max(50, Math.min(125, score + int(-2, 2)))),
      },
      note: '',
      updatedAt: new Date().toISOString(),
    });
  });
  return rows;
}

const DECISION_TYPES = ['promotion', 'salary', 'pip', 'recognize', 'transfer', 'warning', 'termination'];

async function main() {
  const dbFile = path.join(DATA_DIR, 'db.json');
  await fs.rm(dbFile, { force: true });
  console.log('⚠ 已清空旧数据库（演示数据重建，原有数据不可恢复）');

  await initStore();
  const s = db();

  // 1) 员工 + KPI
  const employees = [];
  for (let i = 0; i < NAMES.length; i++) {
    const arch = ARCH_POOL[i % ARCH_POOL.length];
    const emp = makeEmployee(i, arch);
    emp._arch = arch.key;
    employees.push(emp);
  }

  await mutate((st) => {
    st.employees = employees.map(({ _arch, ...e }) => e);
    st.kpi = [];
    employees.forEach((emp, i) => {
      const arch = ARCHETYPES.find((a) => a.key === emp._arch);
      st.kpi.push(...makeKpiFor(emp, arch, i).map((r, j) => ({ id: `kpi_${i}_${j}_${r.month}`, ...r })));
    });
    st.seq.rule = 0;
    st.seq.decision = 0;
    st.seq.version = 0;
    return true;
  });

  // 2) 规则库 + 审核人
  const { createRule } = await import('./engine.js');
  const { DEFAULT_RULES } = await import('./defaultRules.js');
  for (const r of DEFAULT_RULES) {
    await createRule({ ...r }, 'system');
  }
  await mutate((st) => {
    for (const rule of st.rules) {
      rule.status = 'active';
      rule.legal = true;
      rule.publishedAt = new Date().toISOString();
      rule.publishedBy = 'system';
    }
    return true;
  });

  for (const r of [
    { name: '陈立', title: 'HRD（人力资源总监）', email: 'chenli@example.com', roles: ['promotion', 'salary', 'termination', 'transfer', 'custom'], note: '终审：晋升、调薪、解除合同' },
    { name: '王敏', title: '法务合规经理', email: 'wangmin@example.com', roles: ['warning', 'termination', 'custom'], note: '合规复核：处分与解除' },
    { name: '赵倩', title: 'HRBP', email: 'zhaoqian@example.com', roles: ['pip', 'recognize', 'transfer', 'promotion'], note: '业务侧协同审核' },
  ]) {
    await store.upsertReviewer(r, 'system');
  }

  // 3) 几条演示建议单：覆盖 草稿 / 待审核 / 已通过并回送
  const profiles = buildProfiles(db().employees, db().kpi, db().settings);
  const rank = (key) => [...profiles.values()]
    .map((p) => ({ id: p.employeeId, v: key(p) }))
    .sort((a, b) => b.v - a.v);

  const stars = rank((p) => p.last3Avg).slice(0, 3);
  const weak = rank((p) => p.consecutiveBelow).slice(0, 3);
  const declines = [...profiles.values()].filter((p) => p.trend === 'down').slice(0, 2);

  const plan = [
    { employeeId: stars[0].id, decisionType: 'promotion', proposal: '建议晋升为高级工程师，承担核心模块负责人。' },
    { employeeId: stars[1].id, decisionType: 'salary', proposal: '建议年度调薪 +12%，对齐同岗 P65 分位。' },
    { employeeId: weak[0].id, decisionType: 'pip', proposal: '建议启动 60 天绩效改进计划：锁定 3 项可量化目标，每周与主管复盘。' },
    { employeeId: declines[0]?.id || weak[1].id, decisionType: 'warning', proposal: '考勤异常与绩效下滑，建议书面提醒并纳入改进跟踪。' },
    { employeeId: stars[2].id, decisionType: 'recognize', proposal: '推荐参与季度评优。' },
    { employeeId: declines[1]?.id || weak[2]?.id || stars[0].id, decisionType: 'termination', proposal: '拟以绩效不达标为由解除劳动合同。' },
    { employeeId: weak[0].id, decisionType: 'termination', proposal: '员工连续 9 个月绩效不达标，拟启动解除劳动合同协商。' },
  ];

  const created = [];
  for (const p of plan) {
    if (!p.employeeId) continue;
    try {
      const d = await store.createDecision({ ...p, useLLM: false }, '林策（HRBP）');
      created.push(d);
    } catch (err) {
      console.warn('跳过建议单:', p.decisionType, err.message);
    }
  }

  // 第一单：提交审核中
  if (created[0]) {
    await store.submitDecision(created[0].id, { note: '材料已齐，请审批。' }, '林策（HRBP）');
  }
  // 第二单：审核通过 + 回送
  if (created[1]) {
    await store.submitDecision(created[1].id, {}, '林策（HRBP）');
    await store.reviewDecision(created[1].id, {
      action: 'approve',
      finalAction: '同意调薪 +12%，自下月起执行',
      comment: '绩效达标且薪酬低于同岗中位，同意上调。',
      reviewerName: '陈立',
    }, '陈立（HRD）');
    await store.sendDecisionResult(created[1].id, { channel: '邮件 + 企业微信' }, '陈立（HRD）');
  }

  const st = db();
  const pAll = buildProfiles(st.employees, st.kpi, st.settings);
  const passCount = [...pAll.values()].filter((p) => p.last3Avg >= 100).length;
  console.log('');
  console.log(`✔ 员工 ${st.employees.length} 名，KPI 记录 ${st.kpi.length} 条（${MONTH_LIST[0]} ~ ${MONTH_LIST.at(-1)}）`);
  console.log(`✔ 规则 ${st.rules.length} 条（已发布 ${st.rules.filter((r) => r.status === 'active').length} 条）`);
  console.log(`✔ 审核人 ${st.reviewers.length} 位，建议单 ${st.decisions.length} 张`);
  console.log(`✔ 近3月达标 ${passCount}/${st.employees.length} 人`);
  console.log(`✔ 数据库：${path.join(ROOT, 'data', 'db.json')}`);
  console.log('');
}

main().catch((err) => {
  console.error('种子数据生成失败:', err);
  process.exit(1);
});

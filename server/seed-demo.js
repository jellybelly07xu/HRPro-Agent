/**
 * 演示数据：中国出海电商企业 + 海外/远程员工，故意设计多种「数据缺口」，
 * 用来检验决策建议是否会提示补全数据。
 *
 * 用法： node server/seed-demo.js
 * 会清空现有数据（等同 reset），写入 6 名员工与若干建议单。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, db, initStore, mutate } from './db.js';
import { DEFAULT_RULES } from './defaultRules.js';
import { createRule } from './engine.js';
import * as store from './store.js';

const MONTHS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

const EMPLOYEES = [
  {
    key: 'complete',
    employeeNo: 'E2001',
    name: 'Wong Mei Ling',
    department: '海外内容运营',
    role: 'TikTok 内容运营',
    level: 'P6',
    hireDate: '2023-03-06',
    manager: 'Chen Hao（内容负责人）',
    currentSalary: 26000,
    salaryPercentile: 62,
    employmentType: '全职',
    note: '马来西亚办公，负责 TikTok 官方账号与达人合作',
    kpi: 'full',
    decisionType: 'feedback',
  },
  {
    key: 'thin-kpi',
    employeeNo: 'E2002',
    name: 'Rizky Pratama',
    department: '海外投放',
    role: 'Meta 广告投手',
    level: 'P5',
    hireDate: '2025-08-18',
    manager: '',
    currentSalary: 21000,
    salaryPercentile: null,
    employmentType: '全职',
    note: '印尼办公，新入职投手',
    kpi: 'two', // 只有 2 个月数据
    decisionType: 'feedback',
  },
  {
    key: 'no-kpi',
    employeeNo: 'E2003',
    name: 'Nguyen Thi Lan',
    department: '海外客服',
    role: '海外客服专员',
    level: '',
    hireDate: '',
    manager: 'Tran Minh（客服主管）',
    currentSalary: null,
    salaryPercentile: null,
    employmentType: '全职',
    note: '越南办公，入职日期与薪酬未录入',
    kpi: 'none', // 完全没有 KPI
    decisionType: 'coaching',
  },
  {
    key: 'no-attendance',
    employeeNo: 'E2004',
    name: ' Somchai Wong',
    department: '东南亚店铺运营',
    role: 'Shopee 店铺运营',
    level: 'P5',
    hireDate: '2024-01-15',
    manager: 'Li Wei（运营负责人）',
    currentSalary: 23000,
    salaryPercentile: 48,
    employmentType: '全职',
    note: '泰国办公，KPI 有分数但没录出勤',
    kpi: 'no-attendance',
    decisionType: 'salary',
  },
  {
    key: 'stale',
    employeeNo: 'E2005',
    name: 'Maria Santos',
    department: '欧美内容运营',
    role: 'Instagram / YouTube 内容运营',
    level: 'P6',
    hireDate: '2022-11-02',
    manager: 'Chen Hao（内容负责人）',
    currentSalary: 28000,
    salaryPercentile: 71,
    employmentType: '全职',
    note: '菲律宾办公，绩效数据停留在 2026-03',
    kpi: 'stale',
    decisionType: 'salary',
  },
  {
    key: 'missing-salary',
    employeeNo: 'E2006',
    name: 'Ahmad Faiz',
    department: '海外投放',
    role: 'TikTok 广告投手',
    level: 'P6',
    hireDate: '2023-07-10',
    manager: 'Wang Lei（投放负责人）',
    currentSalary: null,
    salaryPercentile: null,
    employmentType: '全职',
    note: '马来西亚办公，薪酬未录入，正在谈调薪',
    kpi: 'full',
    decisionType: 'salary',
  },
];

function scoreSeries(kind) {
  if (kind === 'full') return [96, 101, 105, 108, 112, 115];
  if (kind === 'two') return [92, 95];
  if (kind === 'none') return [];
  if (kind === 'no-attendance') return [88, 91, 93, 95, 97, 99];
  if (kind === 'stale') return [99, 101, 100, 102];
  return [];
}

async function main() {
  const dbFile = path.join(DATA_DIR, 'db.json');
  await fs.rm(dbFile, { force: true });
  await initStore();

  const s = db();
  const employees = [];
  const kpi = [];

  EMPLOYEES.forEach((e, i) => {
    const emp = {
      id: `emp_demo_${i + 1}`,
      employeeNo: e.employeeNo,
      name: e.name.trim(),
      department: e.department,
      role: e.role,
      level: e.level,
      hireDate: e.hireDate,
      status: 'active',
      employmentType: e.employmentType,
      email: `${e.employeeNo.toLowerCase()}@example.com`,
      phone: '',
      manager: e.manager,
      currentSalary: e.currentSalary,
      salaryPercentile: e.salaryPercentile,
      basePerformance: null,
      activePip: e.key === 'no-kpi',
      disciplineRecord: false,
      tags: ['海外'],
      note: e.note,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    employees.push(emp);

    const scores = scoreSeries(e.kpi);
    const months = e.kpi === 'stale'
      ? ['2025-12', '2026-01', '2026-02', '2026-03']
      : MONTHS.slice(0, scores.length);
    scores.forEach((score, idx) => {
      const withAttendance = e.kpi !== 'no-attendance';
      kpi.push({
        id: `kpi_demo_${i + 1}_${idx}`,
        employeeId: emp.id,
        month: months[idx],
        score,
        target: 100,
        rating: score >= 105 ? 'A' : score >= 95 ? 'B+' : score >= 85 ? 'B' : 'C',
        attendance: withAttendance ? 21 : null,
        workdays: withAttendance ? 22 : null,
        late: null,
        absence: withAttendance ? 1 : null,
        overtime: null,
        projects: null,
        dims: null,
        note: '',
        updatedAt: new Date().toISOString(),
      });
    });
  });

  await mutate((st) => {
    st.employees = employees;
    st.kpi = kpi;
    st.settings.company = '深圳跨境出海科技有限公司';
    st.settings.hrOwner = 'Chen Hao';
    st.settings.me = { name: 'Linda Zhou', title: '海外 HRBP', email: 'linda@example.com' };
    st.settings.onboarding = { done: true, step: 99, completedAt: new Date().toISOString() };
    st.settings.projects = [
      { id: 'prj_1', name: 'TikTok 东南亚内容矩阵', role: 'HR 支持', status: 'ongoing', startDate: '2026-06-01', endDate: '', note: '5 国账号运营' },
      { id: 'prj_2', name: '海外投手绩效体系改版', role: '项目负责人', status: 'planning', startDate: '2026-12-01', endDate: '', note: '' },
    ];
    return true;
  });

  // 规则：应用通用模板，让决策有依据
  for (const tpl of DEFAULT_RULES) {
    const rule = await createRule({ ...tpl, reason: '演示数据装载' }, 'system');
    await mutate((st) => {
      const target = st.rules.find((r) => r.id === rule.id);
      target.status = 'active';
      target.legal = true;
      target.publishedAt = new Date().toISOString();
      return true;
    });
  }

  await store.upsertReviewer({
    name: 'Chen Hao', title: '海外业务负责人', email: 'chenhao@example.com',
    roles: ['promotion', 'salary', 'pip'],
  }, 'system');

  const decisions = [];
  for (const [i, e] of EMPLOYEES.entries()) {
    const emp = employees[i];
    try {
      const d = await store.createDecision({
        employeeId: emp.id,
        decisionType: e.decisionType,
        proposal: `${emp.name}｜${e.decisionType === 'coaching' ? '安排一次辅导，明确改进目标' : e.decisionType === 'salary' ? '年度调薪评估' : '安排一次反馈沟通'}`,
        extraText: e.key === 'no-kpi' ? '主管反馈：响应速度待确认，暂无绩效数据。' : '',
        yearEnd: e.decisionType === 'salary'
          ? { period: '2026 年度', annualScore: 102, calibration: 'B+', rank: '8/24', budgetNote: '部门预算池 3%' }
          : undefined,
        useLLM: false,
      }, 'Linda Zhou（海外 HRBP）');
      decisions.push(d);
    } catch (err) {
      console.warn(`跳过 ${emp.name}:`, err.message);
    }
  }

  const st = db();
  console.log('');
  console.log(`✔ 员工 ${st.employees.length} 名，KPI ${st.kpi.length} 条，规则 ${st.rules.filter((r) => r.status === 'active').length} 条`);
  console.log(`✔ 建议单 ${decisions.length} 张`);
  console.log('');
  console.log('数据缺口检查：');
  for (const d of st.decisions) {
    const gaps = d.engine?.dataGaps || [];
    console.log(`  ${d.employeeName.padEnd(18)} ${d.decisionType.padEnd(10)} 缺口 ${gaps.length} 项`);
    for (const g of gaps) console.log(`      · [${g.severity}] ${g.message}`);
  }
  console.log('');
}

main().catch((err) => {
  console.error('演示数据生成失败:', err);
  process.exit(1);
});

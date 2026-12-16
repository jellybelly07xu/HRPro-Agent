import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deepClone, nowISO } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const EMPTY = () => ({
  meta: { schema: 2, createdAt: nowISO(), updatedAt: nowISO() },
  settings: {
    company: '',
    hrOwner: '',
    // 用户中心：当前使用者（HR）的基本信息与参与项目
    me: { name: '', title: '', email: '' },
    projects: [],
    // 首次进入的引导状态：done=false 时前端会弹出向导
    onboarding: { done: false, step: 0, completedAt: null },
    llm: {
      enabled: false,
      baseURL: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: '',
      // 留空则使用 server/prompts.js 里的默认系统提示词
      systemPrompt: '',
    },
    // 飞书开放平台应用凭据（用户自己填，不在代码里硬编码任何密钥）
    feishu: {
      enabled: false,
      appId: '',
      appSecret: '',
      baseURL: 'https://open.feishu.cn',
      lastSyncAt: null,
      lastSyncCount: 0,
    },
    kpi: {
      dimensions: [
        { key: 'performance', label: '业绩产出', weight: 30 },
        { key: 'ability', label: '专业能力', weight: 20 },
        { key: 'collaboration', label: '协作沟通', weight: 20 },
        { key: 'attendance', label: '出勤纪律', weight: 15 },
        { key: 'growth', label: '成长潜力', weight: 15 },
      ],
      monthTarget: 100,
    },
    decisionTypes: [
      // 日常管理动作：HR / 主管直接执行，不走重大人事审批
      { key: 'feedback', label: '反馈沟通', group: 'management', reviewerRole: '直属主管' },
      { key: 'oneOnOne', label: '单独交流', group: 'management', reviewerRole: '直属主管' },
      { key: 'coaching', label: '辅导计划', group: 'management', reviewerRole: '直属主管 + HRBP' },
      { key: 'goal', label: '目标澄清', group: 'management', reviewerRole: '直属主管' },
      { key: 'support', label: '资源与协作支持', group: 'management', reviewerRole: '部门负责人' },
      { key: 'retention', label: '留才沟通', group: 'management', reviewerRole: 'HRBP' },
      { key: 'custom', label: '自定义议题', group: 'management', reviewerRole: 'HRBP' },
      // 重大人事变动：必须先在年终校准录入指标
      { key: 'promotion', label: '晋升', group: 'yearEnd', reviewerRole: '部门负责人 + HRD' },
      { key: 'salary', label: '调薪', group: 'yearEnd', reviewerRole: 'HRD + 财务' },
      { key: 'warning', label: '纪律处分', group: 'yearEnd', reviewerRole: 'HRBP + 法务' },
      { key: 'termination', label: '解除劳动合同', group: 'yearEnd', reviewerRole: 'HRD + 法务' },
      { key: 'recognize', label: '评优表彰', group: 'yearEnd', reviewerRole: '部门负责人' },
      { key: 'transfer', label: '调岗/转岗', group: 'yearEnd', reviewerRole: '部门负责人 + HRBP' },
    ],
    // 年终校准：录入之后才允许发起晋升/调薪/处分等重大变动
    yearEnd: {
      enabled: false,
      period: '',
      budgetPool: '',
      calibrated: false,
      note: '',
    },
  },
  rules: [],
  ruleVersions: [],
  employees: [],
  kpi: [],
  decisions: [],
  reviewers: [],
  audit: [],
  seq: { rule: 0, decision: 0, version: 0 },
});

let state = null;
let writeChain = Promise.resolve();

export async function initStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(DB_FILE, 'utf8');
    state = JSON.parse(raw);
    const base = EMPTY();
    // 补齐旧版本缺字段，保证向前兼容
    for (const k of Object.keys(base)) {
      if (state[k] === undefined) state[k] = base[k];
      if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
        state[k] = { ...base[k], ...state[k] };
      }
    }
    state.settings.kpi = { ...base.settings.kpi, ...(state.settings.kpi || {}) };
    state.settings.llm = { ...base.settings.llm, ...(state.settings.llm || {}) };
    state.seq = { ...base.seq, ...(state.seq || {}) };
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    state = EMPTY();
    await persist();
  }
  return state;
}

export function db() {
  if (!state) throw new Error('store 未初始化');
  return state;
}

/** 读一份拷贝，避免调用方误改内存状态 */
export function snapshot() {
  return deepClone(db());
}

export async function persist() {
  const data = JSON.stringify(db(), null, 2);
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  writeChain = writeChain.then(async () => {
    await fs.writeFile(tmp, data, 'utf8');
    await fs.rename(tmp, DB_FILE);
  });
  return writeChain;
}

/**
 * 所有写操作都走这里：fn 直接在内存 state 上改，成功后才落盘；
 * fn 抛错则内存回滚，保证「要么全成功，要么不变」。
 */
export async function mutate(fn) {
  const backup = JSON.stringify(db());
  let result;
  try {
    result = await fn(db());
  } catch (err) {
    state = JSON.parse(backup);
    throw err;
  }
  db().meta.updatedAt = nowISO();
  await persist();
  return result;
}

/** 追加一条审计日志（不落盘，由外层 mutate 统一落盘） */
export function auditIn(s, entry) {
  s.audit.unshift({
    id: `aud_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    at: nowISO(),
    actor: entry.actor || 'system',
    action: entry.action,
    targetType: entry.targetType || '',
    targetId: entry.targetId || '',
    summary: entry.summary || '',
    detail: entry.detail ?? null,
  });
  if (s.audit.length > 2000) s.audit.length = 2000;
}

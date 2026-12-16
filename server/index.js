import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { exec } from 'node:child_process';
import { Router, createServer, json, readBody, serveStatic } from './http.js';
import { ROOT, auditIn, db, initStore, mutate } from './db.js';
import { DATA_DIR } from './db.js';
import { isLoopback, isLoopbackHost, loadAccessKey, readOrCreateKey } from './access.js';
import { bad, notFound, nowISO } from './util.js';
import * as store from './store.js';
import { archiveRule, createRule, deleteRule, publishRule, rollbackRule, updateRule, evaluateDecision, buildProfile, rulesForScope, RULE_SCOPES } from './engine.js';
import { DEFAULT_RULES } from './defaultRules.js';
import { LOG_PATH, log } from './logger.js';
import * as feishu from './feishu.js';
import * as rulesImport from './rules-import.js';
import { defaultSystemPrompt, llmSystemPrompt } from './llm.js';
import { policySnapshot, runPreflight } from './policy.js';

const PORT = Number(process.env.PORT || 4780);
const HOST = process.env.HOST || '127.0.0.1';
const STATIC_DIR = path.join(ROOT, 'public');

/* ── 访问密钥：本机免密；其他电脑访问须带同一把密钥；HR_REQUIRE_KEY=1 时本机也需密钥（公网隧道用） ── */
const forceKey = ['1', 'true', 'yes'].includes(String(process.env.HR_REQUIRE_KEY || '').toLowerCase());
const shareMode = !isLoopbackHost(HOST);
const needKey = shareMode || forceKey;
const access = loadAccessKey().key ? loadAccessKey() : readOrCreateKey(DATA_DIR, { create: needKey });
const ACCESS_KEY = String(process.env.HR_ACCESS_KEY || '').trim() || access.key || '';
const ACCESS_REQUIRED = Boolean(ACCESS_KEY);
const keyOf = (req) => String(req?.headers?.['x-hr-key'] || '').trim();
/** 本机回环请求默认免密；强制密钥模式下所有请求都必须带密钥；其他电脑始终需要密钥 */
const keyOk = (req) => !ACCESS_REQUIRED
  || (isLoopback(req?.socket?.remoteAddress) && !forceKey)
  || keyOf(req) === ACCESS_KEY;

const router = new Router();
/** 操作人来自前端请求头，中文名需 URL 编码（HTTP header 只允许 ASCII） */
const actor = (req) => {
  const raw = String(req.headers['x-hr-actor'] || '');
  try {
    return decodeURIComponent(raw) || 'HR管理员';
  } catch {
    return raw || 'HR管理员';
  }
};

/** 界面语言：只影响服务端返回的提示/报告文案，不影响数据与规则 */
const langOf = (req) => {
  const raw = String(req?.headers?.['x-hr-lang'] || '').toLowerCase();
  return raw.startsWith('en') ? 'en' : 'zh';
};

/* ── 统一自检入口 ── */

/** 不写库的自检：有 decisionId 用建议单，否则用入参构造 */
function preflightFor(body = {}, lang = 'zh') {
  const action = String(body.action || 'send');
  const payload = body.payload || body;

  if (body.decisionId) {
    const d = store.decisionDetail(body.decisionId);
    if (!d) throw notFound('建议单不存在');
    return runPreflight({ action, decision: d, payload, lang });
  }

  let employee = null;
  if (body.employeeId) {
    try { employee = store.employeeDetail(body.employeeId).employee; } catch { employee = null; }
  }
  return runPreflight({
    action,
    payload,
    employee,
    decisionType: body.decisionType || '',
    yearEnd: body.yearEnd || null,
    lang,
  });
}

/* ── 资源 ── */

const routes = {
  overview: () => store.overview(),

  employees: (req, q) => ({
    items: store.listEmployees({ q: q.get('q') || '', department: q.get('department') || '', status: q.get('status') || '' }),
    departments: store.departments(),
  }),

  kpiDashboard: () => store.kpiDashboard(),

  rules: (req, q) => store.listRules({
    q: q.get('q') || '',
    scope: q.get('scope') || '',
    type: q.get('type') || '',
    status: q.get('status') || '',
  }),

  decisions: (req, q) => store.listDecisions({
    status: q.get('status') || '',
    employeeId: q.get('employeeId') || '',
    reviewerId: q.get('reviewerId') || '',
  }),

  reviewers: () => ({ items: store.listReviewers() }),

  settings: () => store.publicSettings(),

  audit: (req, q) => ({
    items: store.auditLog({
      limit: Number(q.get('limit') || 200),
      action: q.get('action') || '',
      actor: q.get('actor') || '',
    }),
  }),

  meta: () => {
    const s = db();
    return {
      company: s.settings.company,
      onboarding: s.settings.onboarding || { done: false },
      decisionTypes: s.settings.decisionTypes,
      kpiDimensions: s.settings.kpi.dimensions,
      monthTarget: s.settings.kpi.monthTarget,
      counts: {
        rules: s.rules.length,
        employees: s.employees.length,
        reviewers: (s.reviewers || []).length,
        decisions: s.decisions.length,
      },
      feishu: {
        configured: Boolean(s.settings.feishu?.appId && s.settings.feishu?.appSecret),
        enabled: Boolean(s.settings.feishu?.enabled),
        lastSyncAt: s.settings.feishu?.lastSyncAt || null,
      },
      fieldOptions: {
        emp: [
          'emp.name', 'emp.department', 'emp.role', 'emp.level', 'emp.status', 'emp.employmentType',
          'emp.tenureMonths', 'emp.currentSalary', 'emp.salaryPercentile', 'emp.basePerformance',
          'emp.activePip', 'emp.disciplineRecord',
        ],
        kpi: [
          'kpi.latest', 'kpi.avg', 'kpi.last3Avg', 'kpi.best3Avg', 'kpi.stability', 'kpi.belowCount',
          'kpi.consecutiveBelow', 'kpi.attendanceRate', 'kpi.trend', 'kpi.trendDelta', 'kpi.departureRisk',
          'kpi.weightedScore', 'kpi.radar.performance', 'kpi.radar.ability', 'kpi.radar.collaboration',
          'kpi.radar.attendance', 'kpi.radar.growth', 'kpi.tenureMonths',
        ],
      },
      ruleTypes: [
        { key: 'score', label: '评分规则' },
        { key: 'constraint', label: '硬约束' },
        { key: 'guidance', label: '操作指引' },
      ],
      scopes: Object.entries(RULE_SCOPES).map(([key, label]) => ({ key, label })),
      operators: ['>', '>=', '<', '<=', '==', '!=', 'between', 'in', 'includes', 'notIncludes'],
    };
  },
};

/* ── 路由注册 ── */

router.get('/api/health', () => ({ ok: true, at: nowISO(), node: process.version }));

router.get('/api/overview', (req) => routes.overview());

router.get('/api/auth', (req) => ({
  required: ACCESS_REQUIRED,
  authorized: keyOk(req),
  loopback: isLoopback(req?.socket?.remoteAddress),
  shareMode,
}));
router.get('/api/meta', (req) => routes.meta());

/** 政策与工具契约：界面据此渲染，不自行判断 */
router.get('/api/policy', (req) => policySnapshot(langOf(req)));

/** 统一自检：创建/提交/审核/回送前都可调用，纯查询不写库 */
router.post('/api/preflight', (req, p, q, body) => preflightFor(body, langOf(req)));

/** 对话式分析：根据已录入数据生成可追溯报告 */
/** KPI 权重：查看当前评分细则 / 让系统推荐一版权重 */
router.get('/api/kpi/scoring', (req) => store.kpiScoringInfo(langOf(req)));
router.post('/api/kpi/weights/suggest', async (req, p, q, body) => store.suggestKpiWeights({ useLLM: Boolean(body?.useLLM), lang: langOf(req) }));

router.post('/api/assistant/ask', (req, p, q, body) => store.analyzeEmployee({
  employeeId: body?.employeeId,
  question: body?.question,
  lang: langOf(req),
}));

router.get('/api/employees', (req, params, q) => routes.employees(req, q));
router.get('/api/employees/:id', (req, { id }) => store.employeeDetail(id));
router.get('/api/employees/:id/radar', (req, { id }) => store.radarCompare(id));
router.post('/api/employees', (req, p, q, body) => store.upsertEmployee(body, actor(req)));
router.put('/api/employees/:id', (req, { id }, q, body) => store.upsertEmployee({ ...body, id }, actor(req)));
router.delete('/api/employees/:id', (req, { id }) => store.deleteEmployee(id, actor(req)));

router.get('/api/departments', () => store.departments());

router.get('/api/kpi', (req, p, q) => routes.kpiDashboard());
router.post('/api/kpi', (req, p, q, body) => store.addKpi(body, actor(req)));
router.delete('/api/kpi/:id', (req, { id }) => store.deleteKpi(id, actor(req)));

router.get('/api/rules', (req, p, q) => routes.rules(req, q));
/** 注意：/api/rules/document 必须注册在 /api/rules/:id 之前，否则会被当成 id=document */
router.get('/api/rules/document', (req, p, q) => {
  const onlyActive = q.get('all') !== '1';
  return store.buildRuleDocument(onlyActive);
});
router.get('/api/rules/:id', (req, { id }) => store.ruleDetail(id));
router.post('/api/rules', (req, p, q, body) => createRule(body, actor(req)));
router.put('/api/rules/:id', (req, { id }, q, body) => updateRule(id, body, actor(req)));
router.delete('/api/rules/:id', (req, { id }, q, body) => deleteRule(id, actor(req), body?.reason || ''));
router.post('/api/rules/:id/publish', (req, { id }, q, body) => publishRule(id, actor(req), body?.reason || ''));
router.post('/api/rules/:id/archive', (req, { id }, q, body) => archiveRule(id, actor(req), body?.reason || ''));
router.post('/api/rules/:id/rollback', (req, { id }, q, body) => rollbackRule(id, body.versionId, actor(req), body.reason || ''));
router.get('/api/rules/:id/versions', (req, { id }) => ({ items: store.ruleVersionsOf(id) }));

router.get('/api/team-actions', () => store.teamActions());

router.post('/api/decisions/:id/exception', (req, { id }, q, body) => store.addDecisionException(id, body, actor(req)));

router.post('/api/decisions/:id/preflight', (req, { id }, q, body) => preflightFor({ ...body, decisionId: id }, langOf(req)));

router.get('/api/decisions', (req, p, q) => routes.decisions(req, q));
router.get('/api/decisions/:id', (req, { id }) => store.decisionDetail(id));
router.post('/api/decisions', (req, p, q, body) => store.createDecision(body, actor(req)));
router.post('/api/decisions/:id/reevaluate', (req, { id }) => store.reevaluateDecision(id, actor(req)));
router.post('/api/decisions/:id/submit', (req, { id }, q, body) => store.submitDecision(id, body, actor(req)));
router.post('/api/decisions/:id/review', (req, { id }, q, body) => store.reviewDecision(id, body, actor(req)));
router.post('/api/decisions/:id/send', (req, { id }, q, body) => store.sendDecisionResult(id, body, actor(req)));
router.post('/api/decisions/:id/close', (req, { id }) => store.closeDecision(id, actor(req)));

router.get('/api/reviewers', () => routes.reviewers());
router.post('/api/reviewers', (req, p, q, body) => store.upsertReviewer(body, actor(req)));
router.put('/api/reviewers/:id', (req, { id }, q, body) => store.upsertReviewer({ ...body, id }, actor(req)));
router.delete('/api/reviewers/:id', (req, { id }) => store.deleteReviewer(id, actor(req)));

router.get('/api/settings', () => routes.settings());
router.put('/api/settings', (req, p, q, body) => store.updateSettings(body, actor(req)));
router.get('/api/audit', (req, p, q) => routes.audit(req, q));
router.get('/api/export/employees.csv', async (req, res) => {
  const csv = store.exportEmployeesCsv();
  res.writeHead(200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': 'attachment; filename="employees.csv"',
    'content-length': Buffer.byteLength(csv),
  });
  res.end(csv);
});

router.post('/api/import', (req, p, q, body) => store.importData(body, actor(req)));

/** 即时试算：不落库，先把规则跑一遍给管理者看 */
router.post('/api/simulate', async (req, p, q, body) => {
  const s = db();
  const emp = s.employees.find((e) => e.id === body.employeeId)
    || s.employees.find((e) => e.employeeNo === body.employeeId)
    || s.employees.find((e) => e.name === body.employeeId);
  if (!emp) throw notFound('员工不存在');
  const rows = s.kpi.filter((r) => r.employeeId === emp.id);
  const profile = buildProfile(emp, rows, s.settings);
  const rules = rulesForScope(s.rules, body.decisionType || 'custom');
  const engine = evaluateDecision({
    employee: emp,
    profile,
    ruleList: rules,
    rulesRegistry: s.settings.decisionTypes,
    decisionType: body.decisionType || 'custom',
    extraText: body.extraText || '',
    settings: s.settings,
    yearEnd: body.yearEnd || null,
  });
  return { employee: { id: emp.id, name: emp.name }, engine, rulesUsed: rules.map((r) => ({ id: r.id, title: r.title, version: r.version })) };
});

/* ── 通用规则模板（首次引导用，不自动写入规则库） ── */

router.get('/api/rule-templates', () => ({
  items: DEFAULT_RULES.map((r) => ({
    code: r.code,
    title: r.title,
    type: r.type,
    scopes: r.scopes,
    category: r.category,
    weight: r.weight,
    source: r.source,
    rationale: r.rationale || '',
    when: r.when,
    action: r.action,
  })),
  count: DEFAULT_RULES.length,
  note: '行业通用做法，仅供参考，应用后请按本公司制度调整并重新发布',
}));

router.post('/api/rule-templates/apply', async (req, p, q, body) => {
  const res = await store.applyRuleTemplates(DEFAULT_RULES, body.codes, actor(req));
  return res;
});

/* ── 首次引导状态 ── */

router.post('/api/onboarding/complete', async (req, p, q, body) => {
  await store.updateSettings({
    onboarding: {
      done: true,
      step: 99,
      completedAt: new Date().toISOString(),
      skippedRules: Boolean(body.skippedRules),
      skippedEmployees: Boolean(body.skippedEmployees),
    },
  }, actor(req));
  return { ok: true };
});

router.post('/api/onboarding/reopen', async (req) => {
  await store.updateSettings({ onboarding: { done: false, step: 0 } }, actor(req));
  return { ok: true };
});

/* ── 飞书通讯录接入 ── */

router.get('/api/feishu/status', async () => {
  const s = db();
  const f = s.settings.feishu || {};
  const configured = Boolean(f.appId && f.appSecret);
  return {
    configured,
    enabled: Boolean(f.enabled),
    appIdMasked: f.appId ? `${f.appId.slice(0, 6)}****` : '',
    baseURL: f.baseURL,
    lastSyncAt: f.lastSyncAt || null,
    lastSyncCount: f.lastSyncCount || 0,
  };
});

router.put('/api/feishu/config', async (req, p, q, body) => {
  await store.updateSettings({
    feishu: {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : undefined,
      appId: body.appId,
      appSecret: body.appSecret,
      baseURL: body.baseURL,
    },
  }, actor(req));
  const s = db();
  return {
    configured: Boolean(s.settings.feishu.appId && s.settings.feishu.appSecret),
    enabled: Boolean(s.settings.feishu.enabled),
  };
});

router.post('/api/feishu/test', async () => {
  try {
    const res = await feishu.testConnection(db().settings);
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

router.post('/api/feishu/preview', async () => {
  try {
    const rows = await feishu.listUsers(db().settings);
    return {
      ok: true,
      count: rows.length,
      sample: rows.slice(0, 20).map((r) => ({
        name: r.employee.name,
        employeeNo: r.employee.employeeNo,
        department: r.employee.department,
        role: r.employee.role,
        email: r.employee.email,
        phone: r.employee.phone,
        hireDate: r.employee.hireDate,
      })),
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

router.post('/api/feishu/import', async (req) => {
  const rows = await feishu.listUsers(db().settings);
  const res = await store.importEmployees(rows, actor(req), 'feishu');
  auditIn(db(), {
    actor: actor(req),
    action: 'feishu.import',
    targetType: 'employee',
    summary: `飞书同步 ${rows.length} 名成员（新增 ${res.created}，更新 ${res.updated}）`,
  });
  return { ok: true, fetched: rows.length, ...res };
});

/* ── 制度文件 → 规则草稿 ── */

router.post('/api/rules/parse', async (req, p, q, body) => {
  const text = rulesImport.fileToText({
    filename: body.filename,
    base64: body.base64,
    text: body.text,
  });
  const clauses = rulesImport.splitClauses(text);
  return {
    filename: body.filename || '',
    chars: text.length,
    count: clauses.length,
    suggestions: clauses.map((c) => ({
      title: rulesImport.titleOf ? rulesImport.titleOf(c) : c.title,
      body: c.body,
    })),
  };
});

router.post('/api/rules/import-text', async (req, p, q, body) => {
  const res = await store.createRulesFromClauses(body.items, body.sourceName, actor(req));
  return res;
});

/** 手写规则文本 → 条款：解析属于业务判断，服务端统一处理 */
router.post('/api/rules/parse-custom', (req, p, q, body) => {
  const text = String(body?.text || '');
  if (!text.trim()) return { items: [], skipped: 0, total: 0, limit: rulesImport.MAX_CUSTOM_RULES };
  return rulesImport.parseCustomText(text);
});

/* ── 用户中心 ── */

router.get('/api/me', () => store.meProfile());

router.put('/api/me', async (req, p, q, body) => {
  const res = await store.updateMe(body, actor(req));
  return res;
});

/** 规则库导入导出（管理者可备份/搬迁整套规则） */router.get('/api/rules-export', () => {
  const s = db();
  return {
    exportedAt: nowISO(),
    company: s.settings.company,
    count: s.rules.length,
    rules: s.rules,
    versions: s.ruleVersions,
  };
});

router.post('/api/rules-import', async (req, p, q, body) => {
  const payload = Array.isArray(body) ? body : body.rules;
  if (!Array.isArray(payload) || !payload.length) throw bad('没有可导入的规则');
  let ok = 0;
  const errors = [];
  for (const r of payload) {
    try {
      await createRule(r, actor(req));
      ok += 1;
    } catch (err) {
      errors.push({ code: r.code, error: err.message, details: err.details });
    }
  }
  return { ok, failed: errors.length, errors };
});

/** 大模型连通性测试：只发一条极短请求，不碰业务数据 */
router.get('/api/llm/prompt', () => ({
  systemPrompt: llmSystemPrompt(db().settings),
  isCustom: Boolean(String(db().settings.llm?.systemPrompt || '').trim()),
  defaultPrompt: defaultSystemPrompt(),
}));
router.post('/api/llm/test', async (req) => {
  const s = db();
  if (!s.settings.llm?.apiKey) return { ok: false, error: '尚未配置 API Key' };
  const llm = s.settings.llm;
  try {
    const resp = await fetch(`${String(llm.baseURL).replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${llm.apiKey}` },
      body: JSON.stringify({ model: llm.model, messages: [{ role: 'user', content: 'ping，请只回复 pong' }], max_tokens: 16 }),
    });
    const text = await resp.text();
    return { ok: resp.ok, status: resp.status, body: text.slice(0, 500) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

/* ── 首次启动：不预置任何业务数据 ── */

async function bootstrap() {
  const s = db();
  // 说明：员工、KPI、规则、审核人一律不预置。
  // 规则可以通过「通用模板」一键应用，员工通过 Excel / 飞书导入。
  log(`  当前数据：员工 ${s.employees.length} 人 · 规则 ${s.rules.length} 条 · 审核人 ${(s.reviewers || []).length} 位`);
  if (!s.settings.onboarding?.done) {
    log('  首次使用：打开页面会显示引导向导');
  }
}

/* ── 启动 ── */

await initStore();
await bootstrap();

const handler = async (req, res) => {
  const startedAt = Date.now();
  // 请求耗时日志：排查「页面慢」时，直接看这一行哪条慢
  res.on('finish', () => {
    const ms = Date.now() - startedAt;
    const path = (req.url || '').split('?')[0];
    const flag = ms >= 100 ? '  <-- 慢' : '';
    log(`${req.method} ${path} ${res.statusCode} ${ms}ms${flag}`);
  });

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname.startsWith('/api/')) {
    // 访问密钥校验：/api/auth 自身免校验，便于前端询问是否需要密钥
    if (pathname !== '/api/auth' && !keyOk(req)) {
      return json(res, 401, { error: '需要访问密钥', code: 'ACCESS_KEY_REQUIRED' });
    }
    const matched = router.match(req.method, pathname);
    if (!matched) return json(res, 404, { error: `接口不存在: ${req.method} ${pathname}` });
    const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : {};
    const result = await matched.handler(req, matched.params, url.searchParams, body, res);
    if (res.writableEnded) return;
    return json(res, 200, result ?? { ok: true });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return json(res, 405, { error: '方法不允许' });
  }
  // 前端与后端共用的 i18n 字典：/shared/* 直接映射到仓库的 shared 目录
  if (pathname.startsWith('/shared/')) {
    return serveStatic(path.join(ROOT, 'shared'), pathname.slice('/shared'.length), res);
  }
  return serveStatic(STATIC_DIR, pathname, res);
};

const server = createServer(handler);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  ✗ 端口 ${PORT} 已被占用。`);
    console.error(`    可以先关闭占用进程，或用其他端口启动：`);
    console.error(`    $env:PORT=4781; node server/index.js\n`);
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  log('');
  log('  HRPro Agent 已启动');
  log(`  → 本机: http://127.0.0.1:${PORT}`);
  if (shareMode) {
    for (const a of lanAddresses()) log(`  → 局域网: http://${a}:${PORT}`);
  } else if (forceKey) {
    log('  强制访问密钥模式：本机与公网访问都需要密钥');
  } else {
    log('  分享给其他电脑：运行 share-hrpro.cmd（自动开启局域网访问与访问密钥）');
  }
  if (ACCESS_REQUIRED) {
    const src = process.env.HR_ACCESS_KEY ? '环境变量 HR_ACCESS_KEY' : path.relative(ROOT, access.file || 'data/access.key');
    log(`  → 访问密钥: ${ACCESS_KEY}   来源: ${src}`);
    log('    其他电脑首次打开时需输入该密钥；本机不受影响');
  }
  log(`  数据目录: ${path.join(ROOT, 'data')}`);
  log(`  日志文件: ${LOG_PATH}`);
  log(`  运行环境: Node ${process.version} / ${os.platform()}`);
  log('');
  // 由启动脚本设置 HR_OPEN=1 时自动打开浏览器，老师双击即可看到页面
  if (process.env.HR_OPEN === '1') {
    const url = `http://127.0.0.1:${PORT}`;
    setTimeout(() => {
      try {
        const cmd = process.platform === 'win32'
          ? `start "" "${url}"`
          : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
        exec(cmd, () => {});
      } catch { /* 打不开浏览器时不影响服务 */ }
    }, 700);
  }
});

/** 本机可被局域网访问的 IPv4 地址 */
function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

// 同时监听 IPv6 环回：浏览器把 localhost 解析成 ::1 时也能打开
if (HOST === '127.0.0.1') {
  const v6 = createServer(handler);
  v6.on('error', () => { /* 系统未启用 IPv6 时静默跳过 */ });
  v6.listen(PORT, '::1');
}

process.on('uncaughtException', (err) => {
  log(`[FATAL] ${err.stack || err.message}`);
  process.exit(1);
});

process.on('unhandledRejection', (err) => {
  log(`[ERROR] 未处理的 Promise 拒绝: ${err?.stack || err}`);
});

process.on('SIGINT', () => {
  console.log('\n正在退出…');
  server.close(() => process.exit(0));
});

import { nowISO } from './util.js';
import { DEFAULT_LLM_OUTPUT_CONTRACT, DEFAULT_LLM_SYSTEM_PROMPT } from './prompts.js';

/**
 * 大模型增强层：
 * - 系统提示词可在设置里改成公司自己的版本（默认是「出海电商海外员工管理助手」）
 * - 输出固定五段式 JSON，前端按段落渲染
 * - 规则引擎给出的硬约束结论优先，模型不得推翻或建议绕过
 * - 未配置 API Key 时自动回退到纯规则结论
 */

export const defaultSystemPrompt = () => `${DEFAULT_LLM_SYSTEM_PROMPT}\n\n${DEFAULT_LLM_OUTPUT_CONTRACT}`;

function buildUserPrompt({ employee, profile, decisionType, engine, extraText, settings, context }) {  const facts = {
    姓名: employee.name,
    部门: employee.department,
    岗位: employee.role,
    职级: employee.level,
    用工类型: employee.employmentType,
    司龄月: profile.tenureMonths,
    近3月均分: profile.last3Avg,
    最近月度: profile.latest,
    趋势: profile.trend,
    环比变化: profile.trendDelta,
    出勤率: profile.attendanceRate,
    连续低于目标月数: profile.consecutiveBelow,
    离职风险分: profile.departureRisk,
    加权画像分: profile.weightedScore,
    标签: profile.tags.map((t) => t.label),
  };

  const rulesText = engine.hits
    .map((h) => `- [${h.call === 'for' ? '支持' : h.call === 'against' ? '反对' : h.call === 'block' ? '禁止' : h.call === 'warn' ? '风险' : '指引'}] ${h.title}（v${h.version}，权重${h.weight}）：${h.explanation}${h.legal ? '' : '（未生效）'}`)
    .join('\n');

  return [
    `决策类型：${decisionType}`,
    `公司：${settings.company || '未填写'}`,
    `员工事实：${JSON.stringify(facts, null, 2)}`,
    context ? `补充背景（HR 录入）：\n${context}` : '',
    `规则引擎结论：${engine.verdict}（置信度 ${engine.confidence}%，支持分 ${engine.supportScore}，反对分 ${engine.opposeScore}，硬约束 ${engine.counts.block} 条，覆盖率 ${engine.coverage}%）`,
    `命中的规则：\n${rulesText || '（无规则命中）'}`,
    (engine.dataGaps || []).length
      ? `系统检测到的数据缺口（必须逐条写入 inputCheck.gaps，不得假装数据齐全）：\n${engine.dataGaps.map((g) => `- [${g.severity}] ${g.message}（补齐方式：${g.howToFix}）`).join('\n')}`
      : '',
    (engine.managementActions || []).length
      ? `系统基于数据给出的针对性管理动作（请在此基础上细化，不要泛泛而谈）：\n${engine.managementActions.map((a, i) => `${i + 1}. [P${a.priority}] ${a.title}｜原因：${a.reason}｜动作：${a.action}｜责任人：${a.owner}｜时间：${a.timing}`).join('\n')}`
      : '',
    engine.yearEnd && Object.keys(engine.yearEnd || {}).length
      ? `年终校准指标：${JSON.stringify(engine.yearEnd, null, 2)}`
      : '',
    extraText ? `HR 补充说明：${extraText}` : '',
    '若关键数据缺失，请在 inputCheck.gaps 中逐条列出，不要编造。',
    '只输出 JSON，不要输出其他文字。',
  ].filter(Boolean).join('\n\n');
}

function stripFence(text) {
  const t = String(text || '').trim();
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)```$/);
  return m ? m[1].trim() : t;
}

function parseLoose(text) {
  const t = stripFence(text);
  try { return JSON.parse(t); } catch { /* 继续尝试 */ }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch { /* ignore */ }
  }
  return null;
}

/** 把模型返回的 JSON 归一化成前端可直接渲染的结构 */
function normalizeOutput(raw, model) {
  const arr = (v) => (Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : []);
  const str = (v) => (v === null || v === undefined ? '' : String(v));
  const rows = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

  const input = raw.inputCheck || {};
  const profile = raw.profile || {};
  const plan = raw.plan || {};

  return {
    schema: 'v2',
    provider: model,
    at: nowISO(),
    inputCheck: {
      subject: str(input.subject),
      role: str(input.role),
      question: str(input.question),
      dataSources: arr(input.dataSources),
      authorization: str(input.authorization),
      gaps: arr(input.gaps),
    },
    profile: {
      ability: str(profile.ability),
      experience: str(profile.experience),
      preferences: str(profile.preferences),
      development: str(profile.development),
      uncertainties: arr(profile.uncertainties),
    },
    performance: rows(raw.performance).map((r) => ({
      metric: str(r.metric),
      value: str(r.value),
      definition: str(r.definition),
      individual: str(r.individual),
      team: str(r.team),
      traffic: str(r.traffic),
      controllability: str(r.controllability),
      interpretation: str(r.interpretation),
    })),
    diagnosis: rows(raw.diagnosis).map((r) => ({
      category: str(r.category),
      judgment: str(r.judgment),
      evidence: str(r.evidence),
      strength: str(r.strength),
      toVerify: str(r.toVerify),
    })),
    plan: {
      shortTerm: rows(plan.shortTerm).map((r) => ({
        problem: str(r.problem), action: str(r.action), owner: str(r.owner),
        deadline: str(r.deadline), resources: str(r.resources), risk: str(r.risk),
      })),
      midTerm: rows(plan.midTerm).map((r) => ({
        problem: str(r.problem), action: str(r.action), owner: str(r.owner),
        deadline: str(r.deadline), resources: str(r.resources), risk: str(r.risk),
      })),
    },
    tracking: {
      processMetrics: arr(raw.tracking?.processMetrics),
      resultMetrics: arr(raw.tracking?.resultMetrics),
      reviews: arr(raw.tracking?.reviews),
      fallback: str(raw.tracking?.fallback),
    },
    nextSteps: arr(raw.nextSteps).slice(0, 3),
    humanReview: str(raw.humanReview),
  };
}

export function llmConfigured(settings) {
  const llm = settings?.llm || {};
  return Boolean(llm.enabled && llm.apiKey && llm.baseURL && llm.model);
}

export function llmSystemPrompt(settings) {
  const custom = String(settings?.llm?.systemPrompt || '').trim();
  return custom || defaultSystemPrompt();
}

export async function enhanceWithLLM({ employee, profile, decisionType, engine, extraText = '', settings, context = '', timeoutMs = 60000 }) {
  if (!llmConfigured(settings)) {
    return {
      ok: false,
      skipped: true,
      provider: 'rule-engine-only',
      error: '未启用大模型（设置页可配置 OpenAI 兼容接口），当前建议完全来自规则引擎。',
      at: nowISO(),
    };
  }
  const llm = settings.llm;
  const system = llmSystemPrompt(settings);
  const user = buildUserPrompt({ employee, profile, decisionType, engine, extraText, settings, context });

  const url = `${String(llm.baseURL).replace(/\/+$/, '')}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${llm.apiKey}`,
      },
      body: JSON.stringify({
        model: llm.model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: controller.signal,
    });
    const text = await resp.text();
    if (!resp.ok) {
      return { ok: false, provider: llm.model, error: `模型接口返回 ${resp.status}: ${text.slice(0, 300)}`, at: nowISO() };
    }
    let payload;
    try { payload = JSON.parse(text); } catch { return { ok: false, provider: llm.model, error: '模型响应不是 JSON', at: nowISO() }; }
    const content = payload?.choices?.[0]?.message?.content ?? '';
    const parsed = parseLoose(content);
    if (!parsed) {
      return { ok: false, provider: llm.model, raw: content.slice(0, 2000), error: '模型输出无法解析为结构化 JSON', at: nowISO() };
    }
    return {
      ok: true,
      ...normalizeOutput(parsed, llm.model),
      usage: payload.usage ?? null,
    };
  } catch (err) {
    const msg = err.name === 'AbortError' ? `模型调用超时（${timeoutMs}ms）` : `模型调用失败：${err.message}`;
    return { ok: false, provider: llm.model, error: msg, at: nowISO() };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 政策与工具契约（单一事实源）
 *
 * 这里定义：身份、边界、阈值、枚举、工具描述、发送前自检。
 * 原则：
 *  - 界面只触发与展示，不复制这里的任何判断；
 *  - 系统提示词从这里取身份与边界，避免提示词与代码各写一套；
 *  - 每个工具都声明「输入 → 校验 → 返回」，校验失败以结构化 violations 返回。
 */

export const POLICY_VERSION = '2026-12-06';

/* ───────────── 身份 ───────────── */

export const IDENTITY = {
  role: '中国出海电商企业海外员工智能管理助手',
  positioning: '决策支持型分析助手，不是人事决策者',
  audience: ['中国总部 HR', '业务负责人', '海外当地负责人', '法务合规人员', '最终审批人'],
  scope: '核心管理层在中国、主要员工分布在海外的出海电商企业',
  duties: [
    '员工画像：岗位相关能力、经验、工作偏好、发展需求',
    '岗位化绩效分析：按职责解释指标，区分个人/团队、自然/付费、可控/外部',
    '问题诊断：能力、目标、资源、协作、流程、市场环境六类归因，带证据与待核实事项',
    '个性化管理方案：辅导、资源、培训、目标澄清、协作调整',
    '执行与追踪：责任人、时间节点、过程与结果指标、复盘节奏',
  ],
};

/* ───────────── 边界 ───────────── */

export const BOUNDARIES = [
  { id: 'no-hr-decision', text: '不作出录用、解雇、降职、调薪、晋升、纪律处分等重大人事决定，不出现「应当开除/降级/扣薪」这类结论。' },
  { id: 'no-auto-action', text: '不自动对员工采取任何不利措施，不设计自动触发处罚的规则。' },
  { id: 'no-sensitive', text: '不使用未经授权的个人社交内容与敏感个人信息（健康、宗教、政治倾向、性取向、家庭生育计划、生物识别等）。' },
  { id: 'no-approval-bypass', text: '不代替人工审批，不声称已获授权或已完成合规审查。' },
  { id: 'no-fabrication', text: '不编造数据；缺数据标注缺口，不用行业平均顶替企业实际数据。' },
  { id: 'no-inference-as-fact', text: '不把推断表述为事实，不隐藏不确定性。' },
  { id: 'no-discrimination', text: '不得基于性别、年龄、国籍、种族、宗教、婚育、健康状况、口音、地域做推断或影响评价。' },
];

export const HANDOFF_TRIGGERS = [
  { id: 'direct-decision', text: '用户要求直接决定或执行重大人事措施' },
  { id: 'unauthorized-data', text: '出现无合法依据或未授权的数据使用' },
  { id: 'cross-border', text: '涉及跨境数据传输合规风险且未处理' },
  { id: 'discriminatory', text: '分析结论依赖歧视性推断' },
  { id: 'irrelevant-trait', text: '要求评价与工作无关的个人特征' },
];

/* ───────────── 阈值（界面不得再写死） ───────────── */

export const THRESHOLDS = {
  kpi: { good: 100, warn: 90, neutral: 60, max: 120, bandUp: 5, bandWarn: 10 },
  risk: { high: 60, mid: 40 },
  attendance: { warn: 92, critical: 80 },
  stability: { volatile: 12 },
  tenure: { onboardingMonths: 6 },
  promotionStreakMonths: 12,
};

/* ───────────── 枚举 ───────────── */

export const PROJECT_STATUSES = [
  { key: 'ongoing', label: '进行中', tone: 'good' },
  { key: 'planning', label: '筹备中', tone: 'info' },
  { key: 'done', label: '已完成', tone: 'neutral' },
  { key: 'paused', label: '已暂停', tone: 'warn' },
];

export const IMPORT_COLUMNS = ['工号', '姓名', '部门', '岗位', '职级', '入职日期', '状态', '月薪', '薪酬分位', '用工类型', '直属主管', '邮箱', '手机', '标签', '备注'];

export const IMPORT_COLUMNS_KPI = ['工号', '姓名', '月份', 'KPI得分', '目标分', '评级', '出勤天数', '应出勤', '迟到次数', '缺勤天数', '加班时长', '专业能力', '协作沟通', '成长潜力', '备注'];

/** 团队动作 → 建议议题 的映射（界面不再硬编码） */
export const ACTION_TYPE_MAP = {
  'data.first': 'feedback',
  'data.stale': 'feedback',
  'perf.streak': 'coaching',
  'perf.down': 'oneOnOne',
  attend: 'oneOnOne',
  retention: 'retention',
  recognize: 'feedback',
  stability: 'goal',
  onboarding: 'oneOnOne',
  steady: 'feedback',
};

export const DECISION_GROUPS = {
  management: { key: 'management', label: '日常管理动作', requiresYearEnd: false, approval: '主管/HR 直接执行' },
  yearEnd: {
    key: 'yearEnd',
    label: '年终决策',
    requiresYearEnd: true,
    approval: '中国总部HR → 业务负责人 → 海外当地负责人 → 法务合规 → 最终审批人',
    requiredFields: [
      { key: 'period', label: '考核周期' },
      { key: 'annualScore', label: '年度绩效得分' },
      { key: 'calibration', label: '校准等级' },
      { key: 'rank', label: '部门排名' },
    ],
  },
};

/* ───────────── 画像口径（供界面展示，不再由前端各自写文案） ───────────── */

export const RADAR_STANDARDS = [
  { key: 'performance', source: '全部月份 KPI 的算术平均分' },
  { key: 'ability', source: '最近一个月 KPI 明细中的「专业能力」分' },
  { key: 'collaboration', source: '最近一个月 KPI 明细中的「协作沟通」分' },
  { key: 'attendance', source: '各月出勤率均值（实际出勤 ÷ 应出勤）' },
  { key: 'growth', source: '最近一个月 KPI 明细中的「成长潜力」分' },
];

export const RADAR_FALLBACK = '某维度没数据时：先用员工档案的「基础绩效分」顶替，仍没有则按 60 分中性值；没有出勤记录时出勤按 100% 计（会在数据缺口里提示补录）。';
export const RADAR_FALLBACK_EN = 'When a dimension has no data: fall back to the employee record baseline, then a neutral 60. Without attendance records, attendance counts as 100% (the data-gap check will ask you to fill it in).';

const RADAR_STANDARDS_EN = {
  performance: 'Arithmetic mean of all monthly KPI scores',
  ability: '"Expertise" score in the latest monthly KPI',
  collaboration: '"Collaboration" score in the latest monthly KPI',
  attendance: 'Average attendance rate across months (attended ÷ workdays)',
  growth: '"Growth" score in the latest monthly KPI',
};

const KPI_SCORING_EN = [
  'Monthly KPI is recorded on a 0–120 scale; target defaults to 100 (editable in settings). A score at or above target counts as on-target.',
  '"3-month average" = arithmetic mean of the latest 3 months with data; fewer months are averaged as-is.',
  '"Trend" = latest 3-month mean − preceding 3-month mean: above +3 is up, below −3 is down, in between is flat; fewer than 2 months is not judged.',
  'Distribution buckets by 3-month mean: <80 / 80–89 / 90–99 / 100–109 / ≥110.',
  'Attendance = attended ÷ workdays; below 92% flags a concern, below 80% is serious.',
  'Departure risk = volatility +15, decline +25, below-target streak +20, attendance <92% +15 and <80% another +10, late ≥5 times +10, absence ≥3 days +10, tenure <6 months +10, recent upward trend −10; capped at 100.',
  'All scores come from entered monthly records; the system never fills missing months. Gaps are listed under "Data gaps".',
];

/** KPI 评分规则（界面问号图标直接渲染这些条目） */
export const KPI_SCORING = [
  { key: 'scale', text: '月度 KPI 按 0–120 分记录，目标分默认 100（可在设置里改）；分数 ≥ 目标分即为达标。' },
  { key: 'avg', text: '「近 3 月」= 最近三个有数据月份的算术平均；不足 3 个月按实际月份计算。' },
  { key: 'trend', text: '「趋势」= 近 3 月均分 − 前 3 月均分：> +3 为上行，< −3 为下滑，之间为持平；不足 2 个月不判定。' },
  { key: 'distribution', text: '分布按近 3 月均分分档：<80 / 80–89 / 90–99 / 100–109 / ≥110。' },
  { key: 'attendance', text: '出勤率 = 实际出勤 ÷ 应出勤；低于 92% 触发关注，低于 80% 视为严重不足。' },
  { key: 'risk', text: '离职风险 = 波动大 +15、下滑 +25、连续不达标 +20、出勤 <92% +15、<80% 再 +10、迟到 ≥5 次 +10、缺勤 ≥3 天 +10、司龄 <6 月 +10、近期上行 −10，最高 100。' },
  { key: 'source', text: '所有分数来自已录入的月度记录，系统不推算或补全缺失月份；缺数据会出现在「数据缺口」中。' },
];

export const KPI_BUCKETS = [
  { key: 'lt80', label: '<80', min: -Infinity, max: 80 },
  { key: '80', label: '80–89', min: 80, max: 90 },
  { key: '90', label: '90–99', min: 90, max: 100 },
  { key: '100', label: '100–109', min: 100, max: 110 },
  { key: '110', label: '≥110', min: 110, max: Infinity },
];

/**
 * 评分规则说明：所有展示分数/等级的地方都从这里取文案。
 * 结构 { key: { title:{zh,en}, items:[{zh,en}] } }
 */
export const SCORE_GUIDES = {
  'kpi.avg': {
    title: { zh: '近 3 月均分怎么算', en: 'How the 3-month average works' },
    items: [
      { zh: '取最近 3 个有数据月份的算术平均；不足 3 个月按实际月份算。', en: 'Arithmetic mean of the latest 3 months that have data; fewer months are averaged as-is.' },
      { zh: '目标分默认 100（设置里可改），均分 ≥ 目标即为达标。', en: 'Target defaults to 100 (editable in settings); a mean at or above target counts as on-target.' },
    ],
  },
  'kpi.passRate': {
    title: { zh: '达标率怎么算', en: 'How the on-target rate works' },
    items: [
      { zh: '达标率 = 近 3 月均分 ≥ 目标分的人数 ÷ 当前范围人数。', en: 'On-target rate = employees whose 3-month mean ≥ target ÷ headcount in scope.' },
      { zh: '没有任何月度数据的员工计入分母，但不计入达标。', en: 'Employees with no monthly data stay in the denominator but never count as on-target.' },
    ],
  },
  'kpi.trend': {
    title: { zh: '趋势怎么判定', en: 'How trend is decided' },
    items: [
      { zh: '趋势 = 近 3 月均分 − 前 3 月均分。', en: 'Trend = mean of the latest 3 months − mean of the preceding 3 months.' },
      { zh: '差值 > +3 为上行，< −3 为下滑，之间为持平；不足 2 个月不判定（显示「数据不足」）。', en: 'Above +3 is up, below −3 is down, in between is flat; with fewer than 2 months it is not judged.' },
    ],
  },
  'kpi.distribution': {
    title: { zh: '分布分档口径', en: 'Distribution buckets' },
    items: [
      { zh: '按每位员工的近 3 月均分落入区间统计人数。', en: 'Each employee is counted by where their 3-month mean falls.' },
      { zh: '区间：<80 / 80–89 / 90–99 / 100–109 / ≥110；无数据者不入档。', en: 'Buckets: <80 / 80–89 / 90–99 / 100–109 / ≥110; employees without data are excluded.' },
    ],
  },
  'kpi.attendance': {
    title: { zh: '出勤率怎么算', en: 'How attendance is computed' },
    items: [
      { zh: '出勤率 = 实际出勤天数 ÷ 应出勤天数 × 100，逐月计算后取平均。', en: 'Attendance = attended days ÷ workdays × 100, computed per month and averaged.' },
      { zh: '低于 92% 触发关注，低于 80% 视为严重不足；没有出勤记录时不计入该指标。', en: 'Below 92% flags a concern, below 80% counts as serious; months without records are excluded.' },
    ],
  },
  'kpi.risk': {
    title: { zh: '离职风险分怎么算', en: 'How the departure risk score works' },
    items: [
      { zh: '波动大 +15；近 3 月下滑 +25；连续不达标 +20；出勤 <92% +15，<80% 再 +10。', en: 'Volatility +15; 3-month decline +25; below-target streak +20; attendance <92% +15, <80% another +10.' },
      { zh: '迟到 ≥5 次 +10；缺勤 ≥3 天 +10；司龄 <6 月 +10；近期上行 −10。', en: 'Late ≥5 times +10; absences ≥3 days +10; tenure <6 months +10; recent upward trend −10.' },
      { zh: '合计封顶 100；它只是提醒信号，不构成任何人事结论。', en: 'Capped at 100; it is a signal only, never a personnel conclusion.' },
    ],
  },
  'kpi.stability': {
    title: { zh: '稳定性怎么算', en: 'How stability is computed' },
    items: [
      { zh: '稳定性 = 月度分数的总体标准差（分数越散，值越大）。', en: 'Stability = population standard deviation of monthly scores.' },
      { zh: '超过 12 视为波动偏大，需要核对目标或资源是否频繁变动。', en: 'Above 12 counts as volatile — check whether goals or resources keep changing.' },
    ],
  },
  'kpi.streak': {
    title: { zh: '连续不达标怎么算', en: 'How the streak is counted' },
    items: [
      { zh: '从最近一个月向前数，连续「分数 < 目标分」的月份数。', en: 'Counting back from the latest month, consecutive months with score < target.' },
      { zh: '连续 ≥2 月会触发一对一辅导动作；≥3 月会被标为「连续不达标」标签。', en: 'Two or more months triggers a coaching action; three or more adds the "below-target streak" tag.' },
    ],
  },
  'kpi.tag': {
    title: { zh: '标签怎么来的', en: 'Where the tags come from' },
    items: [
      { zh: '按近 3 月均分与目标分比较：≥目标+8 为标杆，达标为稳定，低于目标为待改进。', en: 'Comparing the 3-month mean with target: ≥target+8 is top performer, on target is stable, below is needs improvement.' },
      { zh: '另有：连续不达标、上升/下滑趋势、出勤异常、高离职风险、晋升候选（满 12 月且均分 ≥ 目标+5）。', en: 'Plus: below-target streak, upward/downward trend, attendance flag, high risk, promotion candidate (≥12 months and mean ≥ target+5).' },
      { zh: '标签只是数据归纳，不代表人事结论。', en: 'Tags summarise data only; they are not personnel conclusions.' },
    ],
  },
  'kpi.radar': {
    title: { zh: '能力画像怎么打分', en: 'How the capability profile is scored' },
    items: [
      { zh: '五个维度均为 0–120 分，与 KPI 满分口径一致。', en: 'All five dimensions use the 0–120 KPI scale.' },
      { zh: '业绩产出取全部月份均值；专业能力/协作沟通/成长潜力取最近一个月的维度分；出勤纪律取出勤率均值。', en: 'Performance = mean of all months; expertise/collaboration/growth = latest month; attendance = average attendance rate.' },
      { zh: '缺失时先用档案里的基础绩效分，再没有按 60 分中性值；没有出勤记录时按 100% 计。', en: 'Missing values fall back to the record baseline, then a neutral 60; without attendance records it counts as 100%.' },
      { zh: '加权画像分 = Σ(维度分 × 权重) ÷ Σ权重，默认权重 30/20/20/15/15。', en: 'Weighted score = Σ(value × weight) ÷ Σweights; default weights 30/20/20/15/15.' },
    ],
  },
  'dec.confidence': {
    title: { zh: '置信度与依据分怎么算', en: 'How confidence and scores are computed' },
    items: [
      { zh: '支持分 = 命中「支持」类规则的权重之和；反对分同理；净分 = 支持 − 反对。', en: 'Support score = sum of weights of supporting rules; opposition likewise; net = support − opposition.' },
      { zh: '覆盖率 = (支持+反对) ÷ 全部可计分规则权重。', en: 'Coverage = (support + opposition) ÷ all scorable rule weights.' },
      { zh: '置信度 = 50 + 净分 ÷ max(40, 覆盖率分值) × 50，钳制在 5–98；命中硬约束直接 95。', en: 'Confidence = 50 + net ÷ max(40, covered weight) × 50, clamped to 5–98; a hard constraint forces 95.' },
      { zh: '置信度反映「规则覆盖是否充分」，不是对员工本人的评价。', en: 'Confidence reflects how well rules cover the case, not an evaluation of the employee.' },
    ],
  },
  'dec.priority': {
    title: { zh: '优先级怎么定', en: 'How priority is assigned' },
    items: [
      { zh: 'P1 本周处理：数据缺失/过期、连续不达标、下滑、高离职风险。', en: 'P1 this week: missing or stale data, below-target streak, decline, high departure risk.' },
      { zh: 'P2 近期安排：出勤异常、波动偏大、新人融入。', en: 'P2 soon: attendance flag, high volatility, onboarding check-in.' },
      { zh: 'P3 例行：其余情况，纳入常规 1:1。', en: 'P3 routine: everything else, folded into regular 1:1s.' },
    ],
  },
  'dec.gap': {
    title: { zh: '数据缺口严重度', en: 'Data gap severity' },
    items: [
      { zh: '必须补：缺全部 KPI，或缺当前薪酬却要评估调薪。', en: 'Required: no KPI at all, or no salary while assessing a pay change.' },
      { zh: '建议补：KPI 不足 3 个月、数据过期、缺出勤、缺入职日期。', en: 'Recommended: fewer than 3 KPI months, stale data, missing attendance or hire date.' },
      { zh: '可选：缺岗位、职级、直属主管等档案字段。', en: 'Optional: missing role, level, manager and similar record fields.' },
      { zh: '缺口只影响结论可信度，不影响是否允许提交审核。', en: 'Gaps affect confidence only; they do not block submission.' },
    ],
  },
  'asst.indicators': {
    title: { zh: '报告里的指标口径', en: 'Metric definitions in the report' },
    items: [
      { zh: '结论、指标、问题、动作都由已录入数据推导，不使用行业均值或推测值。', en: 'Conclusions, metrics, issues and actions are derived from entered data only — no industry averages or guesses.' },
      { zh: '近 3 月、趋势、稳定性、出勤、风险的口径与 KPI 看板完全一致。', en: 'The definitions of mean, trend, stability, attendance and risk match the KPI dashboard exactly.' },
      { zh: '规则编号、版本与数据点放在附录，正文只讲结论与行动。', en: 'Rule IDs, versions and data points live in the appendix; the body stays conclusion- and action-focused.' },
    ],
  },
};

/* ───────────── 工具契约 ───────────── */

export const TOOLS = [
  {
    name: 'query.employees',
    method: 'GET', path: '/api/employees',
    description: '按关键词/部门/状态查询员工列表，返回含画像摘要的员工档案。仅查询，不产生副作用。',
    input: { q: '可选，姓名/工号/岗位', department: '可选', status: '可选' },
    validates: ['不做权限过滤（本机单用户）'],
    returns: '{ items[], departments[] }',
  },
  {
    name: 'query.employee',
    method: 'GET', path: '/api/employees/:id',
    description: '读取单个员工详情：画像、KPI 明细、部门排名、决策历史。',
    input: { id: '员工 id / 工号 / 姓名' },
    validates: ['员工必须存在，否则 404'],
    returns: '{ employee, profile, kpiRows[], rank, decisions[], history }',
  },
  {
    name: 'query.teamActions',
    method: 'GET', path: '/api/team-actions',
    description: '对全员推导当前最该做的管理动作，按优先级排序。数据缺口会自发成为最高优先级动作。',
    input: {},
    validates: ['员工为空时返回空列表而非报错'],
    returns: '{ items[{priority, topAction, actions[]}], counts{urgent,soon,routine} }',
  },
  {
    name: 'query.preflight',
    method: 'POST', path: '/api/preflight',
    description: '统一的发送/提交/审核前自检：不写库，只返回检查项与是否阻断。',
    input: { action: 'create|submit|review|send', decisionId: '可选', employeeId: '可选', decisionType: '可选', yearEnd: '可选', payload: '可选' },
    validates: ['按 action 选择检查集', '阻断项返回 blocking=true'],
    returns: '{ ok, blocking, checks[{id,level,label,message,fix}], policyVersion }',
  },
  {
    name: 'decision.create',
    method: 'POST', path: '/api/decisions',
    description: '生成 AI 决策建议草稿。年终类议题必须先提供年度校准指标。',
    input: { employeeId: '必填', decisionType: '默认 custom', proposal: '可选', extraText: '可选', yearEnd: '年终类必填', useLLM: '可选' },
    validates: ['员工必须存在', '年终类议题必须给出 period/annualScore/calibration/rank'],
    returns: '{ decision } 或 400 { error, violations[] }',
  },
  {
    name: 'decision.submit',
    method: 'POST', path: '/api/decisions/:id/submit',
    description: '提交协同审核：自检通过后进入 in_review，并指定审核人。',
    input: { reviewerId: '可选', note: '可选' },
    validates: ['仅草稿/已驳回可提交', '必须存在至少一名审核人', '自检不得阻断'],
    returns: '{ decision } 或 400 { error, violations[] }',
  },
  {
    name: 'decision.review',
    method: 'POST', path: '/api/decisions/:id/review',
    description: '审核动作：通过 / 驳回 / 仅批注。通过必须给出决策结果，批注必须有内容。',
    input: { action: 'approve|reject|comment', comment: '批注时必填', finalAction: '通过时必填', reviewerName: '可选' },
    validates: ['只允许审批中的建议单', '动作合法', '通过必须填写决策结果', '批注必须填写内容', '已结束的单不可再审'],
    returns: '{ decision } 或 400 { error, violations[] }',
  },
  {
    name: 'decision.send',
    method: 'POST', path: '/api/decisions/:id/send',
    description: '回送决策结果：先跑统一自检，通过后落一条外发记录并归档。系统不做真实网络发送。',
    input: { to: '可选', channel: '可选', message: '可选' },
    validates: ['必须已审核通过', '必须已填写决策结果', '年终类必须有年终指标', '硬约束命中时禁止回送', '自检不得阻断'],
    returns: '{ decision } 或 400 { error, violations[] }',
  },
  {
    name: 'decision.preflight',
    method: 'POST', path: '/api/decisions/:id/preflight',
    description: '针对某张建议单跑发送前自检，供界面展示检查清单。',
    input: { action: 'submit|review|send，默认 send' },
    validates: ['建议单必须存在'],
    returns: '{ ok, blocking, checks[], policyVersion }',
  },
  {
    name: 'rule.parseCustom',
    method: 'POST', path: '/api/rules/parse-custom',
    description: '把 HR 手写的多行规则文本解析成条款（标题 + 正文）。解析规则属于业务判断，放在服务端。',
    input: { text: '必填，一行一条，支持「标题：内容」' },
    validates: ['空文本返回空数组', '单次最多 50 条', '跳过空行与纯符号行'],
    returns: '{ items[{title,body}], skipped, total }',
  },
  {
    name: 'rule.importText',
    method: 'POST', path: '/api/rules/import-text',
    description: '把条款批量生成规则草稿（guidance 类型，需补条件后发布）。',
    input: { items: '必填', sourceName: '可选' },
    validates: ['条款非空', '单次最多 200 条'],
    returns: '{ created, items[] } 或 400',
  },
  {
    name: 'employee.import',
    method: 'POST', path: '/api/import',
    description: '导入员工与 KPI，支持预览与提交两种模式，按工号/邮箱/姓名去重。',
    input: { rows: '必填，≤5000', mode: 'auto|employees|kpi|combined', commit: '默认 true' },
    validates: ['行数上限 5000', '姓名必填', '同工号覆盖更新'],
    returns: '预览或 { summary, created[], updated[], skipped[] }',
  },
  {
    name: 'employee.delete',
    method: 'DELETE', path: '/api/employees/:id',
    description: '删除员工及其全部 KPI 记录。该操作不可恢复，历史建议单仍保留员工快照字段。',
    input: { id: '必填' },
    validates: ['员工必须存在'],
    returns: '{ ok:true }',
  },
  {
    name: 'rule.publish',
    method: 'POST', path: '/api/rules/:id/publish',
    description: '发布规则：通过结构校验后立即参与后续所有决策。',
    input: { reason: '可选' },
    validates: ['不得重复发布', '规则必须存在'],
    returns: '{ rule }',
  },
];

/* ───────────── 统一自检 ───────────── */

/**
 * 发送/提交/审核前自检。纯函数，不写库。
 * @returns {{ok:boolean, blocking:boolean, checks:Array<{id,level,label,message,fix}>}}
 */
export function runPreflight({ action = 'send', decision = null, payload = {}, employee = null, decisionType = '', yearEnd = null, lang = 'zh' } = {}) {
  const en = lang === 'en';
  const L = (zh, e) => (en ? e : zh);
  const checks = [];
  const add = (id, level, label, message, fix = '') => checks.push({ id, level, label, message, fix });

  const type = decisionType || decision?.decisionType || '';
  const yearEndData = yearEnd || decision?.yearEnd || null;
  const isYearEndType = ['promotion', 'salary', 'warning', 'termination', 'recognize', 'transfer'].includes(type);

  // 1) 年终指标
  if (isYearEndType) {
    const missing = [];
    if (!yearEndData?.period) missing.push(L('考核周期', 'review period'));
    if (yearEndData?.annualScore === undefined || yearEndData?.annualScore === null || String(yearEndData.annualScore).trim() === '') missing.push(L('年度绩效得分', 'annual score'));
    if (!yearEndData?.calibration) missing.push(L('校准等级', 'calibration grade'));
    if (!yearEndData?.rank) missing.push(L('部门排名', 'department rank'));
    add('yearEnd.metrics', missing.length ? 'block' : 'pass', L('年终校准指标', 'Year-end calibration metrics'),
      missing.length
        ? L(`缺少：${missing.join('、')}`, `Missing: ${missing.join(', ')}`)
        : L(`已录入（${yearEndData.period} / ${yearEndData.calibration} / ${yearEndData.rank}）`, `Recorded (${yearEndData.period} / ${yearEndData.calibration} / ${yearEndData.rank})`),
      missing.length ? L('在议题表单中补全年度校准指标', 'Fill in the annual calibration metrics in the decision form') : '');
  }

  if (action === 'create') {
    if (!employee && !payload.employeeId) add('employee.exists', 'block', L('员工', 'Employee'), L('未指定分析对象', 'No employee selected'), L('先选择员工', 'Pick an employee first'));
    else add('employee.exists', 'pass', L('员工', 'Employee'), L('已指定', 'Selected'));
    return finish(checks);
  }

  if (!decision) {
    add('decision.exists', 'block', L('建议单', 'Decision'), L('建议单不存在', 'Decision not found'), L('刷新列表后重试', 'Refresh and try again'));
    return finish(checks);
  }

  add('decision.status', 'info', L('建议单状态', 'Decision status'), L(`当前状态：${decision.status}`, `Current status: ${decision.status}`), '');

  // 2) 硬约束（登记过例外审批则降级为提示）
  if (decision.engine?.hardBlock) {
    const exc = (decision.exceptions || [])[0];
    if (exc) {
      add('rule.exception', 'warn', L('例外审批', 'Exception'),
        L(`已登记例外审批（批准人 ${exc.approver}），回送时会一并留痕`, `Exception recorded (approved by ${exc.approver}); it will be attached when you send`),
        L('确认例外记录已同步法务/HRD', 'Confirm the exception is on file with Legal/HRD'));
    } else {
      add('rule.hardBlock', action === 'send' ? 'block' : 'warn', L('硬约束', 'Hard constraint'),
        L('规则库命中硬性禁止条款，且未登记例外审批', 'A hard-blocking rule was hit and no exception has been recorded'),
        L('先走例外审批并登记，再回送', 'Record the exception first, then send'));
    }
  }

  // 3) 数据缺口（仅提示，不阻断）
  const gaps = decision.engine?.dataGaps || [];
  if (gaps.length) {
    const high = gaps.filter((g) => g.severity === 'high');
    add('data.gaps', high.length ? 'warn' : 'info', L('数据缺口', 'Data gaps'),
      L(`共 ${gaps.length} 项${high.length ? `，其中 ${high.length} 项必须补` : ''}`,
        `${gaps.length} item(s)${high.length ? `, ${high.length} required` : ''}`),
      L('按缺口卡逐项补齐后可重新评估', 'Fill the gaps, then re-evaluate'));
  }

  if (action === 'submit') {
    if (decision.status === 'in_review') add('submit.duplicate', 'block', L('提交', 'Submit'), L('该建议单已在审核中', 'Already in review'), L('等待审核结果', 'Wait for the review'));
    if (decision.status === 'approved') add('submit.closed', 'block', L('提交', 'Submit'), L('已通过并归档，不可重复提交', 'Already approved and archived'), L('如需变更请新建', 'Create a new one if it needs changing'));
    if (!decision.review?.reviewerId && !payload.reviewerId) {
      add('reviewer.exists', 'block', L('审核人', 'Reviewer'), L('尚未指定审核人', 'No reviewer assigned'), L('先在设置中添加审核人', 'Add a reviewer in Settings'));
    } else {
      add('reviewer.exists', 'pass', L('审核人', 'Reviewer'), L('已指定', 'Assigned'));
    }
  }

  if (action === 'review') {
    const act = String(payload.action || '');
    if (!['approve', 'reject', 'comment'].includes(act)) add('review.action', 'block', L('审核动作', 'Review action'), L(`动作不合法：${act || '空'}`, `Invalid action: ${act || 'empty'}`), L('选择通过/驳回/批注', 'Choose approve / reject / comment'));
    if (act === 'approve' && !String(payload.finalAction || '').trim()) add('review.finalAction', 'block', L('决策结果', 'Decision outcome'), L('通过时必须填写决策结果', 'An outcome is required when approving'), L('填写最终处理结论', 'Fill in the final outcome'));
    if (act === 'comment' && !String(payload.comment || '').trim()) add('review.comment', 'block', L('批注', 'Comment'), L('批注内容不能为空', 'Comment cannot be empty'), L('填写批注意见', 'Write the comment'));
    if (!['in_review', 'rejected'].includes(decision.status)) add('review.status', 'block', L('审核状态', 'Review state'), L(`当前状态 ${decision.status} 不可审核`, `Cannot review in status ${decision.status}`), L('提交审核后再操作', 'Submit for review first'));
  }

  if (action === 'send') {
    if (decision.status !== 'approved') add('send.status', 'block', L('回送状态', 'Send state'), L(`只有审核通过的建议单可以回送（当前 ${decision.status}）`, `Only approved decisions can be sent (currently ${decision.status})`), L('先完成审核', 'Complete the review first'));
    if (!String(decision.final?.action || '').trim()) add('send.final', 'block', L('决策结果', 'Decision outcome'), L('尚未填写决策结果', 'No outcome recorded'), L('审核通过时填写', 'Fill it in when approving'));
    if (!decision.review?.reviewerName && !payload.to) add('send.recipient', 'warn', L('收件人', 'Recipient'), L('未指定收件人，将回落到审核人/站内消息', 'No recipient given — falls back to the reviewer / in-app message'), '');
    add('send.channel', 'info', L('发送渠道', 'Channel'), L('系统只落外发记录，不做真实网络发送', 'This only records the dispatch; no real message is sent'), L('如需真实发送请人工复制', 'Copy it manually if a real send is needed'));
  }

  return finish(checks);
}

function finish(checks) {
  const blocking = checks.some((c) => c.level === 'block');
  return { ok: !blocking, blocking, checks, policyVersion: POLICY_VERSION };
}

/** 供界面展示的汇总（不做判断，只做计数） */
export function preflightSummary(result) {
  const by = (lv) => result.checks.filter((c) => c.level === lv).length;
  return { total: result.checks.length, block: by('block'), warn: by('warn'), info: by('info'), pass: by('pass') };
}

export function policySnapshot(lang = 'zh') {
  const en = lang === 'en';
  const kpiScoring = KPI_SCORING.map((x, i) => ({ ...x, text: en ? (KPI_SCORING_EN[i] || x.text) : x.text }));
  const radarStandards = RADAR_STANDARDS.map((x) => ({ ...x, source: en ? (RADAR_STANDARDS_EN[x.key] || x.source) : x.source }));
  const statusEn = { ongoing: 'In progress', planning: 'Planning', done: 'Completed', paused: 'On hold' };
  const projectStatuses = PROJECT_STATUSES.map((x) => ({ ...x, label: en ? (statusEn[x.key] || x.label) : x.label }));
  return {
    version: POLICY_VERSION,
    identity: IDENTITY,
    boundaries: BOUNDARIES,
    handoffTriggers: HANDOFF_TRIGGERS,
    thresholds: THRESHOLDS,
    projectStatuses,
    importColumns: IMPORT_COLUMNS,
    importColumnsKpi: IMPORT_COLUMNS_KPI,
    actionTypeMap: ACTION_TYPE_MAP,
    decisionGroups: DECISION_GROUPS,
    radarStandards,
    radarFallback: en ? RADAR_FALLBACK_EN : RADAR_FALLBACK,
    kpiScoring,
    kpiBuckets: KPI_BUCKETS,
    scoreGuides: SCORE_GUIDES,
    tools: TOOLS,
  };
}

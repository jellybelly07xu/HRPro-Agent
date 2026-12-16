/* HRPro Agent · 在线演示版：用内嵌演示数据代替后端接口
 * - 浏览类接口返回真实导出的数据
 * - 对话式分析返回预先算好的报告
 * - 可试算 / 生成建议单 / 提交审核 / 审核 / 回送 / 例外审批（均在前端内存中完成）
 * - 员工、KPI、规则、设置等修改类操作不支持，会提示只读
 */
(function () {
  const D = window.__HR_DEMO;
  if (!D) return;
  const origFetch = window.fetch.bind(window);
  const clone = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
  const nowISO = () => new Date().toISOString();
  const YEAR_END = ['promotion', 'salary', 'warning', 'termination', 'recognize', 'transfer'];
  let seq = 0;

  const state = {
    employees: clone(D.employees),
    rules: clone(D.rules),
    decisions: clone(D.decisions),
    decisionById: clone(D.decision),
    settings: clone(D.settings),
    reviewers: clone(D.reviewers),
    me: clone(D.me),
    audit: clone(D.audit),
  };
  const combos = D.combos;
  const reports = D.reports;
  const ACTOR = '林策（HRBP）';

  const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
  const fail = (zh, en, status = 400, details = null) => json({ error: en || zh, details }, status);
  const headerOf = (opts, name) => {
    const h = opts && opts.headers;
    if (!h) return '';
    if (typeof h.get === 'function') return h.get(name) || '';
    for (const k of Object.keys(h)) if (k.toLowerCase() === name) return h[k];
    return '';
  };
  const langOf = (opts) => (/^en/i.test(headerOf(opts, 'x-hr-lang') || '') ? 'en' : 'zh');
  const bodyOf = (opts) => {
    try { return JSON.parse((opts && opts.body) || '{}'); } catch { return {}; }
  };

  const LABELS = {
    zh: {
      yEnd: '年终校准指标', yPeriod: '考核周期', yScore: '年度绩效得分', yCalib: '校准等级', yRank: '部门排名',
      missing: '缺少：', fixY: '在议题表单中补全年度校准指标', employee: '员工', noEmp: '未指定分析对象',
      pickEmp: '先选择员工', selected: '已指定', yearEndDone: '已录入', status: '建议单状态', current: '当前状态：',
      hardBlock: '硬约束', hardBlockMsg: '规则库命中硬性禁止条款，且未登记例外审批', hardFix: '先走例外审批并登记，再回送',
      exception: '例外审批', exceptionMsg: '已登记例外审批，回送时会一并留痕', exceptionFix: '确认例外记录已同步法务/HRD',
      gaps: '数据缺口', gapsMsg: '共 {n} 项', gapsFix: '按缺口卡逐项补齐后可重新评估',
      sendStatus: '回送状态', sendStatusMsg: '只有审核通过的建议单可以回送', sendFix: '先完成审核',
      final: '决策结果', finalMsg: '尚未填写决策结果', finalFix: '审核通过时填写',
      recipient: '收件人', recipientMsg: '未指定收件人，将回落到审核人/站内消息',
      channel: '发送渠道', channelMsg: '演示版只显示自检结果，不会真实发送',
      demoInfo: '在线演示', demoInfoMsg: '演示版在前端内存中模拟，不会写回任何服务器',
      pass: '已通过', block: '已阻断',
    },
    en: {
      yEnd: 'Year-end calibration metrics', yPeriod: 'review period', yScore: 'annual score', yCalib: 'calibration grade', yRank: 'department rank',
      missing: 'Missing: ', fixY: 'Fill in the annual calibration metrics in the decision form', employee: 'Employee', noEmp: 'No employee selected',
      pickEmp: 'Pick an employee first', selected: 'Selected', yearEndDone: 'Recorded', status: 'Decision status', current: 'Current status: ',
      hardBlock: 'Hard constraint', hardBlockMsg: 'A hard-blocking rule was hit and no exception has been recorded', hardFix: 'Record the exception first, then send',
      exception: 'Exception', exceptionMsg: 'Exception recorded; it will be attached when you send', exceptionFix: 'Confirm the exception is on file with Legal/HRD',
      gaps: 'Data gaps', gapsMsg: '{n} item(s)', gapsFix: 'Fill the gaps, then re-evaluate',
      sendStatus: 'Send state', sendStatusMsg: 'Only approved decisions can be sent', sendFix: 'Complete the review first',
      final: 'Decision outcome', finalMsg: 'No outcome recorded', finalFix: 'Fill it in when approving',
      recipient: 'Recipient', recipientMsg: 'No recipient given — falls back to the reviewer / in-app message',
      channel: 'Channel', channelMsg: 'The demo only checks; nothing is really sent',
      demoInfo: 'Online demo', demoInfoMsg: 'The demo runs in browser memory and writes nothing back',
      pass: 'Passed', block: 'Blocked',
    },
  };

  const statusZh = { draft: '草稿', in_review: '审核中', approved: '已通过', rejected: '已驳回', closed: '已归档' };
  const statusEn = { draft: 'Draft', in_review: 'In review', approved: 'Approved', rejected: 'Rejected', closed: 'Closed' };

  function refreshCounts() {
    const counts = { draft: 0, in_review: 0, approved: 0, rejected: 0, closed: 0 };
    for (const d of state.decisions.items) counts[d.status] = (counts[d.status] || 0) + 1;
    state.decisions.counts = counts;
  }

  function listItemOf(d, en) {
    return {
      id: d.id, code: d.code, employeeId: d.employeeId, employeeName: d.employeeName, department: d.department,
      decisionType: d.decisionType, decisionTypeLabel: d.decisionTypeLabel, status: d.status,
      statusLabel: en ? statusEn[d.status] : statusZh[d.status],
      verdict: d.engine && d.engine.verdict, level: d.engine && d.engine.level, confidence: d.engine && d.engine.confidence,
      hardBlock: Boolean(d.engine && d.engine.hardBlock), createdAt: d.createdAt, updatedAt: d.updatedAt,
      reviewer: d.review && d.review.reviewerName || '', reviewerStatus: d.review && d.review.status || 'pending',
      proposedBy: d.createdBy, finalAction: d.final && d.final.action || '',
    };
  }

  function syncDecision(d) {
    state.decisionById[d.id] = d;
    const idx = state.decisions.items.findIndex((x) => x.id === d.id);
    const item = listItemOf(d, false);
    if (idx >= 0) state.decisions.items[idx] = item;
    else state.decisions.items.unshift(item);
    refreshCounts();
  }

  function filterText(list, needle, fields) {
    if (!needle) return list;
    const q = String(needle).toLowerCase();
    return list.filter((x) => fields.some((f) => String(x[f] == null ? '' : x[f]).toLowerCase().includes(q)));
  }

  function createPreflight(en, body) {
    const L = LABELS[en ? 'en' : 'zh'];
    const checks = [];
    const type = body.decisionType || '';
    if (YEAR_END.includes(type)) {
      const ye = body.yearEnd || {};
      const missing = [];
      if (!ye.period) missing.push(L.yPeriod);
      if (ye.annualScore === undefined || ye.annualScore === null || String(ye.annualScore).trim() === '') missing.push(L.yScore);
      if (!ye.calibration) missing.push(L.yCalib);
      if (!ye.rank) missing.push(L.yRank);
      checks.push(missing.length
        ? { id: 'yearEnd.metrics', level: 'block', label: L.yEnd, message: L.missing + missing.join(en ? ', ' : '、'), fix: L.fixY }
        : { id: 'yearEnd.metrics', level: 'pass', label: L.yEnd, message: L.yearEndDone, fix: '' });
    }
    if (!body.employeeId) checks.push({ id: 'employee.exists', level: 'block', label: L.employee, message: L.noEmp, fix: L.pickEmp });
    else checks.push({ id: 'employee.exists', level: 'pass', label: L.employee, message: L.selected, fix: '' });
    const blocking = checks.some((c) => c.level === 'block');
    return { ok: !blocking, blocking, checks, policyVersion: 'demo-1' };
  }

  function sendPreflight(en, d) {
    const L = LABELS[en ? 'en' : 'zh'];
    const checks = [];
    checks.push({ id: 'decision.status', level: 'info', label: L.status, message: L.current + (en ? statusEn[d.status] : statusZh[d.status]), fix: '' });
    if (d.status !== 'approved') checks.push({ id: 'send.status', level: 'block', label: L.sendStatus, message: L.sendStatusMsg, fix: L.sendFix });
    if (!(d.final && String(d.final.action || '').trim())) checks.push({ id: 'send.final', level: 'block', label: L.final, message: L.finalMsg, fix: L.finalFix });
    if (d.engine && d.engine.hardBlock) {
      const exc = (d.exceptions || [])[0];
      if (exc) checks.push({ id: 'rule.exception', level: 'warn', label: L.exception, message: L.exceptionMsg, fix: L.exceptionFix });
      else checks.push({ id: 'rule.hardBlock', level: 'block', label: L.hardBlock, message: L.hardBlockMsg, fix: L.hardFix });
    }
    const gaps = (d.engine && d.engine.dataGaps) || [];
    if (gaps.length) checks.push({ id: 'data.gaps', level: 'warn', label: L.gaps, message: L.gapsMsg.replace('{n}', gaps.length), fix: L.gapsFix });
    if (!d.review || !d.review.reviewerName) checks.push({ id: 'send.recipient', level: 'warn', label: L.recipient, message: L.recipientMsg, fix: '' });
    checks.push({ id: 'send.channel', level: 'info', label: L.channel, message: L.channelMsg, fix: '' });
    const blocking = checks.some((c) => c.level === 'block');
    return { ok: !blocking, blocking, checks, policyVersion: 'demo-1' };
  }

  function doCreate(body, en) {
    const base = createPreflight(en, body);
    if (base.blocking) {
      return { status: 400, data: { error: en ? 'Preflight blocked: complete the required fields first' : '提交前自检未通过', details: { violations: base.checks.filter((c) => c.level === 'block') } } };
    }
    const combo = combos[body.employeeId] && combos[body.employeeId][body.decisionType];
    if (!combo) return { status: 400, data: { error: en ? 'This employee/type combination is not in the demo data' : '演示数据中没有这个员工与议题的组合' } };
    const d = clone(combo.decision);
    seq += 1;
    d.id = 'dec_demo_' + Date.now() + '_' + seq;
    d.code = 'DEC-DEMO-' + String(seq).padStart(4, '0');
    d.status = 'draft';
    d.proposal = String(body.proposal || '');
    d.extraText = String(body.extraText || '');
    if (body.yearEnd) d.yearEnd = { ...(d.yearEnd || {}), ...body.yearEnd };
    d.createdAt = nowISO();
    d.updatedAt = d.createdAt;
    d.createdBy = ACTOR;
    d.llm = null;
    d.review = { reviewerId: '', reviewerName: '', reviewerRole: '', status: 'pending', comments: [] };
    d.final = null;
    d.timeline = [{ at: d.createdAt, actor: ACTOR, action: 'create', message: '生成 AI 决策建议（草稿）' }];
    syncDecision(d);
    return { status: 200, data: clone(d) };
  }

  function handleApi(url, opts) {
    const method = String((opts && opts.method) || 'GET').toUpperCase();
    const en = langOf(opts) === 'en';
    const [rawPath, rawQuery] = url.split('?');
    const path = rawPath;
    const qs = new URLSearchParams(rawQuery || '');
    const body = bodyOf(opts);
    const methodGet = method === 'GET' || method === 'HEAD';

    if (path === '/api/auth') return json({ required: false, authorized: true, loopback: true, shareMode: false });
    if (path === '/api/meta') return json(D.meta);
    if (path === '/api/settings') return json(state.settings);
    if (path === '/api/overview') return json(D.overview);
    if (path === '/api/policy') return json(en ? D.policy.en : D.policy.zh);
    if (path === '/api/kpi/scoring') return json(en ? D.kpiScoring.en : D.kpiScoring.zh);
    if (path === '/api/kpi') return json(D.kpi);
    if (path === '/api/rule-templates') return json(D.ruleTemplates);
    if (path === '/api/me') return json(state.me);
    if (path === '/api/llm/prompt') return json(D.llmPrompt);
    if (path === '/api/feishu/status') return json(D.feishuStatus);
    if (path === '/api/rules-export') return json(D.rulesExport);
    if (path === '/api/rules/document') return json(qs.get('all') === '1' ? D.ruleDocument1 : D.ruleDocument0);

    if (methodGet) {
      if (path === '/api/employees') {
        let items = state.employees.items;
        items = filterText(items, qs.get('q'), ['name', 'employeeNo', 'department', 'role']);
        if (qs.get('department')) items = items.filter((x) => x.department === qs.get('department'));
        if (qs.get('status')) items = items.filter((x) => x.status === qs.get('status'));
        return json({ ...clone(state.employees), items: clone(items) });
      }
      if (path.startsWith('/api/employees/')) {
        const rest = path.slice('/api/employees/'.length);
        if (rest.endsWith('/radar')) {
          const id = decodeURIComponent(rest.slice(0, -'/radar'.length));
          return json(D.employeeRadar[id] || fail('员工不存在', 'Employee not found', 404));
        }
        const id = decodeURIComponent(rest);
        return json(D.employee[id] || fail('员工不存在', 'Employee not found', 404));
      }
      if (path === '/api/rules') {
        let items = state.rules.items;
        items = filterText(items, qs.get('q'), ['code', 'title', 'source', 'category']);
        if (qs.get('scope')) items = items.filter((r) => (r.scopes || []).includes(qs.get('scope')));
        if (qs.get('type')) items = items.filter((r) => r.type === qs.get('type'));
        if (qs.get('status')) items = items.filter((r) => r.status === qs.get('status'));
        return json({ ...clone(state.rules), items: clone(items) });
      }
      if (path.startsWith('/api/rules/')) {
        const id = decodeURIComponent(path.slice('/api/rules/'.length));
        return json(D.rule[id] || fail('规则不存在', 'Rule not found', 404));
      }
      if (path === '/api/decisions') {
        let items = state.decisions.items;
        items = filterText(items, qs.get('q'), ['code', 'employeeName', 'decisionTypeLabel', 'verdict']);
        if (qs.get('status')) items = items.filter((x) => x.status === qs.get('status'));
        return json({ items: clone(items), counts: clone(state.decisions.counts) });
      }
      if (path.startsWith('/api/decisions/')) {
        const rest = path.slice('/api/decisions/'.length);
        if (rest.includes('/')) return fail('接口不存在', 'Endpoint not found', 404);
        const id = decodeURIComponent(rest);
        return json(state.decisionById[id] || fail('建议单不存在', 'Recommendation not found', 404));
      }
      if (path === '/api/team-actions') return json(D.teamActions);
      if (path === '/api/reviewers') return json(state.reviewers);
      if (path === '/api/audit') {
        let items = state.audit.items || [];
        if (qs.get('action')) items = items.filter((x) => String(x.action || '').startsWith(qs.get('action')));
        return json({ ...clone(state.audit), items: clone(items) });
      }
      return fail('演示版未内置该接口：' + path, 'This endpoint is not bundled in the online demo: ' + path, 404);
    }

    // 以下为写操作（全部在浏览器内存中模拟）
    if (path === '/api/assistant/ask') {
      const key = body.employeeId + ':' + (en ? 'en' : 'zh');
      const report = clone(reports[key] || reports[body.employeeId + ':zh']);
      if (!report) return fail('演示数据中没有这个员工的报告', 'No report for this employee in the demo data', 404);
      report.question = String(body.question || '');
      return json(report);
    }
    if (path === '/api/simulate') {
      const combo = combos[body.employeeId] && combos[body.employeeId][body.decisionType];
      if (!combo) return fail('演示数据中没有这个员工与议题的组合', 'This employee/type combination is not in the demo data');
      const res = clone(combo.simulate);
      if (body.yearEnd && res.engine) res.engine.yearEnd = { ...(res.engine.yearEnd || {}), ...body.yearEnd };
      return json(res);
    }
    if (path === '/api/preflight') {
      if (body.action === 'create' || !body.action) return json(createPreflight(en, body));
      return json({ ok: true, blocking: false, checks: [{ id: 'demo.info', level: 'info', label: LABELS[en ? 'en' : 'zh'].demoInfo, message: LABELS[en ? 'en' : 'zh'].demoInfoMsg, fix: '' }], policyVersion: 'demo-1' });
    }
    if (path === '/api/decisions' && method === 'POST') {
      const r = doCreate(body, en);
      return json(r.data, r.status);
    }
    if (path.startsWith('/api/decisions/')) {
      const rest = path.slice('/api/decisions/'.length).split('/');
      const id = decodeURIComponent(rest[0]);
      const action = rest[1] || '';
      const d = state.decisionById[id];
      if (!d) return fail('建议单不存在', 'Recommendation not found', 404);
      if (action === 'preflight') return json(sendPreflight(en, d));
      if (action === 'submit') {
        if (d.status === 'in_review') return fail('该建议单已在审核中', 'Already in review');
        if (d.status === 'approved') return fail('该建议单已审核通过并归档', 'Already approved and archived');
        const reviewers = state.reviewers.items || [];
        let reviewer = reviewers.find((r) => r.id === body.reviewerId) || reviewers.find((r) => r.id === (d.review && d.review.reviewerId)) || reviewers[0];
        if (!reviewer) return fail('还没有配置审核人，请先在设置中添加', 'No reviewer configured; add one in Settings first');
        d.status = 'in_review';
        d.review = { ...(d.review || {}), reviewerId: reviewer.id, reviewerName: reviewer.name, reviewerRole: reviewer.title || d.review.reviewerRole || '', status: 'pending', submittedAt: nowISO(), submittedBy: ACTOR, note: String(body.note || ''), comments: (d.review && d.review.comments) || [] };
        d.updatedAt = nowISO();
        d.timeline = d.timeline || [];
        d.timeline.push({ at: d.updatedAt, actor: ACTOR, action: 'submit', message: '已提交审核人「' + reviewer.name + '」' + (body.note ? '：' + body.note : '') });
        syncDecision(d);
        return json(clone(d));
      }
      if (action === 'review') {
        const act = String(body.action || '');
        if (!['approve', 'reject', 'comment'].includes(act)) return fail('审核动作不合法', 'Invalid review action');
        if (d.status === 'draft') return fail('建议单尚未提交审核', 'The decision has not been submitted yet');
        if (d.status === 'closed' || d.status === 'approved') return fail('该建议单已结束', 'This decision is already closed');
        if (act === 'approve' && !String(body.finalAction || '').trim()) return fail('通过时必须填写决策结果', 'An outcome is required when approving');
        if (act === 'comment' && !String(body.comment || '').trim()) return fail('批注内容不能为空', 'Comment cannot be empty');
        d.review = d.review || { comments: [] };
        d.review.comments = [...(d.review.comments || []), { at: nowISO(), actor: ACTOR, reviewerName: String(body.reviewerName || d.review.reviewerName || ACTOR), action: act, text: String(body.comment || ''), finalAction: String(body.finalAction || '') }];
        if (act === 'approve') {
          d.status = 'approved';
          d.review.status = 'approved';
          d.review.reviewedAt = nowISO();
          d.review.reviewedBy = ACTOR;
          d.final = { action: String(body.finalAction || '').trim() || (d.engine && d.engine.verdict) || '按建议执行', note: String(body.comment || '') || '审核人确认执行 AI 建议', decidedBy: ACTOR, decidedAt: nowISO() };
          d.timeline.push({ at: d.final.decidedAt, actor: ACTOR, action: 'approve', message: '审核通过，决策结果：' + d.final.action });
        } else if (act === 'reject') {
          d.status = 'rejected';
          d.review.status = 'rejected';
          d.review.reviewedAt = nowISO();
          d.final = { action: String(body.finalAction || '').trim() || '驳回，需补充材料后重新评估', note: String(body.comment || ''), decidedBy: ACTOR, decidedAt: nowISO() };
          d.timeline.push({ at: d.final.decidedAt, actor: ACTOR, action: 'reject', message: '审核驳回' + (body.comment ? '：' + body.comment : '') });
        } else {
          d.timeline.push({ at: nowISO(), actor: ACTOR, action: 'comment', message: '审核批注：' + body.comment });
        }
        d.updatedAt = nowISO();
        syncDecision(d);
        return json(clone(d));
      }
      if (action === 'send') {
        const pre = sendPreflight(en, d);
        if (pre.blocking) return fail('发送前自检未通过', 'Send preflight failed', 400, { violations: pre.checks.filter((c) => c.level === 'block') });
        const reviewers = state.reviewers.items || [];
        const reviewer = reviewers.find((r) => r.id === (d.review && d.review.reviewerId)) || null;
        const dispatch = {
          id: 'dsp_demo_' + Date.now(), at: nowISO(), by: ACTOR,
          to: { reviewerId: (reviewer && reviewer.id) || '', name: String(body.to || (reviewer && reviewer.name) || (d.review && d.review.reviewerName) || '审核人'), channel: String(body.channel || (reviewer && reviewer.email) || '站内消息'), role: (reviewer && reviewer.title) || '' },
          subject: '【决策结果】' + d.code + ' ' + d.topic, body: String(body.message || ''), acknowledged: false,
        };
        d.dispatches = [dispatch, ...(d.dispatches || [])];
        d.status = 'closed';
        d.updatedAt = nowISO();
        d.timeline.push({ at: dispatch.at, actor: ACTOR, action: 'dispatch', message: '决策结果已发送给 ' + dispatch.to.name + '（' + dispatch.to.channel + '）' });
        syncDecision(d);
        return json(clone(d));
      }
      if (action === 'exception') {
        const reason = String(body.reason || '').trim();
        const approver = String(body.approver || '').trim();
        if (!reason) return fail('请填写例外理由', 'Please give a reason for the exception');
        if (!approver) return fail('请填写批准人', 'Please name the approver');
        d.exceptions = [{ id: 'exc_demo_' + Date.now(), at: nowISO(), by: ACTOR, approver, reason }, ...(d.exceptions || [])];
        d.updatedAt = nowISO();
        d.timeline.push({ at: d.updatedAt, actor: ACTOR, action: 'exception', message: '登记例外审批：' + approver + ' 同意 —— ' + reason });
        syncDecision(d);
        return json(clone(d));
      }
      if (action === 'reevaluate') {
        const combo = combos[d.employeeId] && combos[d.employeeId][d.decisionType];
        if (combo) d.engine = clone(combo.simulate.engine);
        d.updatedAt = nowISO();
        d.timeline.push({ at: d.updatedAt, actor: ACTOR, action: 'reevaluate', message: '按最新规则库重新评估：' + (d.engine && d.engine.verdict) });
        d.versions = d.versions || [];
        syncDecision(d);
        return json(clone(d));
      }
      if (action === 'close') {
        d.status = 'closed';
        d.updatedAt = nowISO();
        d.timeline.push({ at: d.updatedAt, actor: ACTOR, action: 'close', message: '人工归档' });
        syncDecision(d);
        return json(clone(d));
      }
      return fail('演示版未内置该操作', 'This action is not available in the online demo', 400);
    }
    if (path === '/api/kpi/weights/suggest') {
      return json(D.suggestWeights);
    }
    return fail('在线演示版为只读：该操作请下载本地原型运行', 'The online demo is read-only for this action; use the local prototype package to modify data', 400);
  }

  window.fetch = function (input, init) {
    const u = typeof input === 'string' ? input : (input && input.url) || '';
    if (u.startsWith('/api/')) {
      try {
        return Promise.resolve(handleApi(u, init || {}));
      } catch (e) {
        return Promise.resolve(fail('演示版接口出错：' + (e && e.message || e), 'Demo API error'));
      }
    }
    return origFetch(input, init);
  };
})();

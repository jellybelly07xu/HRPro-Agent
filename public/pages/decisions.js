import { api, guard } from '../lib/api.js';
import { getPolicy } from '../lib/policy.js';
import { guide } from '../lib/guide.js';
import {
  showLoadError,
  $, $$, confirmModal, emptyState, esc, fmt, h, levelPill, openModal, pill, statusPill, toast,
  trendPill,
} from '../lib/ui.js';
import {
  callLabel, decisionStatusLabel, hitAdvice, hitExplanation, hitTitle, isEN, planText, scopeLabel, t,
  timelineText, verdictLabel,
} from '../lib/i18n.js';

let filters = { status: '', q: '' };
let current = null;

/** 双语字段取值：服务端存的 xxxEn 优先（英文界面），否则用中文原文 */
const bi = (obj, key) => (isEN() ? (obj?.[`${key}En`] || obj?.[key] || '') : (obj?.[key] || ''));

export async function renderDecisions(view, ctx) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const wanted = params.get('id');
  const openNew = params.get('new') === '1';

  view.innerHTML = `
    <div class="toolbar">
      <input type="search" id="dec-q" placeholder="${esc(t('dec.searchPh'))}" />
      <select id="dec-status">
        <option value="">${esc(t('common.allStatus'))}</option>
        ${['draft', 'in_review', 'approved', 'rejected', 'closed'].map((k) => `<option value="${k}">${esc(decisionStatusLabel(k))}</option>`).join('')}
      </select>
      <div class="spacer"></div>
      <button class="btn btn-team" id="dec-team"><span class="ico">☑</span>${esc(t('dec.teamActions'))}</button>
      <button class="btn primary" id="dec-new">${esc(t('dec.new'))}</button>
    </div>
    <div class="split-list">
      <div class="card flush" style="align-self:start">
        <div class="card-head" style="padding:14px 16px 8px;margin:0">
          <h3>${esc(t('dec.list'))}</h3>
          <span class="hint" id="dec-count"></span>
        </div>
        <div id="dec-list" style="max-height:calc(100vh - 250px);overflow:auto;padding:6px 8px 12px"></div>
      </div>
      <div id="dec-detail"><div class="card">${emptyState(t('dec.pickOne'), `<button class="btn primary" id="dec-new-2">${esc(t('dec.firstOne'))}</button>`)}</div></div>
    </div>
  `;

  const state = await guard(api.decisions(), t('page.decisions'));
  if (!state) return showLoadError(view);
  let items = state.items;

  // 团队待办数量：让入口一眼可见（失败不阻塞页面）
  let teamCounts = null;
  try {
    const ta = await api.teamActions();
    teamCounts = ta?.counts || null;
  } catch { /* 忽略：按钮仍可用 */ }
  const urgent = teamCounts?.urgent || 0;
  const todoTotal = (teamCounts?.urgent || 0) + (teamCounts?.soon || 0) + (teamCounts?.routine || 0);
  const teamBtn = $('#dec-team');
  if (teamBtn && teamCounts) {
    teamBtn.classList.toggle('btn-team-urgent', urgent > 0);
    teamBtn.innerHTML = `<span class="ico">☑</span>${esc(t('dec.teamActions'))}
      <span class="badge ${urgent > 0 ? 'badge-alert' : ''}" title="${esc(t('dec.teamTodoHint', { n: todoTotal }))}">${urgent > 0 ? urgent : todoTotal}</span>`;
  }

  const drawList = () => {
    const q = filters.q.toLowerCase();
    const list = items.filter((d) => {
      if (filters.status && d.status !== filters.status) return false;
      if (!q) return true;
      return [d.code, d.employeeName, scopeLabel(d.decisionType), d.department]
        .filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
    });
    $('#dec-count').textContent = t('dec.countN', { n: list.length });
    const box = $('#dec-list');
    if (!list.length) {
      box.innerHTML = emptyState(t('dec.none'));
      return;
    }
    box.innerHTML = list.map((d) => `
      <div class="list-item ${current === d.id ? 'active' : ''}" data-id="${esc(d.id)}">
        <div style="min-width:0">
          <div class="name">${esc(d.employeeName)} <span class="tiny muted-2">· ${esc(scopeLabel(d.decisionType))}</span></div>
          <div class="meta">${esc(d.code)} · ${esc(d.reviewer || t('dec.noReviewer'))}</div>
        </div>
        <div class="col" style="align-items:flex-end;gap:3px">
          ${statusPill(d.status)}
          <span class="tiny muted-2">${esc(fmt.rel(d.createdAt))}</span>
        </div>
      </div>`).join('');
    $$('.list-item', box).forEach((el) => el.addEventListener('click', () => {
      current = el.dataset.id;
      drawList();
      drawDetail(el.dataset.id);
    }));
  };

  const drawDetail = async (id) => {
    const box = $('#dec-detail');
    box.innerHTML = `<div class="card"><div class="empty">${esc(t('dec.loading'))}</div></div>`;
    const d = await guard(api.decision(id), t('page.decisions'));
    if (!d) return;
    current = d.id;
    const en = d.engine || {};
    const p = d.profileSnapshot || {};
    const reviewers = (await guard(api.reviewers(), t('set.reviewers')))?.items || [];

    const hitBlock = (list, kind) => list.length ? list.map((x) => `
      <div class="hit ${x.call === 'warn' ? 'warn' : kind}">
        <span>${x.call === 'block' ? pill(t('call.block'), 'bad') : x.call === 'warn' ? pill(t('call.warn'), 'warn') : x.call === 'guide' ? pill(t('call.guide'), 'info') : x.call === 'for' ? pill(t('call.for'), 'good') : pill(t('call.against'), 'bad')}</span>
        <div>
          <div class="hit-title">${esc(hitTitle(x))} <span class="tiny muted-2 mono">${esc(x.ruleCode)} v${x.version}</span></div>
          <div class="hit-why">${esc(hitExplanation(x))}</div>
          <div class="tiny muted-2" style="margin-top:3px">${esc(hitAdvice(x))}</div>
        </div>
        <div class="hit-w">${esc(t('dec.weight'))}<br/>${x.legal ? x.weight : '—'}</div>
      </div>`).join('') : '';

    const stepIndex = { draft: 0, in_review: 1, approved: 2, rejected: 1, closed: 3 }[d.status] ?? 0;

    const isMgmt = Boolean(en.isManagement);
    const actions = en.managementActions || [];
    const topPriority = actions[0]?.priority ?? 3;
    const gapList = en.dataGaps || [];

    box.innerHTML = `
      <div class="card mb">
        <div class="row between" style="align-items:flex-start;gap:12px">
          <div style="min-width:0">
            <div class="row wrap" style="gap:8px">
              <span class="mono tiny muted-2">${esc(d.code)}</span>
              ${statusPill(d.status)}
              ${pill(scopeLabel(d.decisionType), isMgmt ? 'ok' : 'info')}
              ${d.yearEnd ? pill(t('dec.yearEndTag'), 'warn') : ''}
            </div>
            <h2 style="margin:8px 0 2px;font-size:18px">${esc(d.employeeName)}</h2>
            <div class="tiny muted">${esc(d.department)} · ${esc(d.role || '')}　|　${esc(d.createdBy)} · ${esc(fmt.datetime(d.createdAt))}</div>
          </div>
          <div class="row" style="gap:8px;flex:0 0 auto">
            <button class="btn sm ghost" data-act="reeval" title="${esc(t('dec.reevaluateHint'))}" ${['draft', 'rejected'].includes(d.status) ? '' : 'disabled'}>${esc(t('dec.reevaluate'))}</button>
            <button class="btn sm ghost" data-act="print">${esc(t('dec.exportText'))}</button>
          </div>
        </div>

        <div class="verdict ${en.level || 'low'}" style="margin-top:14px">
          <div class="row between" style="align-items:flex-start">
            <div>
              <div class="v-title">${esc(verdictLabel(en))}</div>
              <div class="v-meta">
                ${isMgmt
                  ? `${esc(t('dec.mgmtMeta', { n: actions.length }))}${guide('dec.priority')}`
                  : `<span title="${esc(t('dec.bandHint', { c: en.confidence ?? 0, cov: en.coverage ?? 0 }))}">${esc(t('dec.bandLine', {
                      conf: t(`dec.band.${en.confidenceBand || 'medium'}`),
                      n: en.hits?.length || 0,
                      cov: t(`dec.band.${en.coverageBand || 'medium'}`),
                    }))}${guide('dec.confidence')}</span>`}
                ${en.hardBlock ? ` · <strong style="color:var(--bad)">${esc(t('dec.hardBlockWarn'))}</strong>` : ''}
              </div>
            </div>
            ${isMgmt
              ? `<span class="pill ${topPriority === 1 ? 'bad' : topPriority === 2 ? 'warn' : 'neutral'} dot">${esc(t(`dec.p${topPriority}`))}</span>`
              : `<div class="right tiny muted-2">${esc(t('dec.supportScore'))} <strong class="num" style="color:var(--good)">${en.supportScore ?? 0}</strong><br/>${esc(t('dec.opposeScore'))} <strong class="num" style="color:var(--bad)">${en.opposeScore ?? 0}</strong></div>`}
          </div>
          <div class="tiny" style="margin-top:10px">
            <span class="muted-2">${esc(t('dec.headLast3'))}</span> <strong class="num">${p.dataPoints ? fmt.num(p.last3Avg, 1) : '—'}</strong>
            <span class="muted-2" style="margin-left:10px">${esc(t('dec.headTrend'))}</span> ${trendPill(p.trend, p.trendDelta)}
            <span class="muted-2" style="margin-left:10px">${esc(t('dec.headAttendance'))}</span> <strong class="num">${fmt.pct(p.attendanceRate)}</strong>
            <span class="muted-2" style="margin-left:10px">${esc(t('dec.headRisk'))}</span> <strong class="num">${p.departureRisk ?? 0}</strong>
          </div>
        </div>

        ${d.yearEnd ? `
          <div class="card tight" style="margin-top:12px;background:rgba(37,99,235,.04)">
            <div class="tiny muted-2" style="margin-bottom:6px">${esc(t('dec.yearEndTitle'))}</div>
            <div class="row wrap" style="gap:6px 18px" class="tiny">
              <span class="tiny">${esc(t('form.yePeriod'))}：<strong>${esc(d.yearEnd.period)}</strong></span>
              <span class="tiny">${esc(t('form.yeScore'))}：<strong>${fmt.num(d.yearEnd.annualScore, 1)}</strong></span>
              <span class="tiny">${esc(t('form.yeCalibration'))}：<strong>${esc(d.yearEnd.calibration)}</strong></span>
              <span class="tiny">${esc(t('form.yeRank'))}：<strong>${esc(d.yearEnd.rank)}</strong></span>
              ${d.yearEnd.budgetNote ? `<span class="tiny muted">${esc(d.yearEnd.budgetNote)}</span>` : ''}
            </div>
          </div>` : ''}

        ${en.hardBlock ? `
          <div class="card tight" style="margin-top:12px;border-color:rgba(251,113,133,.35);background:rgba(251,113,133,.06)">
            <div class="row between" style="gap:10px;align-items:flex-start">
              <div style="min-width:0">
                <div style="font-size:13px;font-weight:600;color:var(--bad)">${esc(t('dec.exceptionTitle'))}</div>
                <div class="tiny muted-2">${esc(t('dec.exceptionDesc'))}</div>
              </div>
              <button class="btn sm" data-act="exception">${esc(t('dec.exceptionAdd'))}</button>
            </div>
            ${(d.exceptions || []).length ? `<div class="col" style="gap:4px;margin-top:8px">
              ${d.exceptions.map((x) => `<div class="tiny">· ${esc(fmt.datetime(x.at))} · ${esc(x.approver)}：${esc(x.reason)}</div>`).join('')}
            </div>` : ''}
          </div>` : ''}

        <div class="hr-label">${esc(isMgmt ? t('dec.actionsTitle') : t('dec.plan'))}</div>
        <div class="col" style="gap:8px">
          ${isMgmt
            ? actions.map((a) => `
              <div class="rule-card">
                <div class="row between" style="gap:10px;align-items:flex-start">
                  <div class="row" style="gap:8px;align-items:flex-start;min-width:0">
                    <span class="pill ${a.priority === 1 ? 'bad' : a.priority === 2 ? 'warn' : 'neutral'}">${esc(t(`dec.p${a.priority}`))}</span>
                    <div style="min-width:0">
                      <div style="font-size:13px;font-weight:600">${esc(bi(a, 'title'))}</div>
                      <div class="tiny muted">${esc(bi(a, 'reason'))}</div>
                      <div class="tiny" style="margin-top:3px">→ ${esc(bi(a, 'action'))}</div>
                    </div>
                  </div>
                  <div class="right tiny muted-2" style="flex:0 0 auto">${esc(bi(a, 'owner'))}<br/>${esc(bi(a, 'timing'))}</div>
                </div>
              </div>`).join('')
            : ((en.plan || []).length
                ? en.plan.map((item, i) => `<div class="row" style="gap:8px;align-items:flex-start">
                    <span class="score-dot" style="width:22px;height:22px;font-size:11px;flex:0 0 22px">${i + 1}</span>
                    <span style="font-size:12.5px">${esc(planText(item))}</span>
                  </div>`).join('')
                : (en.actionPlan || []).map((a, i) => `<div class="row" style="gap:8px;align-items:flex-start">
                    <span class="score-dot" style="width:22px;height:22px;font-size:11px;flex:0 0 22px">${i + 1}</span>
                    <span style="font-size:12.5px">${esc(localizePlan(a))}</span>
                  </div>`).join(''))
              || `<div class="tiny muted-2">${esc(t('common.none'))}</div>`}
        </div>

        ${gapList.length ? `
          <details class="fold" style="margin-top:12px">
            <summary>⚠ ${esc(t('dec.dataGaps'))}${guide('dec.gap')}（${gapList.length}）</summary>
            <div class="col" style="gap:6px;margin-top:8px">
              ${gapList.map((g) => `
                <div style="border-left:3px solid ${g.severity === 'high' ? 'var(--bad)' : g.severity === 'medium' ? 'var(--warn)' : 'var(--muted-2)'};padding-left:10px">
                  <div class="row between" style="gap:8px">
                    <span class="tiny">${esc(bi(g, 'message'))}</span>
                    ${pill(g.severity === 'high' ? t('dec.gapHigh') : g.severity === 'medium' ? t('dec.gapMedium') : t('dec.gapLow'),
                      g.severity === 'high' ? 'bad' : g.severity === 'medium' ? 'warn' : 'neutral')}
                  </div>
                  <div class="tiny muted-2">→ ${esc(bi(g, 'howToFix'))}</div>
                </div>`).join('')}
            </div>
          </details>` : ''}
      </div>

      <div class="grid split" style="gap:16px">
        <div class="card">
          <div class="card-head"><h3>${esc(t('dec.reviewFlow'))}</h3>
            <span class="hint">${esc(d.review?.reviewerName || t('dec.notAssigned'))}</span>
          </div>
          <div id="review-action"></div>
          ${(d.review?.comments || []).length ? `<div class="divider"></div>
            <div class="col" style="gap:8px">
              ${d.review.comments.map((c) => `
                <div style="border-left:2px solid ${c.action === 'approve' ? 'var(--good)' : c.action === 'reject' ? 'var(--bad)' : 'var(--line)'};padding-left:10px">
                  <div class="tiny muted-2">${esc(fmt.datetime(c.at))} · ${esc(c.reviewerName)} · ${esc(c.action === 'approve' ? t('dec.approve') : c.action === 'reject' ? t('dec.reject') : t('dec.commentOnly'))}</div>
                  <div class="tiny">${esc(c.text || c.finalAction || '')}</div>
                </div>`).join('')}
            </div>` : ''}
          ${d.final?.action ? `<div class="divider"></div>
            <dl class="dl-grid">
              <dt>${esc(t('dec.finalResult'))}</dt><dd style="color:var(--good)">${esc(d.final.action)}</dd>
              <dt>${esc(t('dec.finalNote'))}</dt><dd>${esc(d.final.note || '—')}</dd>
            </dl>` : ''}
        </div>

        <div class="col" style="gap:12px">
          <details class="fold card tight">
            <summary>${esc(t('dec.evidence'))}（${en.hits?.length || 0}）</summary>
            <div style="margin-top:8px">
              ${en.hardBlock ? `<div class="tiny" style="color:var(--bad);margin-bottom:8px">${esc(t('dec.hardBlockNote'))}</div>` : ''}
              ${[
                ['block', (en.constraints || []).filter((x) => x.call === 'block')],
                ['for', en.support || []],
                ['against', en.oppose || []],
                ['warn', (en.constraints || []).filter((x) => x.call === 'warn')],
                ['guide', en.guidance || []],
              ].filter(([, list]) => list.length).map(([kind, list]) => hitBlock(list, kind)).join('')
                || `<div class="tiny muted-2">${esc(t('dec.noHits'))}</div>`}
            </div>
          </details>

          <details class="fold card tight">
            <summary>${esc(t('dec.llm'))}${d.llm?.ok ? ' · ' + esc(d.llm.provider) : ''}</summary>
            <div style="margin-top:8px">
              ${d.llm?.ok
                ? (d.llm.schema === 'v2' ? llmSummary(d) : `<div class="tiny muted">${esc(d.llm.reasoning || '')}</div>`)
                : `<div class="tiny muted-2">${esc(d.llm?.error || t('dec.llmSkipped'))}</div>`}
            </div>
          </details>

          <details class="fold card tight">
            <summary>${esc(t('dec.timeline'))}${(d.dispatches || []).length ? ' · ' + esc(t('dec.dispatched')) : ''}</summary>
            <ul class="timeline" style="margin-top:8px">
              ${(d.timeline || []).slice().reverse().map((item, i) => `
                <li class="${i === 0 ? 'now' : ''}">
                  <div class="t-time">${esc(fmt.datetime(item.at))} · ${esc(item.actor)}</div>
                  <div class="t-text">${esc(timelineText(item.message))}</div>
                </li>`).join('')}
            </ul>
            ${(d.dispatches || []).map((x) => `<div class="tiny muted-2" style="margin-top:6px">→ ${esc(x.to.name)}（${esc(x.to.channel)}）${esc(fmt.datetime(x.at))}</div>`).join('')}
          </details>
        </div>
      </div>
    `;

    renderReviewActions($('#review-action', box), d, reviewers, () => drawDetail(d.id), ctx, () => {
      current = null;
      reload();
    });
    box.querySelector('[data-act="reeval"]')?.addEventListener('click', async () => {
      const res = await guard(api.reevaluate(d.id), t('dec.reevaluate'));
      if (res) {
        toast(t('dec.reevalOk'));
        drawDetail(d.id);
        reload();
      }
    });
    box.querySelector('[data-act="print"]')?.addEventListener('click', () => exportDecisionText(d));
    box.querySelector('[data-act="llm-open"]')?.addEventListener('click', () => openLLMAnalysis(d.llm));
    box.querySelector('[data-act="exception"]')?.addEventListener('click', () => openExceptionModal(d, () => drawDetail(d.id), ctx));
  };

  const reload = async () => {
    const next = await guard(api.decisions(), t('page.decisions'));
    if (next) {
      items = next.items;
      drawList();
      ctx.refreshShell?.();
    }
  };

  drawList();
  if (wanted) drawDetail(wanted);
  else if (items.length) drawDetail(items[0].id);
  if (openNew) {
    openDecisionModal({ onDone: (d) => { location.hash = `#/decisions?id=${d.id}`; } });
  }

  let timer;
  $('#dec-q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { filters.q = e.target.value; drawList(); }, 160);
  });
  $('#dec-status').addEventListener('change', (e) => { filters.status = e.target.value; drawList(); });
  $('#dec-new').addEventListener('click', () => openDecisionModal({ onDone: reload }));
  $('#dec-new-2')?.addEventListener('click', () => openDecisionModal({ onDone: reload }));
  $('#dec-team')?.addEventListener('click', () => openTeamActions(reload));
}

/* 服务端生成的动作/风险文本：英文界面下做关键词替换（自定义规则原文保留） */
function localizePlan(text) {
  if (!isEN()) return text;
  return String(text)
    .replace(/^保留「(.+?)」作为支持依据（权重 (\d+)）：/, 'Keep "$1" as supporting evidence (weight $2): ')
    .replace(/^针对「(.+?)」补充对证材料或设定改进期限：/, 'Address "$1" with evidence or an improvement deadline: ');
}

function localizeRisk(text) {
  if (!isEN()) return text;
  return String(text)
    .replace('该员工尚无 KPI 月度数据，画像结论仅供参考，请先导入绩效数据。', 'No monthly KPI yet; the profile is indicative only. Import performance data first.')
    .replace(/^KPI 数据仅 (\d+) 个月，趋势与稳定性判断可信度有限。$/, 'Only $1 months of KPI data; trend and stability are less reliable.')
    .replace('存在风险提示项，决策前需 HR 人工确认。', 'Risk flags exist; HR must confirm before deciding.')
    .replace('已结合访谈/补充说明等非结构化信息，请人工核对原文。', 'Unstructured context was considered; verify the original text.');
}

/* ── 审核动作区 ── */

function renderReviewActions(container, d, reviewers, refresh, ctx, afterDone) {
  if (!container) return;
  const reviewersOpts = reviewers.map((r) => `<option value="${esc(r.id)}" ${d.review?.reviewerId === r.id ? 'selected' : ''}>${esc(r.name)} · ${esc(r.title || '')}</option>`).join('');

  if (d.status === 'draft' || d.status === 'rejected') {
    container.innerHTML = `
      ${d.status === 'rejected' ? `<div class="tiny" style="color:var(--bad);margin-bottom:10px">${esc(t('dec.rejectedNote'))}</div>` : ''}
      <div class="field"><label>${esc(t('dec.submitTo'))}</label><select id="rev-pick">${reviewersOpts || `<option value="">${esc(t('dec.noReviewers'))}</option>`}</select></div>
      <div class="field"><label>${esc(t('form.reviewNote'))}</label><textarea id="rev-note" placeholder="${esc(t('dec.submitNotePh'))}"></textarea></div>
      <button class="btn primary" id="rev-submit">${esc(t('dec.submit'))}</button>
    `;
    $('#rev-submit', container).addEventListener('click', async () => {
      const reviewerId = $('#rev-pick', container).value;
      const note = $('#rev-note', container).value;
      const res = await guard(api.submitDecision(d.id, { reviewerId, note }), t('common.submit'));
      if (res) {
        toast(t('dec.submitOk'));
        refresh();
        afterDone?.();
      }
    });
    return;
  }

  if (d.status === 'in_review') {
    container.innerHTML = `
      <div class="tiny muted" style="margin-bottom:10px">${esc(t('dec.waitingFor', { name: d.review?.reviewerName || t('dec.reviewerName') }))}</div>
      <div class="field"><label>${esc(t('dec.reviewerName'))}</label><input id="rev-name" value="${esc(d.review?.reviewerName || '')}" /></div>
      <div class="field"><label>${esc(t('form.finalAction'))}</label><input id="rev-final" placeholder="${esc(t('dec.finalPh'))}" /></div>
      <div class="field"><label>${esc(t('dec.comment'))}</label><textarea id="rev-comment" placeholder="${esc(t('dec.commentPh'))}"></textarea></div>
      <div class="row" style="gap:8px">
        <button class="btn primary" id="rev-approve">${esc(t('dec.approve'))}</button>
        <button class="btn danger" id="rev-reject">${esc(t('dec.reject'))}</button>
        <button class="btn ghost" id="rev-comment-only">${esc(t('dec.commentOnly'))}</button>
      </div>
    `;
    const payload = (action) => ({
      action,
      reviewerName: $('#rev-name', container).value,
      finalAction: $('#rev-final', container).value,
      comment: $('#rev-comment', container).value,
    });
    const doReview = async (action) => {
      // 校验交给服务端自检：这里只负责提交与展示结果
      const res = await guard(api.reviewDecision(d.id, payload(action)), t('dec.approve'));
      if (res) {
        toast(action === 'approve' ? t('dec.approveOk') : action === 'reject' ? t('dec.rejectOk') : t('dec.commentOk'));
        refresh();
        afterDone?.();
      }
    };
    $('#rev-approve', container).addEventListener('click', () => doReview('approve'));
    $('#rev-reject', container).addEventListener('click', () => doReview('reject'));
    $('#rev-comment-only', container).addEventListener('click', () => doReview('comment'));
    return;
  }

  if (d.status === 'approved') {
    const rev = reviewers.find((r) => r.id === d.review?.reviewerId);
    container.innerHTML = `
      <div class="tiny" style="color:var(--good);margin-bottom:10px">${esc(t('dec.approvedNote'))}</div>
      <div id="send-preflight" class="card tight" style="margin-bottom:10px"></div>
      <div class="field"><label>${esc(t('form.sendTo'))}</label><input id="send-to" value="${esc(rev?.name || d.review?.reviewerName || '')}" /></div>
      <div class="field"><label>${esc(t('form.channel'))}</label><input id="send-channel" value="${esc(rev?.email || (isEN() ? 'Email + IM' : '邮件 + 企业微信'))}" /></div>
      <div class="field"><label>${esc(t('form.extraInfo'))} ${esc(t('common.optional'))}</label><textarea id="send-msg" placeholder="${esc(t('dec.sendMsgPh'))}"></textarea></div>
      <button class="btn primary" id="send-go" disabled>${esc(t('dec.preflightRunning'))}</button>
    `;

    // 发送前统一自检：结果由服务端给出，这里只渲染并据 blocking 禁用按钮
    (async () => {
      const pre = await guard(api.decisionPreflight(d.id, { action: 'send' }), t('dec.preflightTitle'));
      const wrap = $('#send-preflight', container);
      const btn = $('#send-go', container);
      if (!wrap || !btn) return;
      if (!pre) {
        btn.disabled = true;
        btn.textContent = t('dec.preflightFailed');
        wrap.innerHTML = `<div class="tiny" style="color:var(--danger,var(--bad))">${esc(t('dec.preflightFailed'))}</div>`;
        return;
      }
      wrap.innerHTML = `
        <div class="card-head" style="padding-bottom:6px"><h3 style="font-size:13px">${esc(t('dec.preflightTitle'))}</h3>
          <span class="hint">${esc(pre.blocking ? t('dec.preflightBlocked') : t('dec.preflightPassed'))}</span>
        </div>
        ${renderPreflight(pre, { compact: false })}`;
      btn.disabled = Boolean(pre.blocking);
      btn.textContent = pre.blocking ? t('dec.preflightBlocked') : t('dec.sendGo');
    })();

    $('#send-go', container).addEventListener('click', async () => {
      const res = await guard(api.sendDecision(d.id, {
        to: $('#send-to', container).value,
        channel: $('#send-channel', container).value,
        message: $('#send-msg', container).value,
      }), t('dec.sendGo'));
      if (res) {
        toast(t('dec.sendOk'));
        refresh();
        afterDone?.();
      }
    });
    return;
  }

  container.innerHTML = `
    <div class="tiny muted" style="margin-bottom:10px">${esc(t('dec.closedNote', { extra: d.dispatches?.length ? t('dec.closedSent', { name: d.dispatches[0].to.name }) : '' }))}</div>
    <button class="btn sm ghost" id="reopen">${esc(t('dec.reopen'))}</button>
  `;
  $('#reopen', container)?.addEventListener('click', () => openDecisionModal({
    employeeId: d.employeeId,
    decisionType: d.decisionType,
    proposal: d.proposal,
    onDone: () => ctx.navigate('#/decisions'),
  }));
}

/* ── 团队管理动作清单 ── */

/** 发送前统一自检的渲染（只展示服务端返回的检查项） */
function renderPreflight(pre, { compact = false } = {}) {
  if (!pre || !Array.isArray(pre.checks)) return '';
  const icon = { block: '⛔', warn: '⚠', info: 'ℹ', pass: '✓' };
  const color = { block: 'var(--bad)', warn: 'var(--warn)', info: 'var(--muted)', pass: 'var(--good)' };
  const rows = pre.checks
    .filter((c) => !compact || c.level !== 'pass')
    .map((c) => `
      <div class="row" style="gap:8px;align-items:flex-start">
        <span style="color:${color[c.level] || 'var(--muted)'};flex:0 0 14px">${icon[c.level] || '·'}</span>
        <div style="min-width:0">
          <span class="tiny" style="color:${color[c.level] || 'var(--text)'}">${esc(c.label)}：${esc(c.message)}</span>
          ${c.fix ? `<span class="tiny muted-2"> → ${esc(c.fix)}</span>` : ''}
        </div>
      </div>`).join('');
  return `<div class="col" style="gap:4px">${rows}</div>`;
}

async function openTeamActions(onDone) {
  const data = await guard(api.teamActions(), t('dec.teamActions'));
  if (!data) return;
  if (!data.items.length) {
    openModal({ title: t('dec.teamActions'), body: `<div class="empty">${esc(t('dec.teamEmpty'))}</div>` });
    return;
  }
  const pCls = (p) => (p === 1 ? 'bad' : p === 2 ? 'warn' : 'neutral');

  const body = `
    <div class="row wrap" style="gap:8px;margin-bottom:12px">
      ${pill(`${t('dec.p1')} ${data.counts.urgent}`, 'bad')}
      ${pill(`${t('dec.p2')} ${data.counts.soon}`, 'warn')}
      ${pill(`${t('dec.p3')} ${data.counts.routine}`, 'neutral')}
      <span class="tiny muted-2" style="margin-left:auto">${esc(t('dec.teamActionsHint'))}</span>
    </div>
    <div class="table-wrap" style="max-height:min(60vh,560px)">
      <table>
        <thead><tr>
          <th>${esc(t('dec.colEmployee'))}</th>
          <th>${esc(t('dec.colPriority'))}${guide('dec.priority')}</th>
          <th>${esc(t('dec.colAction'))}</th>
          <th>${esc(t('dec.colOwner'))}</th>
          <th class="right"></th>
        </tr></thead>
        <tbody>
          ${data.items.map((item) => {
            const top = item.topAction || {};
            return `<tr>
              <td>
                <strong>${esc(item.name)}</strong>
                <div class="tiny muted-2">${esc(item.department)} · ${esc(item.role || '')}</div>
              </td>
              <td>${pill(t(`dec.p${item.priority}`), pCls(item.priority))}</td>
              <td class="wrap-cell">
                <div style="font-size:12.5px">${esc(bi(top, 'title') || '—')}</div>
                <div class="tiny muted">${esc(bi(top, 'action'))}</div>
              </td>
              <td class="tiny">${esc(bi(top, 'owner') || '—')}<br/><span class="muted-2">${esc(bi(top, 'timing'))}</span></td>
              <td class="right">
                <button class="btn sm" data-gen="${esc(item.id)}" data-type="${esc(getPolicy().actionTypeMap?.[top.code] || 'feedback')}">${esc(t('dec.genAction'))}</button>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;

  const { modal, close } = openModal({ title: t('dec.teamActions'), body, wide: true });
  modal.querySelectorAll('[data-gen]').forEach((btn) => {
    btn.addEventListener('click', () => {
      close();
      openDecisionModal({
        employeeId: btn.dataset.gen,
        decisionType: btn.dataset.type,
        onDone: () => onDone?.(),
      });
    });
  });
}

/* ── 生成建议 ── */

export async function openDecisionModal({ employeeId, decisionType, proposal, onDone } = {}) {
  const [emps, meta] = await Promise.all([
    guard(api.employees(), t('page.employees')),
    guard(api.meta(), t('page.settings')),
  ]);
  if (!emps || !meta) return;

  // 分组与年终必填项来自服务端政策/元数据，界面不再维护名单
  const groupOf = (type) => {
    const t = type && type.group ? type : (meta.decisionTypes || []).find((x) => x.key === (type && type.key));
    return t && t.group === 'yearEnd' ? 'yearEnd' : 'management';
  };
  const mgmtTypes = meta.decisionTypes.filter((x) => groupOf(x) === 'management');
  const yeTypes = meta.decisionTypes.filter((x) => groupOf(x) === 'yearEnd');
  const option = (type) => `<option value="${esc(type.key)}" ${decisionType === type.key ? 'selected' : ''}>${esc(scopeLabel(type.key) || type.label)}</option>`;

  const body = `
    <div class="form-grid">
      <div class="field"><label>${esc(t('dec.employee'))} *</label>
        <select id="dec-emp">
          ${emps.items.map((e) => `<option value="${esc(e.id)}" ${employeeId === e.id ? 'selected' : ''}>${esc(e.name)} · ${esc(e.department)} · ${esc(e.role || '')}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>${esc(t('dec.decisionType'))} *</label>
        <select id="dec-type">
          <optgroup label="${esc(t('dec.typeGroupMgmt'))}">${mgmtTypes.map(option).join('')}</optgroup>
          <optgroup label="${esc(t('dec.typeGroupYearEnd'))}">${yeTypes.map(option).join('')}</optgroup>
        </select>
      </div>
      <div class="field full"><label>${esc(t('form.proposal'))}</label>
        <textarea id="dec-proposal" placeholder="${esc(isEN() ? 'What do you want to decide or communicate?' : '例如：希望和这位同学聊清楚这个季度的目标与卡点。')}">${esc(proposal || '')}</textarea>
        <span class="tiny muted-2" style="margin-top:4px">${esc(t('dec.typeHint'))}</span>
      </div>
      <div class="field full"><label>${esc(t('form.extraInfo'))}</label>
        <textarea id="dec-extra" placeholder="${esc(isEN() ? 'Context the system cannot see' : '例如：员工近期家中事务较多，已口头沟通过；主管反馈执行力不错但没有书面评价。')}"></textarea>
      </div>
    </div>

    <div id="dec-ye-wrap" hidden>
      <div class="hr-label">${esc(t('dec.yearEndTitle'))}</div>
      <div class="tiny muted-2" style="margin-bottom:10px">${esc(t('dec.yearEndIntro'))}</div>
      <div class="form-grid">
        <div class="field"><label>${esc(t('form.yePeriod'))} *</label><input id="ye-period" placeholder="${esc(isEN() ? 'FY 2026' : '2026 年度')}" /></div>
        <div class="field"><label>${esc(t('form.yeScore'))} *</label><input type="number" step="0.1" id="ye-score" placeholder="${esc(isEN() ? 'e.g. 108.5' : '例如 108.5')}" /></div>
        <div class="field"><label>${esc(t('form.yeCalibration'))} *</label>
          <select id="ye-calibration"><option value="">—</option>${['A', 'B+', 'B', 'C', 'D'].map((v) => `<option>${v}</option>`).join('')}</select>
        </div>
        <div class="field"><label>${esc(t('form.yeRank'))} *</label><input id="ye-rank" placeholder="${esc(isEN() ? 'e.g. 3/24' : '例如 3/24')}" /></div>
        <div class="field full"><label>${esc(t('form.yeBudget'))}</label><input id="ye-budget" placeholder="${esc(t('common.optional'))}" /></div>
      </div>
      <label class="check" style="margin-bottom:8px"><input type="checkbox" id="ye-calibrated" /> ${esc(t('form.yeCalibrated'))}</label>
    </div>

    <label class="check"><input type="checkbox" id="dec-llm" checked /> ${esc(t('form.useLLM'))}</label>
    <div id="dec-preview" style="margin-top:16px"></div>
  `;

  openModal({
    title: t('dec.createTitle'),
    body,
    wide: true,
    footer: `<button class="btn ghost" data-close>${esc(t('common.cancel'))}</button>
      <button class="btn" id="dec-sim">${esc(t('dec.simulate'))}</button>
      <button class="btn primary" id="dec-create">${esc(t('dec.createGo'))}</button>`,
    onMount: (modal, close) => {
      const isYearEndType = () => groupOf({ key: $('#dec-type', modal).value }) === 'yearEnd';
      const syncYearEnd = () => {
        $('#dec-ye-wrap', modal).hidden = !isYearEndType();
      };
      $('#dec-type', modal).addEventListener('change', syncYearEnd);
      syncYearEnd();

      const collect = () => {
        const payload = {
          employeeId: $('#dec-emp', modal).value,
          decisionType: $('#dec-type', modal).value,
          proposal: $('#dec-proposal', modal).value,
          extraText: $('#dec-extra', modal).value,
          useLLM: $('#dec-llm', modal).checked,
        };
        if (isYearEndType()) {
          payload.yearEnd = {
            period: $('#ye-period', modal).value,
            annualScore: $('#ye-score', modal).value,
            calibration: $('#ye-calibration', modal).value,
            rank: $('#ye-rank', modal).value,
            budgetNote: $('#ye-budget', modal).value,
            calibrated: $('#ye-calibrated', modal).checked,
          };
        }
        return payload;
      };

      /** 统一自检：判定在服务端，界面只渲染返回结果 */
      const runSelfCheck = async () => {
        const payload = collect();
        const pre = await guard(api.preflight({
          action: 'create',
          employeeId: payload.employeeId,
          decisionType: payload.decisionType,
          yearEnd: payload.yearEnd,
        }), t('dec.preflightTitle'));
        if (!pre) return null;
        const box = $('#dec-preview', modal);
        if (box) {
          box.innerHTML = `<div class="card tight">
            <div class="card-head"><h3>${esc(t('dec.preflightTitle'))}</h3>
              <span class="hint">${esc(pre.blocking ? t('dec.preflightBlocked') : t('dec.preflightPassed'))}</span>
            </div>
            ${renderPreflight(pre)}
          </div>`;
        }
        if (pre.blocking) {
          toast(t('dec.preflightBlocked'), 'warn', 5000);
          return null;
        }
        return pre;
      };

      $('#dec-sim', modal).addEventListener('click', async () => {
        const res = await guard(api.simulate(collect()), t('dec.simulate'));
        if (!res) return;
        const en = res.engine;
        $('#dec-preview', modal).innerHTML = `
          <div class="verdict ${en.level}">
            <div class="v-title">${esc(verdictLabel(en))}</div>
            <div class="v-meta">${esc(t('dec.simHint', { c: en.confidence, s: en.supportScore, o: en.opposeScore, n: en.hits.length }))}</div>
          </div>
          <div style="margin-top:10px">
            ${en.hits.length ? en.hits.map((x) => `
              <div class="hit ${x.call === 'for' ? 'for' : x.call === 'against' ? 'against' : x.call}">
                <span>${x.call === 'block' ? pill(t('call.block'), 'bad') : x.call === 'warn' ? pill(t('call.warn'), 'warn') : x.call === 'guide' ? pill(t('call.guide'), 'info') : x.call === 'for' ? pill(t('call.for'), 'good') : pill(t('call.against'), 'bad')}</span>
                <div><div class="hit-title">${esc(hitTitle(x))}</div><div class="hit-why">${esc(hitExplanation(x))}</div></div>
                <div class="hit-w">${x.weight}</div>
              </div>`).join('') : `<div class="tiny muted-2">${esc(t('dec.noRuleHit'))}</div>`}
          </div>`;
      });

      $('#dec-create', modal).addEventListener('click', async () => {
        if (!(await runSelfCheck())) return;
        const res = await guard(api.createDecision(collect()), t('dec.createTitle'));
        if (res) {
          toast(t('dec.createOk', { code: res.code, verdict: verdictLabel(res.engine) }));
          close();
          onDone?.(res);
        }
      });
    },
  });
}

/* ── KPI 录入 ── */

export function openKpiModal(employee, onDone) {
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const body = `
    <form id="kpi-form" class="form-grid">
      <div class="field"><label>${esc(t('dec.employee'))}</label><input value="${esc(employee.name)}（${esc(employee.employeeNo || '')}）" disabled /></div>
      <div class="field"><label>${esc(t('common.month'))} *</label><input name="month" placeholder="2026-03" value="${month}" /></div>
      <div class="field"><label>${esc(t('common.score'))}</label><input type="number" step="0.1" name="score" placeholder="98.5" /></div>
      <div class="field"><label>${esc(t('common.target'))}</label><input type="number" step="0.1" name="target" value="100" /></div>
      <div class="field"><label>${esc(t('emp.rating'))}</label>
        <select name="rating"><option value="">—</option>${['S', 'A', 'B+', 'B', 'C', 'D'].map((v) => `<option>${v}</option>`).join('')}</select>
      </div>
      <div class="field"><label>${esc(t('emp.workdays'))}</label><input type="number" name="workdays" value="22" /></div>
      <div class="field"><label>${esc(t('emp.issuance'))}</label><input type="number" name="attendance" value="22" /></div>
      <div class="field"><label>${esc(t('emp.late'))}</label><input type="number" name="late" value="0" /></div>
      <div class="field"><label>${esc(t('emp.absence'))}</label><input type="number" name="absence" value="0" /></div>
      <div class="field"><label>${esc(t('form.overtime') || '加班时长')}</label><input type="number" name="overtime" value="0" /></div>
      <div class="field"><label>${esc(t('field.kpi.radar.ability'))} (0-120)</label><input type="number" name="d_ability" placeholder="${esc(t('common.optional'))}" /></div>
      <div class="field"><label>${esc(t('field.kpi.radar.collaboration'))} (0-120)</label><input type="number" name="d_collaboration" placeholder="${esc(t('common.optional'))}" /></div>
      <div class="field"><label>${esc(t('field.kpi.radar.growth'))} (0-120)</label><input type="number" name="d_growth" placeholder="${esc(t('common.optional'))}" /></div>
      <div class="field"><label>${esc(t('field.kpi.radar.performance'))} (0-120)</label><input type="number" name="d_performance" placeholder="${esc(t('common.optional'))}" /></div>
      <div class="field full"><label>${esc(t('emp.note'))}</label><textarea name="note" placeholder="${esc(isEN() ? 'e.g. Led the order platform migration, delivered on time.' : '例如：主导订单中台迁移，按期上线。')}"></textarea></div>
      <div class="tiny muted-2 full" style="line-height:1.8">${esc(t('kpi.modalHint'))}</div>
    </form>
  `;
  openModal({
    title: `${t('emp.entryKpi')} · ${employee.name}`,
    body,
    footer: `<button class="btn ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn primary" data-save>${esc(t('common.save'))}</button>`,
    onMount: (modal, close) => {
      $('[data-save]', modal).addEventListener('click', async () => {
        const fd = new FormData($('#kpi-form', modal));
        const dims = {};
        for (const k of ['ability', 'collaboration', 'growth', 'performance']) {
          const v = fd.get(`d_${k}`);
          if (v !== null && String(v).trim() !== '') dims[k] = Number(v);
        }
        const payload = {
          employeeId: employee.id,
          month: fd.get('month'),
          score: fd.get('score') === '' ? null : Number(fd.get('score')),
          target: fd.get('target') === '' ? null : Number(fd.get('target')),
          rating: fd.get('rating'),
          workdays: Number(fd.get('workdays') || 22),
          attendance: fd.get('attendance') === '' ? null : Number(fd.get('attendance')),
          late: Number(fd.get('late') || 0),
          absence: Number(fd.get('absence') || 0),
          overtime: Number(fd.get('overtime') || 0),
          dims: Object.keys(dims).length ? dims : null,
          note: fd.get('note'),
        };
        const res = await guard(api.addKpi(payload), t('common.save'));
        if (res) {
          toast(t('common.saved'));
          close();
          onDone?.();
        }
      });
    },
  });
}

/* ── 例外审批 ── */

function openExceptionModal(d, onDone, ctx) {
  openModal({
    title: t('dec.exceptionTitle'),
    body: `
      <div class="tiny muted-2" style="margin-bottom:10px">${esc(t('dec.exceptionDesc'))}</div>
      <div class="form-grid">
        <div class="field"><label>${esc(t('dec.exceptionApprover'))} *</label><input id="exc-approver" placeholder="${esc(t('dec.exceptionApproverPh'))}" /></div>
        <div class="field full"><label>${esc(t('dec.exceptionReason'))} *</label><textarea id="exc-reason" placeholder="${esc(t('dec.exceptionReasonPh'))}"></textarea></div>
      </div>`,
    footer: `<button class="btn ghost" data-close>${esc(t('common.cancel'))}</button>
      <button class="btn primary" id="exc-save">${esc(t('common.save'))}</button>`,
    onMount: (modal, close) => {
      $('#exc-save', modal).addEventListener('click', async () => {
        const approver = $('#exc-approver', modal).value.trim();
        const reason = $('#exc-reason', modal).value.trim();
        if (!approver || !reason) return toast(t('dec.exceptionRequired'), 'warn');
        const res = await guard(api.decisionException(d.id, { approver, reason }), t('dec.exceptionAdd'));
        if (!res) return;
        toast(t('dec.exceptionSaved'));
        close();
        onDone?.();
        ctx?.refreshShell?.();
      });
    },
  });
}

/* ── 大模型五段式输出 ── */

/** 右栏摘要：只显示结构概况，详情进弹窗，避免列太窄 */
function llmSummary(d) {
  const l = d.llm || {};
  const counts = [
    [t('llm.inputCheck'), l.inputCheck?.gaps?.length ? `${l.inputCheck.gaps.length} ${t('llm.gaps')}` : '—'],
    [t('llm.performance'), `${l.performance?.length || 0}`],
    [t('llm.diagnosis'), `${l.diagnosis?.length || 0}`],
    [t('llm.plan'), `${(l.plan?.shortTerm?.length || 0) + (l.plan?.midTerm?.length || 0)}`],
  ];
  return `
    <div class="grid cols-2" style="gap:8px;margin-bottom:10px">
      ${counts.map(([k, v]) => `<div class="metric" style="padding:8px 10px"><span class="label">${esc(k)}</span><span class="value" style="font-size:13px">${esc(v)}</span></div>`).join('')}
    </div>
    ${(l.inputCheck?.gaps || []).length ? `<div class="tiny" style="color:var(--warn);margin-bottom:8px">${esc(t('llm.gaps'))}：${esc(l.inputCheck.gaps.slice(0, 2).join('；'))}${l.inputCheck.gaps.length > 2 ? '…' : ''}</div>` : ''}
    ${(l.nextSteps || []).length ? `<div class="col" style="gap:4px;margin-bottom:10px">${l.nextSteps.map((s, i) => `<div class="tiny">${i + 1}. ${esc(s)}</div>`).join('')}</div>` : ''}
    <button class="btn sm primary" data-act="llm-open">${esc(t('dec.llmOpen'))}</button>
  `;
}

/** 完整五段式分析弹窗 */
function openLLMAnalysis(llm) {
  const l = llm || {};
  const empty = `<div class="tiny muted-2">${esc(t('llm.empty'))}</div>`;
  const gaps = (l.inputCheck?.gaps || []).length
    ? l.inputCheck.gaps.map((g) => `<div class="tiny" style="color:var(--warn)">• ${esc(g)}</div>`).join('')
    : `<div class="tiny muted-2">${esc(t('llm.noGaps'))}</div>`;

  const perfRows = (l.performance || []).length
    ? `<div class="table-wrap"><table>
        <thead><tr>
          <th>${esc(t('llm.metric'))}</th><th>${esc(t('llm.value'))}</th><th>${esc(t('llm.definition'))}</th>
          <th>${esc(t('llm.individual'))}</th><th>${esc(t('llm.team'))}</th>
          <th>${esc(t('llm.traffic'))}</th><th>${esc(t('llm.controllability'))}</th><th>${esc(t('llm.interpretation'))}</th>
        </tr></thead>
        <tbody>${l.performance.map((r) => `<tr>
          <td><strong>${esc(r.metric)}</strong></td><td class="mono">${esc(r.value)}</td><td class="tiny muted">${esc(r.definition)}</td>
          <td class="tiny">${esc(r.individual)}</td><td class="tiny">${esc(r.team)}</td>
          <td>${pill(r.traffic || '—', r.traffic?.includes('付费') ? 'warn' : 'ok')}</td>
          <td>${pill(r.controllability || '—', r.controllability?.includes('外部') ? 'bad' : 'good')}</td>
          <td class="tiny">${esc(r.interpretation)}</td>
        </tr>`).join('')}</tbody></table></div>`
    : empty;

  const diag = (l.diagnosis || []).length
    ? l.diagnosis.map((r) => `
      <div class="rule-card">
        <div class="row between">
          <div class="row" style="gap:6px">${pill(r.category, 'info')}<strong style="font-size:13px">${esc(r.judgment)}</strong></div>
          <span class="tiny muted-2">${esc(t('llm.strength'))}：${esc(r.strength || '—')}</span>
        </div>
        <div class="tiny muted" style="margin-top:4px">${esc(r.evidence)}</div>
        ${r.toVerify ? `<div class="tiny" style="color:var(--warn);margin-top:4px">${esc(t('llm.toVerify'))}：${esc(r.toVerify)}</div>` : ''}
      </div>`).join('')
    : empty;

  const planTable = (rows, label) => `
    <div class="tiny muted-2" style="margin:10px 0 6px">${esc(label)}</div>
    ${(rows || []).length ? `<div class="table-wrap"><table>
      <thead><tr><th>${esc(t('llm.metric'))}</th><th>${esc(t('llm.improve'))}</th><th>${esc(t('llm.owner'))}</th><th>${esc(t('llm.deadline'))}</th><th>${esc(t('llm.resources'))}</th><th>${esc(t('llm.risk'))}</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td class="tiny">${esc(r.problem)}</td><td class="tiny">${esc(r.action)}</td>
        <td class="tiny">${esc(r.owner)}</td><td class="tiny mono">${esc(r.deadline)}</td>
        <td class="tiny muted">${esc(r.resources)}</td><td class="tiny muted">${esc(r.risk)}</td>
      </tr>`).join('')}</tbody></table></div>` : `<div class="tiny muted-2">${esc(t('llm.empty'))}</div>`}`;

  const body = `
    <div class="col" style="gap:14px">
      <div class="card tight">
        <div style="font-weight:600;font-size:13px;margin-bottom:6px">1. ${esc(t('llm.inputCheck'))}</div>
        <dl class="dl-grid">
          <dt>${esc(t('llm.subject'))}</dt><dd>${esc(l.inputCheck?.subject || '—')}</dd>
          <dt>${esc(t('llm.role'))}</dt><dd>${esc(l.inputCheck?.role || '—')}</dd>
          <dt>${esc(t('llm.question'))}</dt><dd>${esc(l.inputCheck?.question || '—')}</dd>
          <dt>${esc(t('llm.dataSources'))}</dt><dd>${esc((l.inputCheck?.dataSources || []).join('、') || '—')}</dd>
          <dt>${esc(t('llm.authorization'))}</dt><dd>${esc(l.inputCheck?.authorization || '—')}</dd>
        </dl>
        <div class="divider"></div>
        <div class="tiny muted-2" style="margin-bottom:4px">${esc(t('llm.gaps'))}</div>
        ${gaps}
      </div>

      <div class="card tight">
        <div style="font-weight:600;font-size:13px;margin-bottom:8px">2. ${esc(t('llm.profile'))}</div>
        <dl class="dl-grid">
          <dt>${esc(t('llm.ability'))}</dt><dd>${esc(l.profile?.ability || '—')}</dd>
          <dt>${esc(t('llm.experience'))}</dt><dd>${esc(l.profile?.experience || '—')}</dd>
          <dt>${esc(t('llm.preferences'))}</dt><dd>${esc(l.profile?.preferences || '—')}</dd>
          <dt>${esc(t('llm.development'))}</dt><dd>${esc(l.profile?.development || '—')}</dd>
        </dl>
        ${(l.profile?.uncertainties || []).length ? `<div class="tiny" style="color:var(--warn);margin-top:6px">${esc(t('llm.uncertainties'))}：${esc(l.profile.uncertainties.join('；'))}</div>` : ''}
      </div>

      <div class="card tight">
        <div style="font-weight:600;font-size:13px;margin-bottom:8px">3. ${esc(t('llm.performance'))}</div>
        ${perfRows}
      </div>

      <div class="card tight">
        <div style="font-weight:600;font-size:13px;margin-bottom:8px">4. ${esc(t('llm.diagnosis'))}</div>
        <div class="col" style="gap:8px">${diag}</div>
      </div>

      <div class="card tight">
        <div style="font-weight:600;font-size:13px;margin-bottom:8px">5. ${esc(t('llm.plan'))}</div>
        ${planTable(l.plan?.shortTerm, t('llm.shortTerm'))}
        ${planTable(l.plan?.midTerm, t('llm.midTerm'))}
        <div class="divider"></div>
        <div class="grid cols-2" style="gap:10px">
          <div>
            <div class="tiny muted-2">${esc(t('llm.processMetrics'))}</div>
            ${(l.tracking?.processMetrics || []).map((m) => `<div class="tiny">• ${esc(m)}</div>`).join('') || empty}
          </div>
          <div>
            <div class="tiny muted-2">${esc(t('llm.resultMetrics'))}</div>
            ${(l.tracking?.resultMetrics || []).map((m) => `<div class="tiny">• ${esc(m)}</div>`).join('') || empty}
          </div>
        </div>
        <div class="tiny muted-2" style="margin-top:8px">${esc(t('llm.reviews'))}：${esc((l.tracking?.reviews || []).join(' · ') || '—')}</div>
        ${l.tracking?.fallback ? `<div class="tiny" style="color:var(--warn);margin-top:4px">${esc(t('llm.fallback'))}：${esc(l.tracking.fallback)}</div>` : ''}
      </div>

      <div class="card tight" style="border-color:rgba(251,191,36,.4);background:rgba(251,191,36,.06)">
        <div class="tiny" style="color:var(--warn);line-height:1.8">${esc(l.humanReview || '')}</div>
      </div>
    </div>`;

  openModal({ title: t('dec.llmAnalysis'), body, wide: true });
}

/* ── 导出纯文本 ── */

function exportDecisionText(d) {
  const en = d.engine || {};
  const lines = [
    `${d.code}　${d.employeeName} · ${scopeLabel(d.decisionType)}`,
    `${d.department} · ${d.role || ''}`,
    `${fmt.datetime(d.createdAt)}　${d.createdBy}`,
    '',
    `${t('dec.finalResult')}：${verdictLabel(en)}（${en.confidence}%）`,
    `${t('dec.supportScore')} ${en.supportScore} / ${t('dec.opposeScore')} ${en.opposeScore} / ${t('dec.coverage', { n: en.coverage })}`,
    '',
    `${t('dec.evidence')}:`,
    ...(en.hits || []).map((x) => `  [${callLabel(x.call)}] ${x.ruleCode} v${x.version} ${hitTitle(x)}｜${hitExplanation(x)}`),
    '',
    `${t('dec.plan')}:`,
    ...(en.actionPlan || []).map((a, i) => `  ${i + 1}. ${a}`),
    '',
    ...((en.dataGaps || []).length
      ? [`${t('dec.dataGaps')}:`, ...en.dataGaps.map((g) => `  - [${g.severity}] ${bi(g, 'message')}（${bi(g, 'howToFix')}）`), '']
      : []),
    `${t('dec.reviewerName')}：${d.review?.reviewerName || '—'}（${decisionStatusLabel(d.status)}）`,
    d.final?.action ? `${t('dec.finalResult')}：${d.final.action}（${d.final.decidedBy} · ${fmt.datetime(d.final.decidedAt)}）` : '',
  ].filter(Boolean);
  const text = lines.join('\n');
  navigator.clipboard?.writeText(text).then(
    () => toast(t('dec.exportCopied')),
    () => {
      openModal({ title: t('dec.exportTitle'), body: `<pre class="block">${esc(text)}</pre>` });
    },
  );
}

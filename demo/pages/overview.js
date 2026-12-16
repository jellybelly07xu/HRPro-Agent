import { api, guard } from '../lib/api.js';
import {
  showLoadError,
  $, axisX, axisY, baseOption, CHART_COLORS, emptyState, esc, fmt, h, initChart, levelPill,
  pill, statusPill, toast,
} from '../lib/ui.js';
import { auditSummary, scopeLabel, t, unit } from '../lib/i18n.js';
import { takeOverview } from '../lib/cache.js';
import { kpiTone } from '../lib/policy.js';
import { guide } from '../lib/guide.js';
import { openOnboarding } from './onboarding.js';

const statCard = (label, value, unit, delta, tone = '', guideKey = '') => `
  <div class="card tight">
    <div class="stat">
      <span class="label">${esc(label)}${guideKey ? guide(guideKey) : ''}</span>
      <span class="value">${value}${unit ? `<small>${esc(unit)}</small>` : ''}</span>
      <span class="delta ${tone}">${delta ?? '&nbsp;'}</span>
    </div>
  </div>`;

export async function renderOverview(view, { navigate }) {
  const ov = takeOverview() || await guard(api.overview(), t('page.overview'));
  if (!ov) return showLoadError(view);
  const s = ov.stats;

  // 空库：不展示一堆 0，直接给「开始配置」入口
  if (!s.headcount && !s.rules) {
    view.innerHTML = `
      <div class="card mb">
        <div class="row" style="gap:18px;align-items:flex-start">
          <div class="avatar" style="width:64px;height:64px;flex:0 0 64px;font-size:22px">✦</div>
          <div style="flex:1;min-width:0">
            <h2 style="margin:0 0 6px;font-size:18px">${esc(t('empty.title'))}</h2>
            <div class="tiny muted" style="line-height:1.9">${esc(t('empty.desc'))}</div>
            <div class="row wrap" style="gap:8px;margin-top:16px">
              <button class="btn primary" id="ov-wizard">${esc(t('empty.runWizard'))}</button>
              <button class="btn" id="ov-template">${esc(t('empty.useTemplate'))}</button>
              <a class="btn ghost" href="#/employees">${esc(t('empty.importEmp'))}</a>
            </div>
            ${ov.needsSetup?.reviewers ? `<div class="tiny muted-2" style="margin-top:12px">· ${esc(t('empty.noReviewers'))}</div>` : ''}
          </div>
        </div>
      </div>
      <div class="grid cols-3">
        ${[
          ['1', t('ov.step1'), t('ov.step1d'), '#/rules'],
          ['2', t('ov.step2'), t('ov.step2d'), '#/employees'],
          ['3', t('ov.step3'), t('ov.step3d'), '#/kpi'],
        ].map(([n, title, desc, href]) => `
          <a href="${href}" class="card" style="text-decoration:none;color:inherit">
            <div class="score-dot" style="margin-bottom:10px">${n}</div>
            <div style="font-size:14px;font-weight:600">${esc(title)}</div>
            <div class="tiny muted-2" style="margin-top:4px">${esc(desc)}</div>
          </a>`).join('')}
      </div>
    `;
    $('#ov-wizard')?.addEventListener('click', () => openOnboarding({ navigate, refreshShell, rerender: () => renderOverview(view, { navigate }) }, null));
    $('#ov-template')?.addEventListener('click', async () => {
      const res = await guard(api.applyRuleTemplates([]), t('ob.applyTemplate'));
      if (res) {
        toast(t('ob.rulesApplied', { n: res.applied }));
        navigate('#/rules');
      }
    });
    return;
  }

  view.innerHTML = `
    ${s.headcount === 0 ? `
      <div class="card tight mb" style="border-color:rgba(251,191,36,.35);background:rgba(251,191,36,.06)">
        <div class="row between" style="gap:12px">
          <div class="row" style="gap:10px">
            <span class="score-dot" style="background:rgba(251,191,36,.18);color:var(--warn);border-color:rgba(251,191,36,.4)">!</span>
            <div>
              <div style="font-size:13px;font-weight:600">${esc(t('empty.noEmployees'))}</div>
              <div class="tiny muted-2">${esc(t('empty.desc'))}</div>
            </div>
          </div>
          <a class="btn sm primary" href="#/employees">${esc(t('empty.importEmp'))}</a>
        </div>
      </div>` : ''}

    <div class="grid cols-4 mb">
      ${statCard(t('ov.headcount'), fmt.num(s.headcount), unit(s.headcount, 'unit.person'), esc(t('ov.departmentsN', { n: s.departments })))}
      ${statCard(t('ov.activeRules'), fmt.num(s.activeRules), unit(s.activeRules, 'unit.rule'),
        s.drafts ? esc(t('ov.draftsPending', { n: s.drafts })) : esc(t('ov.allPublished')), s.drafts ? 'up' : '')}
      ${statCard(t('ov.passRate'), fmt.num(s.passRate, 1), '%', esc(t('ov.avgScore', { n: fmt.num(s.avgLast3, 1) })), '', 'kpi.passRate')}
      ${statCard(t('ov.pendingReview'), fmt.num(s.pendingReviews), unit(s.pendingReviews, 'unit.item'),
        s.highRisk ? esc(t('ov.highRiskN', { n: s.highRisk })) : esc(t('ov.noHighRisk')), s.pendingReviews ? 'down' : '', 'kpi.risk')}
    </div>

    <div class="grid split mb">
      <div class="card">
        <div class="card-head">
          <h3>${esc(t('ov.monthlyTrend'))}</h3>
          <span class="hint">${esc(t('ov.monthlyTrendHint'))}</span>
        </div>
        <div id="ov-trend" class="chart tall"></div>
      </div>
      <div class="card">
        <div class="card-head">
          <h3>${esc(t('ov.deptCompare'))}</h3>
          <span class="hint">${esc(t('ov.deptCompareHint'))}</span>
        </div>
        <div id="ov-dept" class="chart tall"></div>
      </div>
    </div>

    <div class="grid split-r mb">
      <div class="card">
        <div class="card-head">
          <h3>${esc(t('ov.distribution'))}</h3>
          <span class="hint">${esc(t('ov.distributionHint'))}</span>
        </div>
        <div id="ov-dist" class="chart"></div>
      </div>
      <div class="card flush">
        <div class="card-head" style="padding:16px 18px 10px;margin:0">
          <h3>${esc(t('ov.watch'))}</h3>
          <a class="btn sm ghost" href="#/kpi">${esc(t('ov.kpiHref'))}</a>
        </div>
        <div class="table-wrap" style="max-height:320px">
          ${ov.watchlist.length ? `
          <table>
            <thead><tr>
              <th>${esc(t('kpi.colEmployee'))}</th>
              <th>${esc(t('common.department'))}</th>
              <th class="right">${esc(t('kpi.colLast3'))}${guide('kpi.avg')}</th>
            </tr></thead>
            <tbody>
              ${ov.watchlist.slice(0, 8).map((w) => `
                <tr class="clickable" data-emp="${esc(w.id)}">
                  <td><strong>${esc(w.name)}</strong><div class="tiny muted-2">${esc(w.role || '')}</div></td>
                  <td>${esc(w.department)}</td>
                  <td class="right num">${fmt.num(w.last3Avg, 1)}</td>
                </tr>`).join('')}
            </tbody>
          </table>` : emptyState(t('ov.noWatch'))}
        </div>
      </div>
    </div>

    <div class="card flush mb">
      <div class="card-head" style="padding:16px 18px 10px;margin:0">
        <h3>${esc(t('ov.recentDecisions'))}</h3>
        <a class="btn sm ghost" href="#/decisions">${esc(t('common.viewAll'))}</a>
      </div>
      <div class="table-wrap">
        ${ov.recentDecisions.length ? `
        <table>
          <thead><tr>
            <th>${esc(t('common.code'))}</th>
            <th>${esc(t('common.name'))} / ${esc(t('common.detail'))}</th>
            <th>${esc(t('dec.verdict'))}</th>
            <th>${esc(t('common.status'))}</th>
            <th class="right">${esc(t('common.time'))}</th>
          </tr></thead>
          <tbody>
            ${ov.recentDecisions.map((d) => `
              <tr class="clickable" data-dec="${esc(d.id)}">
                <td class="mono tiny">${esc(d.code)}</td>
                <td><strong>${esc(d.employeeName)}</strong><div class="tiny muted-2">${esc(scopeLabel(d.decisionType) || d.decisionTypeLabel)}</div></td>
                <td>${levelPill(d.level)}</td>
                <td>${statusPill(d.status)}</td>
                <td class="right tiny muted-2">${esc(fmt.rel(d.createdAt))}</td>
              </tr>`).join('')}
          </tbody>
        </table>` : emptyState(t('ov.noDecisions'), `<button class="btn primary" id="go-decide">${esc(t('ov.goDecide'))}</button>`)}
      </div>
    </div>

    <div class="grid split-r">
      <div class="card">
        <div class="card-head"><h3>${esc(t('ov.recentAudit'))}</h3><a class="btn sm ghost" href="#/settings">${esc(t('ov.auditHref'))}</a></div>
        <div class="col" style="gap:8px">
          ${ov.recentAudit.length ? ov.recentAudit.map((a) => `
            <div class="row" style="gap:10px;align-items:flex-start">
              <span class="mono tiny muted-2" style="flex:0 0 62px">${esc((a.at || '').slice(11, 16))}</span>
              <span class="tiny" style="flex:1;min-width:0">${esc(auditSummary(a.summary))}</span>
              <span class="tag">${esc(a.actor)}</span>
            </div>`).join('') : `<div class="tiny muted-2">${esc(t('common.empty'))}</div>`}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>${esc(t('ov.config'))}</h3></div>
        <dl class="dl-grid">
          <dt>${esc(t('ov.configCompany'))}</dt><dd>${esc(ov.company)}</dd>
          <dt>${esc(t('ov.configRules'))}</dt><dd>${esc(t('ov.configRulesV', { n: s.rules, a: s.activeRules }))}</dd>
          <dt>${esc(t('ov.configKpi'))}</dt><dd>${esc(t('ov.configKpiV', { n: s.kpiCoverage, t: s.headcount }))}</dd>
          <dt>${esc(t('ov.configDecisions'))}</dt><dd>${esc(t('ov.configDecisionsV', { n: s.decisions, a: s.approved }))}</dd>
          <dt>${esc(t('ov.configLlm'))}</dt>
          <dd>${ov.llm.configured ? pill(t('ov.llmOn', { model: ov.llm.model }), 'good') : pill(t('ov.llmOff'), 'neutral')}</dd>
        </dl>
        <div class="divider"></div>
        <div class="row wrap" style="gap:8px">
          <button class="btn primary" id="quick-decide">${esc(t('ov.createDecision'))}</button>
          <a class="btn" href="#/employees">${esc(t('ov.importEmployees'))}</a>
          <a class="btn ghost" href="#/rules">${esc(t('ov.manageRules'))}</a>
        </div>
      </div>
    </div>
  `;

  // 趋势图
  const months = ov.monthlyTrend.map((m) => m.month);
  initChart($('#ov-trend'), baseOption({
    grid: { left: 46, right: 24, top: 34, bottom: 34 },
    legend: { right: 0, top: 0, textStyle: { color: CHART_COLORS.axis, fontSize: 11 }, itemWidth: 10, itemHeight: 10 },
    xAxis: axisX(months, { boundaryGap: false }),
    yAxis: [
      axisY({ max: (v) => Math.ceil(v.max / 10) * 10, min: (v) => Math.floor(v.min / 10) * 10 }),
      axisY({ max: 100, min: 0, splitLine: { show: false }, axisLabel: { formatter: '{value}%', color: CHART_COLORS.axis, fontSize: 10 } }),
    ],
    series: [
      {
        name: t('chart.companyAvg'),
        type: 'line', smooth: true, symbolSize: 7,
        data: ov.monthlyTrend.map((m) => m.avg),
        lineStyle: { width: 2.5, color: CHART_COLORS.accent },
        itemStyle: { color: CHART_COLORS.accent },
        areaStyle: {
          color: {
            type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(37,99,235,.24)' },
              { offset: 1, color: 'rgba(94,234,212,0)' },
            ],
          },
        },
        markLine: {
          silent: true, symbol: 'none',
          lineStyle: { color: 'rgba(217,119,6,.55)', type: 'dashed' },
          label: { formatter: `${t('common.target')} 100`, color: '#b45309', fontSize: 10, position: 'insideStartTop' },
          data: [{ yAxis: 100 }],
        },
      },
      {
        name: t('chart.passRate'),
        type: 'bar', yAxisIndex: 1, barWidth: 14,
        data: ov.monthlyTrend.map((m) => m.passRate),
        itemStyle: { color: 'rgba(37,99,235,.38)', borderRadius: [4, 4, 0, 0] },
      },
    ],
    tooltip: { trigger: 'axis', valueFormatter: (v) => (typeof v === 'number' ? fmt.num(v, 1) : v) },
  }));

  // 部门对比
  const depts = [...ov.departments].sort((a, b) => a.avg - b.avg);
  initChart($('#ov-dept'), baseOption({
    grid: { left: 88, right: 40, top: 16, bottom: 20 },
    xAxis: axisY({ max: (v) => Math.ceil(v.max / 5) * 5, splitLine: { lineStyle: { color: CHART_COLORS.grid, type: 'dashed' } } }),
    yAxis: axisX(depts.map((d) => d.name), { axisLabel: { color: CHART_COLORS.axis, fontSize: 11 } }),
    series: [{
      type: 'bar', barWidth: 13,
      data: depts.map((d) => ({
        value: d.avg,
        itemStyle: {
          borderRadius: [0, 6, 6, 0],
          color: kpiTone(d.avg) === 'var(--good)'
            ? { type: 'linear', x: 0, y: 0, x2: 1, y2: 0, colorStops: [{ offset: 0, color: 'rgba(22,163,74,.25)' }, { offset: 1, color: CHART_COLORS.good }] }
            : { type: 'linear', x: 0, y: 0, x2: 1, y2: 0, colorStops: [{ offset: 0, color: 'rgba(217,119,6,.25)' }, { offset: 1, color: CHART_COLORS.warn }] },
        },
      })),
      label: { show: true, position: 'right', color: CHART_COLORS.text, fontSize: 11, formatter: (p) => fmt.num(p.value, 1) },
    }],
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (ps) => {
        const d = depts[ps[0].dataIndex];
        return `<strong>${esc(d.name)}</strong><br/>${t('chart.headcount')}: ${d.count} · ${t('kpi.colLast3')}: ${fmt.num(d.avg, 1)}<br/>${t('chart.passRate')}: ${fmt.num(d.passRate, 1)}%<br/>${t('kpi.colRisk')}: ${d.highRisk}`;
      },
    },
  }));

  // 分布
  initChart($('#ov-dist'), baseOption({
    grid: { left: 38, right: 16, top: 16, bottom: 30 },
    xAxis: axisX(ov.distribution.map((d) => d.label)),
    yAxis: axisY({ minInterval: 1 }),
    series: [{
      type: 'bar', barWidth: '52%', data: ov.distribution.map((d, i) => ({
        value: d.count,
        itemStyle: {
          borderRadius: [6, 6, 0, 0],
          color: ['#ef4444', '#f59e0b', '#3b82f6', '#22c55e', '#1d4ed8'][i],
        },
      })),
      label: { show: true, position: 'top', color: CHART_COLORS.axis, fontSize: 11 },
    }],
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
  }));

  view.querySelectorAll('[data-emp]').forEach((tr) => {
    tr.addEventListener('click', () => navigate(`#/employees?id=${encodeURIComponent(tr.dataset.emp)}`));
  });
  view.querySelectorAll('[data-dec]').forEach((tr) => {
    tr.addEventListener('click', () => navigate(`#/decisions?id=${encodeURIComponent(tr.dataset.dec)}`));
  });
  const openDecision = () => navigate('#/decisions?new=1');
  $('#quick-decide')?.addEventListener('click', openDecision);
  $('#go-decide')?.addEventListener('click', openDecision);
}

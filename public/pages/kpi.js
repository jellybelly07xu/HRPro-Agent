import { api, guard } from '../lib/api.js';
import {
  showLoadError,
  $, axisX, axisY, baseOption, CHART_COLORS, emptyState, esc, fmt, initChart, pill,
  riskPill, trendPill,
} from '../lib/ui.js';
import { isEN, t, unit } from '../lib/i18n.js';
import { getPolicy, kpiTone, riskLevel } from '../lib/policy.js';
import { guide } from '../lib/guide.js';
import { openKpiModal } from './decisions.js';

let dept = '';

export async function renderKpi(view, ctx) {
  const data = await guard(api.kpi(), t('page.kpi'));
  if (!data) return showLoadError(view);

  if (!data.employees.length) {
    view.innerHTML = `<div class="card">${emptyState(t('kpi.emptyState'),
      `<a class="btn primary" href="#/employees">${esc(t('kpi.goImport'))}</a>`)}</div>`;
    return;
  }

  const list = dept ? data.employees.filter((e) => e.department === dept) : data.employees;
  const sorted = [...list].sort((a, b) => b.last3Avg - a.last3Avg);
  const avg = list.reduce((a, b) => a + b.last3Avg, 0) / Math.max(1, list.length);
  const passCount = list.filter((e) => e.last3Avg >= data.target).length;
  const risky = list.filter((e) => riskLevel(e.departureRisk) === 'high');
  const passRate = (passCount / Math.max(1, list.length)) * 100;

  view.innerHTML = `
    <div class="toolbar">
      <button class="btn sm ${dept ? 'ghost' : 'primary'}" data-dept="">${esc(t('kpi.allN', { n: data.employees.length }))}</button>
      ${data.departments.map((d) => `<button class="btn sm ${dept === d.name ? 'primary' : 'ghost'}" data-dept="${esc(d.name)}">${esc(d.name)}（${d.count}）</button>`).join('')}
      <div class="spacer"></div>
      <span class="tiny muted-2">${esc(t('kpi.scopeHint', { target: data.target, months: data.stats.months }))}</span>
    </div>

    <div class="grid cols-4 mb">
      ${[
        [t('kpi.rangeHeadcount'), fmt.num(list.length), unit(list.length, 'unit.person'), t('kpi.coverageN', { n: data.stats.kpiCoverage }), ''],
        [t('kpi.avg3'), fmt.num(avg, 1), t('common.score'), avg >= data.target ? t('kpi.avg3Hint') : t('kpi.avg3HintLow'), 'kpi.avg'],
        [t('kpi.passCount'), `${passCount}/${list.length}`, '', t('kpi.passRateN', { n: fmt.num(passRate, 1) }), 'kpi.passRate'],
        [t('kpi.highRisk'), fmt.num(risky.length), unit(risky.length, 'unit.person'), risky.length ? t('kpi.highRiskHint') : t('ov.noHighRisk'), 'kpi.risk'],
      ].map(([l, v, u, d, gk]) => `
        <div class="card tight"><div class="stat">
          <span class="label">${esc(l)}${gk ? guide(gk) : ''}</span><span class="value">${v}${u ? `<small>${esc(u)}</small>` : ''}</span>
          <span class="delta">${esc(d)}</span>
        </div></div>`).join('')}
    </div>

    <div class="grid split mb">
      <div class="card">
        <div class="card-head"><h3>${esc(t('kpi.trend'))}${kpiRuleTip()}</h3><span class="hint">${esc(t('kpi.trendHint'))}</span></div>
        <div id="kpi-trend" class="chart tall"></div>
      </div>
      <div class="card">
        <div class="card-head"><h3>${esc(t('kpi.distribution'))}${guide('kpi.distribution')}</h3><span class="hint">${esc(t('kpi.distributionHint'))}</span></div>
        <div id="kpi-dist" class="chart tall"></div>
      </div>
    </div>

    <div class="grid split-r mb">
      <div class="card">
        <div class="card-head"><h3>${esc(t('kpi.deptPass'))}</h3><span class="hint">${esc(t('kpi.deptPassHint'))}</span></div>
        <div id="kpi-dept" class="chart" style="height:${Math.max(240, Math.min(480, data.departments.length * 46))}px"></div>
      </div>
      <div class="card">
        <div class="card-head"><h3>${esc(t('kpi.rank'))}</h3><span class="hint">${esc(t('kpi.rankHint'))}</span></div>
        <div id="kpi-rank" class="chart" style="height:${Math.max(260, Math.min(480, sorted.length * 22))}px"></div>
      </div>
    </div>

    <div class="card flush">
      <div class="card-head" style="padding:16px 18px 10px;margin:0">
        <h3>${esc(t('kpi.table'))}</h3>
        <span class="hint">${esc(t('kpi.riskLegend'))}</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>${esc(t('kpi.colNo'))}</th>
            <th>${esc(t('kpi.colEmployee'))}</th>
            <th>${esc(t('kpi.colDeptRole'))}</th>
            <th class="right">${esc(t('kpi.colLast3'))}${guide('kpi.avg')}</th>
            <th class="right">${esc(t('kpi.colLatest'))}</th>
            <th>${esc(t('kpi.colTrend'))}${guide('kpi.trend')}</th>
            <th class="right">${esc(t('kpi.colAttendance'))}${guide('kpi.attendance')}</th>
            <th class="right">${esc(t('kpi.colStreak'))}${guide('kpi.streak')}</th>
            <th>${esc(t('kpi.colRisk'))}${guide('kpi.risk')}</th>
            <th>${esc(t('kpi.colTags'))}${guide('kpi.tag')}</th>
            <th class="right">${esc(t('kpi.colOps'))}</th>
          </tr></thead>
          <tbody>
            ${sorted.map((e, i) => `
              <tr>
                <td class="mono tiny muted-2">${i + 1}</td>
                <td><strong>${esc(e.name)}</strong><div class="tiny muted-2 mono">${esc(e.employeeNo || '')}</div></td>
                <td>${esc(e.department)}<div class="tiny muted-2">${esc(e.role || '')}</div></td>
                <td class="right num" style="font-weight:600;color:${e.last3Avg >= data.target ? 'var(--good)' : e.last3Avg >= data.target - 10 ? 'var(--warn)' : 'var(--bad)'}">${fmt.num(e.last3Avg, 1)}</td>
                <td class="right num">${fmt.num(e.latest, 1)}</td>
                <td>${trendPill(e.trend, e.trendDelta)}</td>
                <td class="right num">${fmt.pct(e.attendanceRate)}</td>
                <td class="right num" style="color:${e.consecutiveBelow >= 2 ? 'var(--bad)' : 'var(--muted)'}">${esc(t('kpi.monthsN', { n: e.consecutiveBelow }))}</td>
                <td>${riskPill(e.departureRisk)}</td>
                <td class="tiny">${(e.tags || []).slice(0, 2).map((tag) => `<span class="tag">${esc(localTag(tag.label))}</span>`).join(' ')}</td>
                <td class="right nowrap">
                  <button class="btn sm ghost" data-view="${esc(e.id)}">${esc(t('common.viewProfile'))}</button>
                  <button class="btn sm ghost" data-kpi="${esc(e.id)}">${esc(t('emp.entryKpi'))}</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  /* 月度趋势 */
  const mt = data.monthlyTrend;
  initChart($('#kpi-trend'), baseOption({
    grid: { left: 46, right: 46, top: 36, bottom: 34 },
    legend: { top: 0, right: 0, textStyle: { color: CHART_COLORS.axis, fontSize: 11 }, itemWidth: 10, itemHeight: 8 },
    xAxis: axisX(mt.map((m) => m.month), { boundaryGap: false }),
    yAxis: [
      axisY({ min: (v) => Math.floor((v.min - 5) / 5) * 5, max: (v) => Math.ceil((v.max + 5) / 5) * 5 }),
      axisY({ max: 100, splitLine: { show: false }, axisLabel: { formatter: '{value}%', fontSize: 10 } }),
    ],
    series: [
      {
        name: t('chart.companyAvg'), type: 'line', smooth: true, symbolSize: 6,
        data: mt.map((m) => m.avg),
        lineStyle: { width: 2.6, color: CHART_COLORS.accent }, itemStyle: { color: CHART_COLORS.accent },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(37,99,235,.24)' }, { offset: 1, color: 'rgba(94,234,212,0)' }] } },
        markLine: { silent: true, symbol: 'none', lineStyle: { color: 'rgba(217,119,6,.55)', type: 'dashed' }, label: { formatter: t('common.target'), fontSize: 10, color: '#b45309', position: 'insideStartTop' }, data: [{ yAxis: data.target }] },
      },
      {
        name: t('chart.passRate'), type: 'line', yAxisIndex: 1, smooth: true, symbolSize: 4,
        data: mt.map((m) => m.passRate),
        lineStyle: { width: 1.6, color: CHART_COLORS.violet, type: 'dashed' }, itemStyle: { color: CHART_COLORS.violet },
      },
    ],
    tooltip: { trigger: 'axis', valueFormatter: (v) => fmt.num(v, 1) },
  }));

  /* 分布 */
  initChart($('#kpi-dist'), baseOption({
    grid: { left: 40, right: 20, top: 20, bottom: 32 },
    xAxis: axisX(data.distribution.map((d) => d.label)),
    yAxis: axisY({ minInterval: 1 }),
    series: [{
      type: 'bar', barWidth: '50%',
      data: data.distribution.map((d, i) => ({ value: d.count, itemStyle: { borderRadius: [6, 6, 0, 0], color: ['#ef4444', '#f59e0b', '#3b82f6', '#22c55e', '#1d4ed8'][i] } })),
      label: { show: true, position: 'top', color: CHART_COLORS.axis, fontSize: 11 },
    }],
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
  }));

  /* 部门达标率 */
  const depts = [...data.departments].sort((a, b) => a.passRate - b.passRate);
  initChart($('#kpi-dept'), baseOption({
    grid: { left: 86, right: 56, top: 14, bottom: 18 },
    xAxis: axisY({ max: 100, axisLabel: { formatter: '{value}%', fontSize: 10 } }),
    yAxis: axisX(depts.map((d) => d.name)),
    series: [{
      type: 'bar', barWidth: 13,
      data: depts.map((d) => ({
        value: d.passRate,
        itemStyle: {
          borderRadius: [0, 6, 6, 0],
          color: d.passRate >= 70 ? CHART_COLORS.good : d.passRate >= 50 ? CHART_COLORS.warn : CHART_COLORS.bad,
        },
      })),
      label: { show: true, position: 'right', color: CHART_COLORS.axis, fontSize: 11, formatter: '{c}%' },
    }],
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (ps) => {
        const d = depts[ps[0].dataIndex];
        return `<strong>${esc(d.name)}</strong><br/>${t('chart.headcount')} ${d.count} · ${t('chart.passRate')} ${d.passRate}%<br/>${t('kpi.avg3')} ${d.avg} · ${t('kpi.colRisk')} ${d.highRisk}`;
      },
    },
  }));

  /* 排名 */
  const rankData = [...sorted].reverse();
  initChart($('#kpi-rank'), baseOption({
    grid: { left: 78, right: 56, top: 10, bottom: 16 },
    xAxis: axisY({ min: (v) => Math.floor((v.min - 5) / 5) * 5 }),
    yAxis: axisX(rankData.map((e) => e.name), { axisLabel: { fontSize: 10, color: CHART_COLORS.axis } }),
    series: [{
      type: 'bar', barWidth: 11,
      data: rankData.map((e) => ({
        value: e.last3Avg,
        itemStyle: {
          borderRadius: [0, 5, 5, 0],
          color: e.last3Avg >= data.target + 5 ? CHART_COLORS.accent
            : e.last3Avg >= data.target ? CHART_COLORS.good
              : e.last3Avg >= data.target - 10 ? CHART_COLORS.warn : CHART_COLORS.bad,
          opacity: 0.9,
        },
      })),
      label: { show: true, position: 'right', fontSize: 10, color: CHART_COLORS.axis, formatter: (p) => fmt.num(p.value, 1) },
      markLine: {
        silent: true, symbol: 'none',
        lineStyle: { color: 'rgba(217,119,6,.5)', type: 'dashed' },
        label: { show: false },
        data: [{ xAxis: data.target }],
      },
    }],
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (ps) => {
        const e = rankData[ps[0].dataIndex];
        return `<strong>${esc(e.name)}</strong> · ${esc(e.department)}<br/>${t('kpi.colLast3')} ${e.last3Avg} · ${t('kpi.colLatest')} ${e.latest ?? '—'}<br/>${t('kpi.colStreak')} ${e.consecutiveBelow} · ${t('kpi.colRisk')} ${e.departureRisk}`;
      },
    },
  }));

  view.querySelectorAll('[data-dept]').forEach((btn) => {
    btn.addEventListener('click', () => {
      dept = btn.dataset.dept;
      renderKpi(view, ctx);
    });
  });
  view.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.navigate(`#/employees?id=${encodeURIComponent(btn.dataset.view)}`));
  });
  view.querySelectorAll('[data-kpi]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const emp = data.employees.find((x) => x.id === btn.dataset.kpi);
      openKpiModal({ id: emp.id, name: emp.name, employeeNo: emp.employeeNo }, () => renderKpi(view, ctx));
    });
  });
}

/** KPI 评分规则：内容来自服务端政策，悬停问号显示 */
function kpiRuleTip() {
  const items = getPolicy().kpiScoring || [];
  if (!items.length) return '';
  return `<span class="info-tip" tabindex="0" role="button" aria-label="${esc(t('kpi.ruleTitle'))}">?<span class="tip">
    <div class="tip-title">${esc(t('kpi.ruleTitle'))}</div>
    <ul>${items.map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul>
  </span></span>`;
}

function localTag(label) {
  if (!isEN()) return label;
  const map = {
    绩效标杆: 'Top performer',
    达标稳定: 'On target',
    绩效待改进: 'Needs improvement',
    连续不达标: 'Below target streak',
    上升势头: 'Upward',
    下滑趋势: 'Downward',
    出勤异常: 'Attendance flag',
    高离职风险: 'High risk',
    晋升候选: 'Promotion candidate',
  };
  return map[label] || label;
}

import { api, guard } from '../lib/api.js';
import {
  showLoadError,
  $, $$, axisX, axisY, baseOption, CHART_COLORS, confirmModal, emptyState, esc, fmt, h, initChart,
  levelPill, openModal, pill, riskPill, statusPill, toast, TONE, trendPill,
} from '../lib/ui.js';
import { employmentLabel, isEN, scopeLabel, statusLabel, t } from '../lib/i18n.js';
import { getPolicy, kpiTone } from '../lib/policy.js';
import { guide } from '../lib/guide.js';
import { openDecisionModal, openKpiModal } from './decisions.js';
import { openImportModal } from './import.js';

let cache = { items: [], departments: [], selected: null };

export async function renderEmployees(view, ctx) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const wanted = params.get('id');

  const data = await guard(api.employees(), t('page.employees'));
  if (!data) return showLoadError(view);
  cache.items = data.items;
  cache.departments = data.departments;

  if (!cache.items.length) {
    view.innerHTML = `<div class="card">${emptyState(
      t('emp.emptyAll'),
      `<button class="btn primary" id="empty-import">${esc(t('emp.emptyImport'))}</button>`,
    )}</div>`;
    $('#empty-import')?.addEventListener('click', () => openImportModal(ctx, () => ctx.navigate('#/employees')));
    return;
  }

  const selectedId = wanted || cache.selected || cache.items[0].id;
  cache.selected = selectedId;

  view.innerHTML = `
    <div class="toolbar">
      <input type="search" id="emp-q" placeholder="${esc(t('emp.searchPh'))}" />
      <select id="emp-dept">
        <option value="">${esc(t('common.allDepartments'))}</option>
        ${cache.departments.map((d) => `<option value="${esc(d.name)}">${esc(d.name)}（${d.count}）</option>`).join('')}
      </select>
      <select id="emp-status">
        <option value="">${esc(t('common.allStatus'))}</option>
        <option value="active">${esc(t('status.active'))}</option>
        <option value="leave">${esc(t('status.leave'))}</option>
        <option value="resigned">${esc(t('status.resigned'))}</option>
      </select>
      <div class="spacer"></div>
      <button class="btn ghost" id="emp-export">${esc(t('emp.exportCsv'))}</button>
      <button class="btn" id="emp-add">${esc(t('emp.add'))}</button>
      <button class="btn primary" id="emp-import">${esc(t('emp.import'))}</button>
    </div>

    <div class="split-list">
      <div class="card flush" style="align-self:start">
        <div class="card-head" style="padding:14px 16px 8px;margin:0">
          <h3>${esc(t('emp.list'))}</h3>
          <span class="hint" id="emp-count">${esc(t('emp.countN', { n: cache.items.length }))}</span>
        </div>
        <div id="emp-list" style="max-height:calc(100vh - 250px);overflow:auto;padding:6px 8px 12px"></div>
      </div>
      <div id="emp-detail"></div>
    </div>
  `;

  const drawList = () => {
    const q = ($('#emp-q').value || '').trim().toLowerCase();
    const dept = $('#emp-dept').value;
    const status = $('#emp-status').value;
    const list = cache.items.filter((e) => {
      if (dept && e.department !== dept) return false;
      if (status && e.status !== status) return false;
      if (!q) return true;
      return [e.name, e.employeeNo, e.department, e.role, e.level, ...(e.tags || [])]
        .filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
    });
    $('#emp-count').textContent = t('emp.countN', { n: list.length });
    const box = $('#emp-list');
    if (!list.length) {
      box.innerHTML = emptyState(t('emp.noMatch'));
      return;
    }
    box.innerHTML = list.map((e) => {
      const p = e.profile || {};
      const tr = p.trend || 'unknown';
      return `
        <div class="list-item ${e.id === cache.selected ? 'active' : ''}" data-id="${esc(e.id)}">
          <div style="min-width:0">
            <div class="name">${esc(e.name)} <span class="tiny muted-2">${esc(e.employeeNo || '')}</span></div>
            <div class="meta">${esc(e.department)} · ${esc(e.role || '')}</div>
          </div>
          <div class="col" style="align-items:flex-end;gap:2px">
            <span class="num" style="font-size:14px;font-weight:700;color:${p.dataPoints ? kpiTone(p.last3Avg) : 'var(--muted-2)'}">${p.dataPoints ? fmt.num(p.last3Avg, 1) : '—'}</span>
            <span class="tiny" style="color:${tr === 'up' ? 'var(--good)' : tr === 'down' ? 'var(--bad)' : 'var(--muted-2)'}">${tr === 'up' ? '↗' : tr === 'down' ? '↘' : tr === 'flat' ? '→' : '·'} ${esc(t(`trend.${tr}`))}</span>
          </div>
        </div>`;
    }).join('');
    $$('.list-item', box).forEach((el) => {
      el.addEventListener('click', () => {
        cache.selected = el.dataset.id;
        drawList();
        drawDetail(el.dataset.id);
      });
    });
  };

  const drawDetail = async (id) => {
    const box = $('#emp-detail');
    box.innerHTML = `<div class="card"><div class="empty">${esc(t('emp.loadingProfile'))}</div></div>`;
    const [detail, radar] = await Promise.all([
      guard(api.employee(id), t('page.employees')),
      guard(api.employeeRadar(id), t('page.employees')),
    ]);
    if (!detail) return showLoadError(box);
    const e = detail.employee;
    const p = detail.profile;
    const isActive = e.status === 'active';

    box.innerHTML = `
      <div class="card mb">
        <div class="profile-head">
          <div class="avatar">${esc(e.name.slice(0, 1))}</div>
          <div style="flex:1;min-width:0">
            <div class="row" style="gap:10px">
              <strong style="font-size:17px">${esc(e.name)}</strong>
              <span class="mono tiny muted-2">${esc(e.employeeNo || '')}</span>
              ${pill(statusLabel(e.status), isActive ? 'good' : 'neutral', true)}
              ${pill(employmentLabel(e.employmentType), 'neutral')}
            </div>
            <div class="tiny muted" style="margin-top:2px">
              ${esc(e.department)} · ${esc(e.role || '')} · ${esc(e.level || '—')} · ${esc(t('common.tenure'))} ${p.tenureMonths} ${esc(t('common.months'))} · ${esc(t('form.manager'))}: ${esc(e.manager || '—')}
            </div>
          </div>
          <div class="row" style="gap:8px">
            <button class="btn sm" id="emp-kpi">${esc(t('emp.entryKpi'))}</button>
            <button class="btn sm" id="emp-edit">${esc(t('emp.editProfile'))}</button>
            <button class="btn sm primary" id="emp-decide">${esc(t('emp.createDecision'))}</button>
          </div>
        </div>
        <div class="row wrap" style="gap:6px;margin-top:12px">
          ${p.tags.length ? p.tags.map((tg) => pill(localTagLabel(tg.label), TONE[tg.tone] || 'neutral')).join('') : `<span class="tiny muted-2">${esc(t('emp.noTags'))}</span>`}
        </div>
        <div class="grid cols-4 mt" style="gap:10px">
          <div class="metric"><span class="label">${esc(t('emp.last3'))}${guide('kpi.avg')}</span><span class="value" style="color:${p.dataPoints ? kpiTone(p.last3Avg) : 'var(--muted-2)'}">${p.dataPoints ? fmt.num(p.last3Avg, 1) : '—'}</span></div>
          <div class="metric"><span class="label">${esc(t('emp.latest'))}</span><span class="value">${p.latest === null ? '—' : fmt.num(p.latest, 1)}</span></div>
          <div class="metric"><span class="label">${esc(t('emp.trendDelta'))}${guide('kpi.trend')}</span><span class="value" style="font-size:14px">${trendPill(p.trend, p.trendDelta)}</span></div>
          <div class="metric"><span class="label">${esc(t('emp.attrition'))}${guide('kpi.risk')}</span><span class="value" style="font-size:14px">${riskPill(p.departureRisk)}</span></div>
        </div>
      </div>

      <div class="grid cols-2 mb" style="gap:16px">
        <div class="card">
          <div class="card-head">
            <h3>${esc(t('emp.radar'))}${radarTip(p.radar)}</h3>
            <span class="hint">${esc(t('emp.radarHint'))}</span>
          </div>
          <div id="emp-radar" class="chart"></div>
          <div class="row wrap" style="gap:6px;margin-top:8px">
            ${p.radar.map((r) => `<span class="tag">${esc(radarLabel(r))} ${fmt.num(r.value, 0)}</span>`).join('')}
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h3>${esc(t('emp.trajectory'))}</h3><span class="hint">${esc(t('emp.monthsN', { n: p.dataPoints }))}</span></div>
          <div id="emp-kpi-chart" class="chart"></div>
        </div>
      </div>

      <div class="grid split mb">
        <div class="card flush">
          <div class="card-head" style="padding:16px 18px 10px;margin:0"><h3>${esc(t('emp.kpiDetail'))}</h3>
            <span class="hint">${esc(t('emp.deptRank', { a: detail.rank.inDepartment, b: detail.rank.departmentSize }))}</span>
          </div>
          <div class="table-wrap" style="max-height:300px">
            ${detail.kpiRows.length ? `
            <table>
              <thead><tr>
                <th>${esc(t('common.month'))}</th>
                <th class="right">KPI</th>
                <th class="right">${esc(t('common.target'))}</th>
                <th>${esc(t('emp.rating'))}</th>
                <th class="right">${esc(t('emp.issuance'))}</th>
                <th class="right">${esc(t('emp.late'))}</th>
                <th class="right">${esc(t('emp.absence'))}</th>
                <th>${esc(t('emp.note'))}</th>
              </tr></thead>
              <tbody>
                ${[...detail.kpiRows].reverse().map((r) => `
                  <tr>
                    <td class="mono">${esc(r.month)}</td>
                    <td class="right num" style="font-weight:600;color:${kpiTone(r.score)}">${fmt.num(r.score, 1)}</td>
                    <td class="right num muted">${fmt.num(r.target, 0)}</td>
                    <td>${esc(r.rating || '—')}</td>
                    <td class="right num">${fmt.num(r.attendance, 0)}/${fmt.num(r.workdays, 0)}</td>
                    <td class="right num">${fmt.num(r.late, 0)}</td>
                    <td class="right num">${fmt.num(r.absence, 0)}</td>
                    <td class="tiny muted-2">${esc(r.note || '')}</td>
                  </tr>`).join('')}
              </tbody>
            </table>` : emptyState(t('emp.noKpi'), `<button class="btn sm" id="emp-kpi-2">${esc(t('emp.addOne'))}</button>`)}
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h3>${esc(t('emp.archive'))}</h3></div>
          <dl class="dl-grid">
            <dt>${esc(t('emp.hireDate'))}</dt><dd>${esc(fmt.date(e.hireDate))}</dd>
            <dt>${esc(t('emp.tenure'))}</dt><dd>${p.tenureMonths} ${esc(t('common.months'))}</dd>
            <dt>${esc(t('emp.weighted'))}${guide('kpi.radar')}</dt><dd><strong class="num">${fmt.num(p.weightedScore, 1)}</strong> <span class="tiny muted-2">/ ${esc(t('kpi.maxScore'))}</span></dd>
            <dt>${esc(t('emp.salary'))}</dt><dd>${fmt.money(e.currentSalary)} <span class="tiny muted-2">${esc(t('emp.salaryPct', { n: fmt.num(e.salaryPercentile, 0) }))}</span></dd>
            <dt>${esc(t('emp.attendance'))}${guide('kpi.attendance')}</dt><dd>${esc(t('emp.attendanceDetail', { p: fmt.pct(p.attendanceRate), l: p.lateTotal, a: p.absenceTotal }))}</dd>
            <dt>${esc(t('emp.stability'))}${guide('kpi.stability')}</dt><dd>${esc(t('emp.stabilityDetail', { s: fmt.num(p.stability, 1), m: fmt.num(Math.min(...p.series.map((s) => s.score)), 1) }))}</dd>
            <dt>${esc(t('emp.streakLow'))}${guide('kpi.streak')}</dt><dd>${p.consecutiveBelow} ${esc(t('common.months'))}</dd>
            <dt>${esc(t('emp.pipDiscipline'))}</dt><dd>${e.activePip ? pill(t('emp.pipActive'), 'warn') : esc(t('emp.noPip'))} ${e.disciplineRecord ? pill(t('emp.discipline'), 'bad') : ''}</dd>
            <dt>${esc(t('emp.contact'))}</dt><dd class="tiny">${esc(e.email || '—')}<br/>${esc(e.phone || '—')}</dd>
          </dl>
          <div class="divider"></div>
          <div class="tiny muted-2">${esc(t('emp.riskParts'))}${guide('kpi.risk')}:</div>
          <div class="col" style="gap:4px;margin-top:6px">
            ${p.riskParts.length ? p.riskParts.map((r) => `<div class="row between tiny"><span>${esc(localRiskPart(r))}</span><span class="mono" style="color:${r.points > 0 ? 'var(--bad)' : 'var(--good)'}">${r.points > 0 ? '+' : ''}${r.points}</span></div>`).join('') : `<div class="tiny muted-2">${esc(t('iv.noRisk'))}</div>`}
          </div>
        </div>
      </div>

      <div class="card flush">
        <div class="card-head" style="padding:16px 18px 10px;margin:0"><h3>${esc(t('emp.decisionHistory'))}</h3></div>
        ${detail.decisions.length ? `
        <table>
          <thead><tr>
            <th>${esc(t('common.code'))}</th>
            <th>${esc(t('dec.decisionType'))}</th>
            <th>${esc(t('dec.verdict'))}</th>
            <th>${esc(t('common.status'))}</th>
            <th class="right">${esc(t('common.time'))}</th>
          </tr></thead>
          <tbody>
            ${detail.decisions.map((d) => `
              <tr class="clickable" data-dec="${esc(d.id)}">
                <td class="mono tiny">${esc(d.code)}</td>
                <td>${esc(scopeLabel(d.decisionType) || d.decisionTypeLabel)}</td>
                <td>${levelPill(d.level)}</td>
                <td>${statusPill(d.status)}</td>
                <td class="right tiny muted-2">${esc(fmt.datetime(d.createdAt))}</td>
              </tr>`).join('')}
          </tbody>
        </table>` : emptyState(t('emp.noDecision'))}
      </div>
    `;

    // 雷达
    if (radar) {
      initChart($('#emp-radar'), baseOption({
        grid: undefined,
        radar: {
          indicator: radar.dimensions.map((d) => ({ name: radarLabel(d), max: 120 })),
          radius: '66%',
          center: ['50%', '54%'],
          splitNumber: 4,
          axisName: { color: CHART_COLORS.axis, fontSize: 11 },
          splitLine: { lineStyle: { color: CHART_COLORS.grid } },
          splitArea: { areaStyle: { color: ['rgba(37,99,235,.05)', 'rgba(37,99,235,.02)'] } },
          axisLine: { lineStyle: { color: CHART_COLORS.grid } },
        },
        legend: { bottom: 0, textStyle: { color: CHART_COLORS.axis, fontSize: 11 }, itemWidth: 10, itemHeight: 8 },
        series: [{
          type: 'radar',
          data: [
            { value: radar.self, name: e.name, lineStyle: { color: CHART_COLORS.accent, width: 2 }, itemStyle: { color: CHART_COLORS.accent }, areaStyle: { color: 'rgba(37,99,235,.18)' } },
            { value: radar.department, name: isEN() ? 'Department avg' : '部门均值', lineStyle: { color: CHART_COLORS.accent2, width: 1.5, type: 'dashed' }, itemStyle: { color: CHART_COLORS.accent2 }, areaStyle: { color: 'rgba(37,99,235,.08)' } },
            { value: radar.company, name: isEN() ? 'Company avg' : '公司均值', lineStyle: { color: CHART_COLORS.violet, width: 1.5, type: 'dotted' }, itemStyle: { color: CHART_COLORS.violet } },
          ],
        }],
      }));
    }

    // 月度轨迹
    initChart($('#emp-kpi-chart'), baseOption({
      grid: { left: 40, right: 34, top: 30, bottom: 26 },
      legend: { top: 0, right: 0, textStyle: { color: CHART_COLORS.axis, fontSize: 11 }, itemWidth: 10, itemHeight: 8 },
      xAxis: axisX(p.series.map((s) => s.month), { boundaryGap: false }),
      yAxis: [
        axisY({ min: (v) => Math.floor((v.min - 4) / 5) * 5, max: (v) => Math.ceil((v.max + 4) / 5) * 5 }),
        axisY({ max: 100, splitLine: { show: false }, axisLabel: { formatter: '{value}%', fontSize: 10 } }),
      ],
      series: [
        {
          name: 'KPI', type: 'line', smooth: true, symbolSize: 6,
          data: p.series.map((s) => s.score),
          lineStyle: { width: 2.4, color: CHART_COLORS.accent }, itemStyle: { color: CHART_COLORS.accent },
          areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(37,99,235,.22)' }, { offset: 1, color: 'rgba(94,234,212,0)' }] } },
          markLine: { silent: true, symbol: 'none', lineStyle: { color: 'rgba(217,119,6,.55)', type: 'dashed' }, label: { formatter: t('common.target'), fontSize: 10, color: '#b45309', position: 'insideStartTop' }, data: [{ yAxis: 100 }] },
        },
        {
          name: t('emp.attendance'), type: 'line', yAxisIndex: 1, smooth: true, symbolSize: 4,
          data: p.series.map((s) => s.attendance),
          lineStyle: { width: 1.4, color: 'rgba(124,58,237,.7)', type: 'dashed' }, itemStyle: { color: CHART_COLORS.violet },
        },
      ],
      tooltip: { trigger: 'axis', valueFormatter: (v) => fmt.num(v, 1) },
    }));

    $('#emp-edit')?.addEventListener('click', () => openEmployeeForm(e, () => ctx.navigate(`#/employees?id=${e.id}`)));
    $('#emp-kpi')?.addEventListener('click', () => openKpiModal(e, () => ctx.navigate(`#/employees?id=${e.id}`)));
    $('#emp-kpi-2')?.addEventListener('click', () => openKpiModal(e, () => ctx.navigate(`#/employees?id=${e.id}`)));
    $('#emp-decide')?.addEventListener('click', () => openDecisionModal({ employeeId: e.id, onDone: () => ctx.navigate('#/decisions') }));
    box.querySelectorAll('[data-dec]').forEach((tr) => {
      tr.addEventListener('click', () => ctx.navigate(`#/decisions?id=${encodeURIComponent(tr.dataset.dec)}`));
    });
  };

  drawList();
  drawDetail(selectedId);

  let timer;
  $('#emp-q').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(drawList, 160);
  });
  $('#emp-dept').addEventListener('change', drawList);
  $('#emp-status').addEventListener('change', drawList);
  $('#emp-import').addEventListener('click', () => openImportModal(ctx, () => ctx.navigate('#/employees')));
  $('#emp-add').addEventListener('click', () => openEmployeeForm(null, () => ctx.navigate('#/employees')));
  $('#emp-export').addEventListener('click', () => {
    window.open('/api/export/employees.csv', '_blank');
  });
}

/** 能力画像判定标准：文案全部来自服务端政策，界面不再自带一份 */
function radarTip(dims = []) {
  const pol = getPolicy();
  const byKey = Object.fromEntries((pol.radarStandards || []).map((s) => [s.key, s.source]));
  const weights = dims.map((d) => `${d.label} ${d.weight}`).join(' / ');
  return `<span class="info-tip" tabindex="0" role="button" aria-label="${esc(t('radar.tipTitle'))}">?<span class="tip">
    <div class="tip-title">${esc(t('radar.tipTitle'))}</div>
    <div class="tip-row">${esc(t('radar.tipScale'))}</div>
    <ul>${dims.map((d) => `<li>${esc(d.label)}：${esc(byKey[d.key] || '—')}</li>`).join('')}</ul>
    <div class="tip-row">${esc(pol.radarFallback || t('radar.tipFallback'))}</div>
    <div class="tip-row">${esc(t('radar.tipWeighted', { weights }))}</div>
    <div class="tip-row">${esc(t('radar.tipLines'))}</div>
  </span></span>`;
}

/* 标签 / 维度 / 风险项的本地化辅助 */

function tagKey(label) {
  return ({
    绩效标杆: 'benchmark',
    达标稳定: 'onTarget',
    绩效待改进: 'needImprove',
    连续不达标: 'streakLow',
    上升势头: 'trendUp',
    下滑趋势: 'trendDown',
    出勤异常: 'attendance',
    高离职风险: 'highRisk',
    晋升候选: 'promoCandidate',
  })[label] || '';
}

/** 画像标签本地化：没有对照的（自定义）保留原文 */
function localTagLabel(label) {
  const key = tagKey(label);
  if (!key) return label;
  const text = t(`tag.${key}`);
  return text === `tag.${key}` ? label : text;
}

function radarLabel(dim) {
  if (!isEN()) return dim.label;
  const map = {
    performance: 'Performance', ability: 'Expertise', collaboration: 'Collaboration',
    attendance: 'Attendance', growth: 'Growth',
  };
  return map[dim.key] || dim.label;
}

function localRiskPart(part) {
  if (!isEN()) return part.label;
  const label = String(part.label);
  if (label.startsWith('出勤率')) return `Attendance ${label.replace('出勤率', '').trim()}`;
  if (label === '出勤严重不足') return 'Severely low attendance';
  if (label.startsWith('连续')) return `${label.replace('连续', '').replace('月低于目标', '')} consecutive months below target`;
  if (label.startsWith('迟到')) return label.replace('迟到', 'Late arrivals: ').replace('次', '');
  if (label.startsWith('缺勤')) return label.replace('缺勤', 'Absent days: ').replace('天', '');
  if (label.startsWith('司龄仅')) return `Short tenure (${label.replace('司龄仅', '').trim()})`;
  if (label === 'KPI 波动大') return 'High KPI volatility';
  if (label === '近3月环比下滑') return 'Dropped vs previous 3 months';
  if (label === '近期上行') return 'Recent improvement';
  return label;
}

/* ── 员工表单 ── */

export function openEmployeeForm(emp, onDone) {
  const e = emp || {};
  const body = `
    <form id="emp-form" class="form-grid">
      <div class="field"><label>${esc(t('form.name'))} *</label><input name="name" value="${esc(e.name || '')}" required /></div>
      <div class="field"><label>${esc(t('common.employeeNo'))}</label><input name="employeeNo" value="${esc(e.employeeNo || '')}" /></div>
      <div class="field"><label>${esc(t('form.department'))}</label><input name="department" value="${esc(e.department || '')}" /></div>
      <div class="field"><label>${esc(t('form.role'))}</label><input name="role" value="${esc(e.role || '')}" /></div>
      <div class="field"><label>${esc(t('form.level'))}</label><input name="level" value="${esc(e.level || '')}" /></div>
      <div class="field"><label>${esc(t('form.hireDate'))}</label><input type="date" name="hireDate" value="${esc((e.hireDate || '').slice(0, 10))}" /></div>
      <div class="field"><label>${esc(t('form.status'))}</label>
        <select name="status">
          ${['active', 'leave', 'resigned'].map((v) => `<option value="${v}" ${(e.status || 'active') === v ? 'selected' : ''}>${esc(statusLabel(v))}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>${esc(t('form.employmentType'))}</label>
        <select name="employmentType">
          ${[['全职', 'fullTime'], ['实习', 'intern'], ['兼职', 'partTime'], ['外包', 'outsource']].map(([v, k]) => `<option value="${v}" ${(e.employmentType || '全职') === v ? 'selected' : ''}>${esc(t(`status.${k}`))}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>${esc(t('form.salary'))}</label><input type="number" name="currentSalary" value="${esc(e.currentSalary ?? '')}" /></div>
      <div class="field"><label>${esc(t('form.salaryPercentile'))}</label><input type="number" name="salaryPercentile" value="${esc(e.salaryPercentile ?? '')}" /></div>
      <div class="field"><label>${esc(t('form.basePerformance'))}</label><input type="number" name="basePerformance" value="${esc(e.basePerformance ?? '')}" /></div>
      <div class="field"><label>${esc(t('form.manager'))}</label><input name="manager" value="${esc(e.manager || '')}" /></div>
      <div class="field"><label>${esc(t('form.email'))}</label><input type="email" name="email" value="${esc(e.email || '')}" /></div>
      <div class="field"><label>${esc(t('form.phone'))}</label><input name="phone" value="${esc(e.phone || '')}" /></div>
      <div class="field full"><label>${esc(t('form.tags'))}</label><input name="tags" value="${esc((e.tags || []).join(isEN() ? ', ' : '，'))}" /></div>
      <div class="field full"><label>${esc(t('form.note'))}</label><textarea name="note">${esc(e.note || '')}</textarea></div>
      <div class="field full row" style="gap:22px">
        <label class="check"><input type="checkbox" name="activePip" ${e.activePip ? 'checked' : ''} /> ${esc(t('form.pip'))}</label>
        <label class="check"><input type="checkbox" name="disciplineRecord" ${e.disciplineRecord ? 'checked' : ''} /> ${esc(t('form.discipline'))}</label>
      </div>
    </form>
    ${emp ? `<div class="row" style="justify-content:space-between;margin-top:4px">
      <button class="btn sm danger" data-del>${esc(t('emp.deleteEmployee'))}</button>
      <span class="tiny muted-2">${esc(t('emp.employeeNoHint'))}</span>
    </div>` : ''}
  `;

  openModal({
    title: emp ? t('emp.editTitle', { name: emp.name }) : t('emp.addTitle'),
    body,
    footer: `<button class="btn ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn primary" data-save>${esc(t('common.save'))}</button>`,
    onMount: (modal, close) => {
      $('[data-save]', modal).addEventListener('click', async () => {
        const fd = new FormData($('#emp-form', modal));
        const payload = Object.fromEntries(fd.entries());
        payload.activePip = fd.get('activePip') === 'on';
        payload.disciplineRecord = fd.get('disciplineRecord') === 'on';
        if (!payload.name?.trim()) return toast(t('emp.nameRequired'), 'error');
        const res = await guard(api.saveEmployee(payload, emp?.id), t('common.save'));
        if (res) {
          toast(emp ? t('emp.saveOk') : t('emp.addOk'));
          close();
          onDone?.();
        }
      });
      $('[data-del]', modal)?.addEventListener('click', async () => {
        if (!(await confirmModal({ title: t('emp.deleteTitle'), message: t('emp.deleteMsg', { name: emp.name }), danger: true, okText: t('emp.deleteOk') }))) return;
        const res = await guard(api.deleteEmployee(emp.id), t('common.delete'));
        if (res) {
          toast(t('common.deleted'));
          close();
          onDone?.();
        }
      });
    },
  });
}

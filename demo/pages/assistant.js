/**
 * 对话式分析：像聊天一样问，回答是结构化报告。
 * 正文只讲结论与依据，规则编号/版本/数据点等可追溯信息放在附录。
 * 判断与生成全部在服务端（POST /api/assistant/ask），这里只负责输入与渲染。
 */
import { api, guard } from '../lib/api.js';
import { $, esc, fmt, openModal, pill, toast } from '../lib/ui.js';
import { hitExplanation, isEN, scopeLabel, t } from '../lib/i18n.js';
import { guide } from '../lib/guide.js';
import { openDecisionModal } from './decisions.js';

let log = []; // { role: 'user'|'report', question?, report? }
let employees = [];

export async function renderAssistant(view) {
  const res = await guard(api.employees(), t('page.assistant'));
  if (!res) return;
  employees = res.items || [];

  view.innerHTML = `
    <div class="card mb" style="padding:0;overflow:hidden">
      <div id="asst-log" class="col" style="gap:14px;padding:18px;max-height:calc(100vh - 330px);overflow:auto"></div>
      <div style="border-top:1px solid var(--line-soft);padding:14px 18px;background:rgba(37,99,235,.04)">
        <div class="row" style="gap:8px;align-items:flex-end">
          <div class="field" style="width:220px;flex:0 0 220px;margin:0">
            <label style="font-size:11px">${esc(t('asst.who'))}</label>
            <select id="asst-emp">
              ${employees.map((e) => `<option value="${esc(e.id)}">${esc(e.name)} · ${esc(e.department)}</option>`).join('')}
            </select>
          </div>
          <div class="field" style="flex:1;margin:0">
            <label style="font-size:11px">${esc(t('asst.ask'))}</label>
            <input id="asst-q" placeholder="${esc(t('asst.askPh'))}" />
          </div>
          <button class="btn primary" id="asst-send">${esc(t('asst.send'))}</button>
        </div>
        <div class="row wrap" id="asst-quickbar" style="gap:6px;margin-top:10px">
          ${['asst.quick1', 'asst.quick2', 'asst.quick3'].map((k) => `<button class="btn sm ghost" data-quick="${esc(t(k))}">${esc(t(k))}</button>`).join('')}
        </div>
      </div>
    </div>
  `;

  drawLog();

  const send = async (question) => {
    const q = String(question || '').trim();
    const empId = $('#asst-emp')?.value;
    if (!empId) return toast(t('asst.noEmployees'), 'warn');
    if (!q) return;
    log.push({ role: 'user', question: q });
    drawLog(true);
    const report = await guard(api.ask({ employeeId: empId, question: q }), t('asst.thinking'));
    if (report) {
      log.push({ role: 'report', report });
      drawLog(true);
    }
  };

  $('#asst-send').addEventListener('click', () => {
    const input = $('#asst-q');
    const v = input.value;
    input.value = '';
    send(v);
  });
  $('#asst-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#asst-send').click(); });
  view.querySelectorAll('#asst-quickbar [data-quick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = $('#asst-q');
      input.value = btn.dataset.quick;
      $('#asst-send').click();
    });
  });
}

function drawLog(scrollToEnd = false) {
  const box = $('#asst-log');
  if (!box) return;
  if (!log.length) {
    box.innerHTML = `
      <div class="asst-empty">
        <div class="asst-empty-mark">✎</div>
        <div class="asst-empty-title">${esc(t('asst.heroTitle'))}</div>
        <div class="asst-empty-sub">${esc(t('asst.heroSub'))}</div>
      </div>`;
    return;
  }
  box.innerHTML = log.map((m) => (m.role === 'user' ? userBubble(m.question) : reportCard(m.report))).join('');
  bindReport(box);
  if (scrollToEnd) box.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function userBubble(q) {
  return `<div class="row" style="justify-content:flex-end">
    <div style="max-width:78%;background:rgba(37,99,235,.10);border:1px solid rgba(37,99,235,.25);border-radius:12px;padding:10px 14px;font-size:13px">${esc(q)}</div>
  </div>`;
}

function reportCard(r) {
  const sec = (id) => r.sections.find((s) => s.id === id);
  const headline = sec('headline');
  const indicators = sec('indicators');
  const issues = sec('issues');
  const actions = sec('actions');

  return `<div class="card" style="padding:16px;max-width:96%">
    <div class="row between" style="margin-bottom:10px">
      <div>
        <div class="row" style="gap:8px;align-items:center">
          <strong style="font-size:14px">${esc(r.employee.name)}</strong>
          ${pill(`${r.employee.department} · ${r.employee.role || ''}`, 'info')}
        </div>
        <div class="tiny muted-2" style="margin-top:2px">${esc(t('asst.forQuestion', { q: r.question }))}</div>
      </div>
      <span class="tiny muted-2">${esc(t('asst.generatedAt', { at: fmt.datetime(r.appendix.generatedAt) }))}</span>
    </div>

    ${headline ? `<div class="col" style="gap:6px;margin-bottom:12px">
      ${headline.items.map((it) => `<div style="font-size:13px;line-height:1.9">${esc(it.text)}</div>`).join('')}
    </div>` : ''}

    ${indicators ? `<div style="margin-bottom:12px">
      <div class="tiny muted-2" style="margin-bottom:6px">${esc(indicators.title)}${guide('asst.indicators')}</div>
      <div class="grid cols-3" style="gap:8px">
        ${indicators.items.map((it) => `<div class="metric" style="padding:8px 10px">
          <span class="label">${esc(it.label)}</span>
          <span class="value" style="font-size:14px">${esc(it.value)}</span>
          <span class="tiny muted-2">${esc(it.note || '')}</span>
        </div>`).join('')}
      </div>
    </div>` : ''}

    ${issues ? `<div style="margin-bottom:12px">
      <div class="tiny muted-2" style="margin-bottom:6px">${esc(issues.title)}</div>
      <div class="col" style="gap:6px">
        ${issues.items.map((it) => `<div class="row" style="gap:8px;align-items:flex-start">
          <span style="flex:0 0 6px;height:6px;border-radius:50%;margin-top:7px;background:${it.level === 'bad' ? 'var(--bad)' : it.level === 'warn' ? 'var(--warn)' : 'var(--muted-2)'}"></span>
          <div style="min-width:0">
            <div style="font-size:13px">${esc(it.title)}</div>
            ${it.note ? `<div class="tiny muted-2">→ ${esc(it.note)}</div>` : ''}
          </div>
        </div>`).join('')}
      </div>
    </div>` : ''}

    ${actions ? `<div style="margin-bottom:12px">
      <div class="tiny muted-2" style="margin-bottom:6px">${esc(actions.title)}</div>
      <div class="col" style="gap:8px">
        ${actions.items.map((a) => `<div class="rule-card">
          <div class="row between" style="align-items:flex-start;gap:8px">
            <div style="min-width:0">
              <div style="font-size:13px;font-weight:600">${esc(a.title)}</div>
              <div class="tiny">→ ${esc(a.note)}</div>
            </div>
            <div class="right tiny muted-2" style="flex:0 0 auto">${esc(a.owner)}<br/>${esc(a.timing)}</div>
          </div>
        </div>`).join('')}
      </div>
    </div>` : ''}

    <div class="row wrap" style="gap:8px;margin-top:4px">
      <button class="btn sm" data-save="${esc(r.employee.id)}">${esc(t('asst.saveDecision'))}</button>
      <details class="fold" style="flex:1">
        <summary>${esc(t('asst.appendix'))}</summary>
        <div style="margin-top:8px">${appendixHtml(r.appendix)}</div>
      </details>
    </div>
  </div>`;
}

function appendixHtml(a) {
  const dp = a.dataPoints || {};
  const hits = a.ruleHits || [];
  return `
    <div class="tiny muted-2">${esc(t('asst.ruleHits'))}（${hits.length}）</div>
    ${hits.length ? hits.map((h) => `<div class="tiny">· ${esc(h.code)} v${esc(h.version)}｜${esc(h.title)}｜${esc(t('rule.weight'))} ${esc(h.weight)}｜${esc(hitExplanation(h) || h.explanation)}</div>`).join('') : `<div class="tiny muted-2">${esc(t('asst.noRuleHits'))}</div>`}
    <div class="divider"></div>
    <div class="tiny muted-2">${esc(t('asst.dataPoints'))}</div>
    <div class="tiny">${esc((dp.months || []).join(' / ') || '—')} · ${esc(t('asst.dpAvg'))} ${esc(dp.last3Avg)} · ${esc(t('asst.dpAttendance'))} ${esc(dp.attendanceRate)}% · ${esc(t('asst.dpRisk'))} ${esc(dp.departureRisk)}</div>
    <div class="divider"></div>
    <div class="tiny muted-2">${esc(t('asst.gaps'))}（${(a.gaps || []).length}）</div>
    ${(a.gaps || []).map((g) => `<div class="tiny">· [${esc(g.severity)}] ${esc(isEN() ? (g.messageEn || g.message) : g.message)}</div>`).join('') || `<div class="tiny muted-2">—</div>`}
    <div class="divider"></div>
    <div class="tiny muted-2">${esc(t('asst.policy', { v: a.policyVersion || '—' }))}</div>
  `;
}

function bindReport(box) {
  box.querySelectorAll('[data-save]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openDecisionModal({
        employeeId: btn.dataset.save,
        decisionType: 'feedback',
        proposal: t('asst.saveProposal'),
      });
    });
  });
}

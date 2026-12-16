import { api, guard } from '../lib/api.js';
import { $, $$, esc, openModal, toast } from '../lib/ui.js';
import { isEN, t } from '../lib/i18n.js';
import { getPolicy } from '../lib/policy.js';
import { ensureXLSXLib } from '../lib/assets.js';

/**
 * 导入向导：
 * 1) 选文件（Excel/CSV/JSON）→ 前端解析成行对象
 * 2) 选择导入模式（员工档案 / 月度 KPI / 两者合并）
 * 3) 服务端预览（字段自动映射 + 问题行）→ 确认落库
 */

export function openImportModal(ctx, onDone) {
  let rows = [];
  let headers = [];
  let mode = 'auto';
  let preview = null;

  // 表格解析库 880KB，只在真正导入时才加载，不拖慢首屏
  const ensureXLSX = () => ensureXLSXLib();

  const body = `
    <div id="imp-step1">
      <div class="import-drop" id="imp-drop">
        <div style="font-size:22px;opacity:.6">⇪</div>
        <div style="margin-top:6px;font-weight:600">${esc(t('imp.drop'))}</div>
        <div class="tiny muted-2" style="margin-top:4px">
          ${esc(t('imp.hintEmp'))}<br/>${esc(t('imp.hintKpi'))}
        </div>
      </div>
      <input type="file" id="imp-file" accept=".xlsx,.xls,.csv,.json" hidden />
      <div class="hr-label">${esc(t('imp.orTemplate'))}</div>
      <div class="row" style="gap:8px">
        <button class="btn sm" data-tpl="emp">${esc(t('imp.tplEmp'))}</button>
        <button class="btn sm" data-tpl="kpi">${esc(t('imp.tplKpi'))}</button>
      </div>
    </div>

    <div id="imp-step2" hidden>
      <div class="row between" style="margin-bottom:12px">
        <div><strong id="imp-summary"></strong><div class="tiny muted-2" id="imp-file-name"></div></div>
        <button class="btn sm ghost" id="imp-reset">${esc(t('imp.reselect'))}</button>
      </div>
      <div class="field">
        <label>${esc(t('imp.mode'))}</label>
        <select id="imp-mode">
          <option value="auto">${esc(t('imp.modeAuto'))}</option>
          <option value="employees">${esc(t('imp.modeEmployees'))}</option>
          <option value="kpi">${esc(t('imp.modeKpi'))}</option>
          <option value="combined">${esc(t('imp.modeCombined'))}</option>
        </select>
        <span class="help">${esc(t('imp.modeHelp'))}</span>
      </div>
      <div id="imp-preview"></div>
    </div>
  `;

  openModal({
    title: t('imp.title'),
    body,
    wide: true,
    footer: `<button class="btn ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn primary" id="imp-commit" disabled>${esc(t('imp.commit'))}</button>`,
    onMount: (modal, close) => {
      // 打开弹窗就预热解析库，用户选文件时通常已就绪
      ensureXLSX().catch(() => {});
      const fileInput = $('#imp-file', modal);
      const drop = $('#imp-drop', modal);
      const modeLabel = (m) => ({
        employees: t('imp.modeEmployees'),
        kpi: t('imp.modeKpi'),
        combined: t('imp.modeCombined'),
      })[m] || m;

      drop.addEventListener('click', () => fileInput.click());
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', (e) => {
        e.preventDefault();
        drop.classList.remove('over');
        const f = e.dataTransfer.files?.[0];
        if (f) readFile(f);
      });
      fileInput.addEventListener('change', () => {
        const f = fileInput.files?.[0];
        if (f) readFile(f);
      });

      modal.querySelectorAll('[data-tpl]').forEach((btn) => {
        btn.addEventListener('click', () => downloadTemplate(btn.dataset.tpl));
      });

      async function readFile(file) {
        try {
          const XLSX = await ensureXLSX();
          const buf = await file.arrayBuffer();
          const wb = file.name.toLowerCase().endsWith('.json')
            ? null
            : XLSX.read(buf, { type: 'array', cellDates: true });
          if (wb) {
            const sheet = wb.Sheets[wb.SheetNames[0]];
            rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
          } else {
            const text = new TextDecoder('utf-8').decode(buf);
            const parsed = JSON.parse(text);
            rows = Array.isArray(parsed) ? parsed : parsed.rows || parsed.employees || parsed.kpi || [];
          }
          if (!rows.length) throw new Error(t('imp.emptyFile'));
          headers = [...new Set(rows.flatMap((r) => Object.keys(r || {})))];
          $('#imp-step1', modal).hidden = true;
          $('#imp-step2', modal).hidden = false;
          $('#imp-summary', modal).textContent = t('imp.readN', { n: rows.length, c: headers.length });
          $('#imp-file-name', modal).textContent = `${file.name}　${t('imp.colsPrefix')}${headers.slice(0, 8).join(' / ')}${headers.length > 8 ? ' …' : ''}`;
          await doPreview(modal);
        } catch (err) {
          toast(t('imp.readFail', { msg: err.message }), 'error', 5000);
        }
      }

      async function doPreview(m) {
        const res = await guard(api.importData({ rows, mode, commit: false }), t('imp.previewFail'));
        if (!res) return;
        preview = res;
        renderPreview(m, res, modeLabel);
        $('#imp-commit', m).disabled = false;
      }

      $('#imp-mode', modal).addEventListener('change', async (e) => {
        mode = e.target.value;
        await doPreview(modal);
      });

      $('#imp-reset', modal).addEventListener('click', () => {
        rows = [];
        preview = null;
        $('#imp-step1', modal).hidden = false;
        $('#imp-step2', modal).hidden = true;
        $('#imp-commit', modal).disabled = true;
      });

      $('#imp-commit', modal).addEventListener('click', async () => {
        const res = await guard(api.importData({ rows, mode, commit: true }), t('imp.importFail'));
        if (!res) return;
        toast(t('imp.done', {
          c: res.summary.employeesCreated,
          u: res.summary.employeesUpdated,
          k: res.summary.kpiImported,
        }), 'ok', 5000);
        close();
        onDone?.();
      });
    },
  });
}

function renderPreview(modal, res, modeLabel) {
  const box = $('#imp-preview', modal);
  const fieldNames = [
    ['name'], ['employeeNo'], ['department'], ['role'], ['hireDate'], ['salary'],
    ['month'], ['score'], ['target'], ['attendance'], ['workdays'], ['late'],
  ];
  const labelFor = {
    name: t('common.name'), employeeNo: t('common.employeeNo'), department: t('common.department'),
    role: t('common.role'), hireDate: t('form.hireDate'), salary: t('form.salary'),
    month: t('common.month'), score: t('common.score'), target: t('common.target'),
    attendance: t('emp.issuance'), workdays: t('emp.workdays'), late: t('emp.late'),
  };
  const fields = fieldNames
    .map(([k]) => [labelFor[k], (res.empMap?.[k] || res.kpiMap?.[k])])
    .filter(([, v]) => v);

  box.innerHTML = `
    <div class="card tight" style="margin-bottom:12px">
      <div class="row between" style="margin-bottom:8px">
        <strong style="font-size:13px">${esc(t('imp.detected', { mode: modeLabel(res.mode) }))}</strong>
        <span class="tiny muted-2">${esc(t('imp.summaryN', { e: res.employees.length, k: res.kpiRows.length }))}</span>
      </div>
      <div class="row wrap" style="gap:6px">
        ${fields.map(([label, col]) => `<span class="tag">${esc(label)} ← ${esc(col)}</span>`).join('')}
        ${fields.length ? '' : `<span class="tiny" style="color:var(--bad)">${esc(t('imp.noField'))}</span>`}
      </div>
    </div>
    ${res.problems?.length ? `
      <div class="card tight" style="border-color:rgba(251,191,36,.35);margin-bottom:12px">
        <div style="font-size:12.5px;font-weight:600;color:var(--warn);margin-bottom:6px">${esc(t('imp.problemsN', { n: res.problems.length }))}</div>
        <div class="tiny muted" style="max-height:110px;overflow:auto">
          ${res.problems.slice(0, 12).map((p) => esc(t('imp.lineN', { n: p.line, msg: p.message }))).join('<br/>')}
        </div>
      </div>` : ''}
    <div class="table-wrap" style="max-height:300px;border:1px solid var(--line-soft);border-radius:10px">
      <table>
        <thead><tr>
          <th>${esc(t('imp.colLine'))}</th>
          <th>${esc(t('imp.colName'))}</th>
          <th>${esc(t('imp.colNo'))}</th>
          <th>${esc(t('imp.colDeptMonth'))}</th>
          <th>${esc(t('imp.colRoleScore'))}</th>
        </tr></thead>
        <tbody>
          ${(res.mode === 'kpi' ? res.kpiRows : res.employees).slice(0, 30).map((r) => `
            <tr>
              <td class="tiny muted-2">${r._line}</td>
              <td>${esc(r.name || r.employeeName || '—')}</td>
              <td class="mono tiny">${esc(r.employeeNo || '—')}</td>
              <td>${esc(r.department || r.month || '—')}</td>
              <td>${esc(r.role || r.score || '—')}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>
    ${(res.mode === 'kpi' ? res.kpiRows : res.employees).length > 30 ? `<div class="tiny muted-2" style="margin-top:6px">${esc(t('imp.previewOnly30'))}</div>` : ''}
  `;
}

function downloadTemplate(kind) {
  // 表头结构与样例来自服务端政策；界面不维护列清单
  const cols = getPolicy().importColumns || [];
  const emp = [
    cols,
    ['E1001', '张三', '研发中心', '后端工程师', 'P6', '2023-04-12', 'active', '22000', '55', '全职', '李四', 'zhangsan@example.com', '13800000000', '核心模块,技术骨干', '示例行，可删除'],
  ];
  const kpi = [
    getPolicy().importColumnsKpi || [],
    ['E1001', '张三', '2026-01', '102', '100', 'B+', '21', '22', '1', '0', '6', '98', '95', '100', '示例行，可删除'],
  ];
  const data = kind === 'kpi' ? kpi : emp;
  const csv = '\uFEFF' + data.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = kind === 'kpi'
    ? (isEN() ? 'kpi_template.csv' : '月度KPI导入模板.csv')
    : (isEN() ? 'employees_template.csv' : '员工档案导入模板.csv');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

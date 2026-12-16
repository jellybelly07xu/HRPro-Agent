import { api, guard } from '../lib/api.js';
import {
  showLoadError,
  $, $$, confirmModal, emptyState, esc, fmt, h, openModal, pill, ruleStatusPill, toast,
} from '../lib/ui.js';
import { isEN, scopeLabel, t, typeLabel, unit, RULE_TITLE_EN, RULE_CATEGORY_EN, RULE_SOURCE_EN } from '../lib/i18n.js';

let meta = null;
let filters = { q: '', scope: '', type: '', status: '' };

const TYPE_CLS = { score: 'ok', constraint: 'bad', guidance: 'info' };
const OP_KEYS = ['>', '>=', '<', '<=', '==', '!=', 'between', 'in', 'includes'];
const OP_SYMBOL = { '>': '>', '>=': '≥', '<': '<', '<=': '≤', '==': '=', '!=': '≠', between: '⇔', in: '∈', includes: '⊃' };
const VALUE_PRESETS = ['active', 'true', 'false', 'up', 'down', 'flat'];

/** 常用场景与其余场景分开显示，避免勾选框过长 */
const SCOPE_COMMON = ['feedback', 'oneOnOne', 'coaching', 'promotion', 'salary', 'warning'];
const SCOPE_EXTRA = ['goal', 'support', 'retention', 'pip', 'termination', 'recognize', 'transfer', 'profile'];

/** 常用条件：点一下就能生成条件树，不用手工拼「字段 + 运算符 + 值」 */
const CONDITION_PRESETS = [
  { id: 'streak2', labelKey: 'preset.streak2', when: { kind: 'cmp', left: 'kpi.consecutiveBelow', op: '>=', right: 'const:2' } },
  { id: 'trendDown', labelKey: 'preset.trendDown', when: { kind: 'cmp', left: 'kpi.trend', op: '==', right: 'const:down' } },
  { id: 'attend92', labelKey: 'preset.attend92', when: { kind: 'cmp', left: 'kpi.attendanceRate', op: '<', right: 'const:92' } },
  { id: 'tenure12', labelKey: 'preset.tenure12', when: { kind: 'cmp', left: 'emp.tenureMonths', op: '>=', right: 'const:12' } },
  { id: 'avgBelow', labelKey: 'preset.avgBelow', when: { kind: 'cmp', left: 'kpi.last3Avg', op: '<', right: 'const:100' } },
  { id: 'payLow', labelKey: 'preset.payLow', when: { kind: 'cmp', left: 'emp.salaryPercentile', op: '<', right: 'const:50' } },
  { id: 'discipline', labelKey: 'preset.discipline', when: { kind: 'cmp', left: 'emp.disciplineRecord', op: '==', right: 'const:true' } },
  { id: 'active', labelKey: 'preset.active', when: { kind: 'cmp', left: 'emp.status', op: '==', right: 'const:active' } },
];

const FIELD_LABEL_CN = {
  'emp.status': '在职状态',
  'emp.tenureMonths': '司龄（月）',
  'emp.level': '职级',
  'emp.currentSalary': '当前月薪',
  'emp.salaryPercentile': '薪资分位',
  'emp.disciplineRecord': '处分记录',
  'emp.activePip': '绩效改进中',
  'kpi.last3Avg': '近 3 月均分',
  'kpi.latest': '最近月度分',
  'kpi.avg': '历史均分',
  'kpi.best3Avg': '近 3 月最高分',
  'kpi.consecutiveBelow': '连续低于目标月数',
  'kpi.belowCount': '低于目标月数',
  'kpi.attendanceRate': '出勤率',
  'kpi.stability': '波动值',
  'kpi.departureRisk': '离职风险分',
  'kpi.weightedScore': '综合评分',
  'kpi.trend': '趋势',
};
const OP_LABEL_CN = { '>': '大于', '>=': '不低于', '<': '小于', '<=': '不高于', '==': '等于', '!=': '不等于', between: '介于', in: '属于', includes: '包含', notIncludes: '不包含' };

export async function renderRules(view, ctx) {
  meta = meta || (await guard(api.meta(), t('page.rules')));
  const data = await guard(api.rules(), t('page.rules'));
  if (!data) return showLoadError(view);

  view.innerHTML = `
    <div class="grid cols-4 mb">
      ${[
        ['rule.total', data.stats.total, '', 'rule.totalHint'],
        ['rule.activeN', data.stats.active, '', 'rule.activeHint'],
        ['rule.drafts', data.stats.draft, '', 'rule.draftsHint'],
        ['rule.constraints', data.stats.constraints, '', 'rule.constraintsHint'],
      ].map(([labelKey, v, u, hintKey]) => `
        <div class="card tight"><div class="stat">
          <span class="label">${esc(t(labelKey))}</span><span class="value">${fmt.num(v)}<small>${esc(u || unit(v, 'unit.rule'))}</small></span>
          <span class="delta">${esc(t(hintKey))}</span>
        </div></div>`).join('')}
    </div>

    <div class="card">
      <div class="card-head">
        <h3>${esc(t('rule.list'))}</h3>
        <div class="row" style="gap:8px">
          <button class="btn sm ghost" id="rule-export">${esc(t('rule.exportLib'))}</button>
          <button class="btn sm ghost" id="rule-import">${esc(t('rule.importLib'))}</button>
          <button class="btn sm primary" id="rule-new">${esc(t('rule.new'))}</button>
        </div>
      </div>
      <div class="toolbar">
        <input type="search" id="rule-q" placeholder="${esc(t('rule.searchPh'))}" />
        <select id="rule-scope">
          <option value="">${esc(t('common.allScopes'))}</option>
          ${meta.scopes.map((s) => `<option value="${s.key}">${esc(t('rule.scopeN', { label: scopeLabel(s.key), n: data.scopes[s.key] || 0 }))}</option>`).join('')}
        </select>
        <select id="rule-type">
          <option value="">${esc(t('common.allTypes'))}</option>
          ${['score', 'constraint', 'guidance'].map((k) => `<option value="${k}">${esc(typeLabel(k))}</option>`).join('')}
        </select>
        <select id="rule-status">
          <option value="">${esc(t('common.allStatus'))}</option>
          <option value="active">${esc(t('rule.active'))}</option>
          <option value="draft">${esc(t('rule.draft'))}</option>
          <option value="archived">${esc(t('rule.archived'))}</option>
        </select>
      </div>
      <div id="rule-table"></div>
      <div class="tiny muted-2" style="padding:10px 16px 14px;line-height:1.9">
        ${esc(t('rule.typeExplain'))}
      </div>
    </div>
  `;

  const draw = async () => {
    const res = await guard(api.rules(filters), t('rule.list'));
    if (!res) return;
    const box = $('#rule-table');
    if (!res.items.length) {
      box.innerHTML = emptyState(t('empty.noRules'), `
        <div class="row" style="gap:8px;justify-content:center">
          <button class="btn primary" id="rule-template">${esc(t('empty.useTemplate'))}</button>
          <button class="btn" id="rule-new-2">${esc(t('empty.writeRule'))}</button>
        </div>`);
      $('#rule-new-2')?.addEventListener('click', () => openRuleEditor(null, meta, draw));
      $('#rule-template')?.addEventListener('click', async () => {
        const applied = await guard(api.applyRuleTemplates([]), t('ob.applyTemplate'));
        if (applied) {
          toast(t('ob.rulesApplied', { n: applied.applied }));
          draw();
        }
      });
      return;
    }
    box.innerHTML = `
      <div class="table-wrap" style="border:1px solid var(--line-soft);border-radius:12px">
        <table>
          <thead><tr>
            <th style="width:74px">${esc(t('rule.code'))}</th>
            <th>${esc(t('rule.name'))}</th>
            <th>${esc(t('rule.scopes'))}</th>
            <th>${esc(t('rule.typeShort'))}</th>
            <th class="right">${esc(t('rule.weight'))}</th>
            <th class="right">${esc(t('rule.version'))}</th>
            <th>${esc(t('common.status'))}</th>
            <th class="right">${esc(t('rule.action'))}</th>
          </tr></thead>
          <tbody>
            ${res.items.map((r) => `
              <tr data-rule="${esc(r.id)}">
                <td class="mono tiny">${esc(r.code)}</td>
                <td class="wrap-cell">
                  <div style="font-weight:600;font-size:13px">${esc(localRule(r, 'title'))}</div>
                  <div class="tiny muted-2">${esc(localRule(r, 'category'))}${r.source ? ` · ${esc(localRule(r, 'source'))}` : ''}</div>
                </td>
                <td>${(r.scopes || []).map((s) => `<span class="tag">${esc(scopeLabel(s, true))}</span>`).join(' ')}</td>
                <td>${pill(typeLabel(r.type, true), TYPE_CLS[r.type] || 'neutral')}</td>
                <td class="right num">${r.type === 'guidance' ? '—' : r.weight}</td>
                <td class="right mono tiny">v${r.version}</td>
                <td>${ruleStatusPill(r.status)}</td>
                <td class="right nowrap">
                  ${r.status !== 'active'
                    ? `<button class="btn sm ghost" data-act="publish">${esc(t('rule.publish'))}</button>`
                    : `<button class="btn sm ghost" data-act="archive">${esc(t('rule.disable'))}</button>`}
                  <button class="btn sm ghost" data-act="edit">${esc(t('common.edit'))}</button>
                  <button class="btn sm ghost" data-act="versions">${esc(t('rule.versions'))}</button>
                  <button class="btn sm ghost" data-act="del" style="color:var(--bad)">${esc(t('rule.delete'))}</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="tiny muted-2" style="margin-top:8px">${esc(t('rule.footer', { n: res.items.length }))}</div>
    `;

    $$('tr[data-rule]', box).forEach((tr) => {
      const id = tr.dataset.rule;
      const rule = res.items.find((x) => x.id === id);
      tr.querySelector('[data-act="publish"]')?.addEventListener('click', async () => {
        const r2 = await guard(api.publishRule(id, t('rule.publish')), t('rule.publish'));
        if (r2) { toast(t('rule.publishOk', { code: rule.code })); draw(); }
      });
      tr.querySelector('[data-act="archive"]')?.addEventListener('click', async () => {
        if (!(await confirmModal({
          title: t('rule.disableTitle'),
          message: t('rule.disableMsg', { title: localRule(rule, 'title') }),
          okText: t('rule.disableOk'),
        }))) return;
        const r2 = await guard(api.archiveRule(id, t('rule.disable')), t('rule.disable'));
        if (r2) { toast(t('rule.archived')); draw(); }
      });
      tr.querySelector('[data-act="edit"]')?.addEventListener('click', () => openRuleEditor(rule, meta, draw));
      tr.querySelector('[data-act="versions"]')?.addEventListener('click', () => openVersions(rule, draw));
      tr.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
        if (!(await confirmModal({
          title: t('rule.deleteTitle'),
          message: t('rule.deleteMsg', { title: localRule(rule, 'title') }),
          danger: true,
          okText: t('rule.delete'),
        }))) return;
        const r2 = await guard(api.deleteRule(id, t('rule.delete')), t('rule.delete'));
        if (r2) { toast(t('rule.deleted')); draw(); }
      });
    });
  };

  $('#rule-new').addEventListener('click', () => openRuleEditor(null, meta, draw));
  $('#rule-export').addEventListener('click', async () => {
    const res = await guard(api.rulesExport(), t('rule.exportLib'));
    if (!res) return;
    const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `HR_rules_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  });
  $('#rule-import').addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const rules = Array.isArray(parsed) ? parsed : parsed.rules;
        const res = await guard(api.rulesImport(rules), t('rule.importLib'));
        if (res) {
          toast(t('rule.importDone', {
            ok: res.ok,
            failed: res.failed ? t('rule.importFailedN', { n: res.failed }) : '',
          }), res.failed ? 'warn' : 'ok', 5000);
          draw();
        }
      } catch (err) {
        toast(t('rule.parseFail', { msg: err.message }), 'error');
      }
    };
    input.click();
  });

  let timer;
  $('#rule-q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { filters.q = e.target.value; draw(); }, 160);
  });
  $('#rule-scope').addEventListener('change', (e) => { filters.scope = e.target.value; draw(); });
  $('#rule-type').addEventListener('change', (e) => { filters.type = e.target.value; draw(); });
  $('#rule-status').addEventListener('change', (e) => { filters.status = e.target.value; draw(); });

  await draw();
}

/* 内置规则标题的英文对照（自定义规则保留原文） */
function localRule(rule, field) {
  if (!isEN()) return rule[field] ?? '';
  if (field === 'title' && RULE_TITLE_EN[rule.code]) return RULE_TITLE_EN[rule.code];
  if (field === 'category') return RULE_CATEGORY_EN[rule.category] || rule.category || '';
  if (field === 'source') return RULE_SOURCE_EN[rule.source] || rule.source || '';
  return rule[field] ?? '';
}

/* ── 条件构造器 ── */

/** 把条件树翻成一句人话，帮业务同学确认自己设了什么 */
function valueLabel(v) {
  if (v === undefined || v === null || v === '') return '？';
  const raw = String(v).replace(/^const:/, '');
  if (raw === 'true') return '是';
  if (raw === 'false') return '否';
  if (/^-?\d+(\.\d+)?$/.test(raw)) return raw;
  if (raw.includes(',')) return raw.split(',').map((s) => s.trim()).filter(Boolean).join(' / ');
  const map = { active: '在职', resigned: '已离职', up: '上行', down: '下滑', flat: '持平' };
  return map[raw] || raw;
}

function condPreviewText(container) {
  const root = $(':scope > .cond-node', container);
  if (!root) return '';
  const walk = (el) => {
    if (!el) return '';
    if (el.classList.contains('cond-group')) {
      const kids = $$(':scope > .cond-child > .cond-node', el).map(walk).filter(Boolean);
      const op = $('.grp-op', el)?.value || 'and';
      const text = kids.length === 1 ? kids[0] : kids.join(op === 'or' ? ' 或 ' : ' 且 ');
      const joined = kids.length > 1 ? `(${text})` : text;
      return $('.grp-not', el)?.checked ? `非${joined}` : joined;
    }
    const left = $('.cmp-field', el)?.value || '';
    const op = $('.cmp-op', el)?.value || '>=';
    const right = $('.cmp-val', el)?.value || '';
    const right2 = $('.cmp-val2', el)?.value || '';
    const label = isEN() ? left : (FIELD_LABEL_CN[left] || left || '？');
    const opText = isEN() ? (OP_SYMBOL[op] || op) : (OP_LABEL_CN[op] || op);
    const valText = op === 'between' ? `${valueLabel(right)} 到 ${valueLabel(right2)}` : valueLabel(right);
    return `${label} ${opText} ${valText}`;
  };
  return walk(root);
}

function makeCmpRow() {
  const el = h(`<div class="cond-row cmp-node cond-node" data-kind="cmp">
    <input class="cmp-field" list="field-list" placeholder="${esc(t('rule.fieldPh'))}" />
    <select class="cmp-op">
      ${OP_KEYS.map((k) => `<option value="${k}">${esc(OP_SYMBOL[k])}</option>`).join('')}
    </select>
    <div class="row" style="gap:4px">
      <input class="cmp-val" list="value-presets" placeholder="${esc(t('rule.valuePh'))}" />
      <input class="cmp-val2" placeholder="${esc(t('rule.upper'))}" hidden style="max-width:90px" />
    </div>
    <button class="btn sm ghost" title="${esc(t('common.delete'))}" data-del style="padding:2px 8px">×</button>
  </div>`);
  const op = $('.cmp-op', el);
  const v2 = $('.cmp-val2', el);
  op.addEventListener('change', () => { v2.hidden = op.value !== 'between'; });
  $('[data-del]', el).addEventListener('click', () => {
    const node = el.closest('.cond-node');
    const parent = el.parentElement;
    if (parent?.classList.contains('cond-child') && $$(':scope > .cond-node', parent).length <= 1) {
      $$('input', node).forEach((i) => (i.value = ''));
      return;
    }
    el.remove();
  });
  return el;
}

function makeGroup(op = 'and') {
  const el = h(`<div class="cond-group cond-node" data-kind="group">
    <div class="row between">
      <div class="row" style="gap:8px">
        <select class="grp-op">
          <option value="and">${esc(t('rule.allOf'))}</option>
          <option value="or">${esc(t('rule.anyOf'))}</option>
        </select>
        <label class="check tiny"><input type="checkbox" class="grp-not" /> ${esc(t('rule.negate'))}</label>
      </div>
      <div class="row" style="gap:6px">
        <button class="btn sm ghost" data-add="cmp">${esc(t('rule.addCondition'))}</button>
        <button class="btn sm ghost" data-add="group">${esc(t('rule.addGroup'))}</button>
        <button class="btn sm ghost" data-del-group>×</button>
      </div>
    </div>
    <div class="cond-child"></div>
  </div>`);
  $('.grp-op', el).value = op;
  const child = $('.cond-child', el);
  $('[data-add="cmp"]', el).addEventListener('click', () => child.appendChild(makeCmpRow()));
  $('[data-add="group"]', el).addEventListener('click', () => child.appendChild(makeGroup('or')));
  $('[data-del-group]', el).addEventListener('click', () => el.remove());
  return el;
}

function fillCondition(container, node) {
  container.innerHTML = '';
  const render = (n) => {
    if (!n) return makeCmpRow();
    if (n.kind === 'not') {
      const inner = n.condition;
      const g = (inner && (inner.kind === 'and' || inner.kind === 'or')) ? render(inner) : wrapAsGroup(render(inner));
      $('.grp-not', g)?.click();
      return g;
    }
    return renderNode(n);
  };
  const wrapAsGroup = (row) => {
    const g = makeGroup('and');
    $('.cond-child', g).appendChild(row);
    return g;
  };
  const renderNode = (n) => {
    if (n.kind === 'and' || n.kind === 'or') {
      const g = makeGroup(n.kind);
      const child = $('.cond-child', g);
      for (const c of n.conditions || []) child.appendChild(render(c));
      return g;
    }
    const row = makeCmpRow();
    $('.cmp-field', row).value = n.left || '';
    $('.cmp-op', row).value = n.op || '>=';
    const raw = n.right;
    let val = raw;
    if (typeof raw === 'number' || typeof raw === 'boolean' || Array.isArray(raw)) {
      val = Array.isArray(raw) ? raw.join(',') : String(raw);
    } else if (typeof raw === 'string' && raw.startsWith('const:')) {
      val = raw.slice(6);
    }
    $('.cmp-val', row).value = val ?? '';
    if (n.op === 'between' && n.right2 !== undefined) {
      $('.cmp-val2', row).hidden = false;
      $('.cmp-val2', row).value = String(n.right2);
    }
    return row;
  };
  container.appendChild(render(node && node.kind ? node : null));
}

function readConditions(container) {
  const build = (el) => {
    if (!el) return null;
    if (el.dataset.kind === 'group') {
      const op = $('.grp-op', el).value;
      const kids = $$(':scope > .cond-child > .cond-node', el).map(build).filter(Boolean);
      if (!kids.length) return null;
      const node = kids.length === 1 ? kids[0] : { kind: op, conditions: kids };
      return $('.grp-not', el)?.checked ? { kind: 'not', condition: node } : node;
    }
    const left = $('.cmp-field', el).value;
    const op = $('.cmp-op', el).value;
    const rightRaw = $('.cmp-val', el).value;
    const right2Raw = $('.cmp-val2', el).value;
    const node = { kind: 'cmp', left, op };
    if (rightRaw.startsWith('emp.') || rightRaw.startsWith('kpi.')) node.right = rightRaw;
    else if (VALUE_PRESETS.includes(rightRaw)) node.right = `const:${rightRaw}`;
    else node.right = readInputVal(rightRaw);
    if (op === 'between') node.right2 = readInputVal(right2Raw);
    return node;
  };
  return build($(':scope > .cond-node', container));
}

function readInputVal(raw) {
  const v = String(raw ?? '').trim();
  if (v === '') return '';
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v === 'true') return true;
  if (v === 'false') return false;
  const parts = v.split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length > 1 ? parts : v;
}

/* ── 规则编辑器 ── */

function openRuleEditor(rule, metaData, onDone) {
  const r = rule || {};
  const body = `
    <form id="rule-form">
      <datalist id="field-list">${metaData.fieldOptions.emp.concat(metaData.fieldOptions.kpi).map((f) => `<option value="${f}">`).join('')}</datalist>
      <datalist id="value-presets">${VALUE_PRESETS.map((v) => `<option value="const:${v}">`).join('')}</datalist>

      <div class="form-grid">
        <div class="field" style="grid-column:1/-1"><label>${esc(t('rule.titleLabel'))} *</label>
          <input name="title" value="${esc(isEN() ? (localRule(r, 'title') || '') : (r.title || ''))}" placeholder="${esc(t('rule.titlePh'))}" />
        </div>
        <div class="field"><label>${esc(t('form.type'))} *</label>
          <select name="type" id="rule-type-sel">
            ${['score', 'constraint', 'guidance'].map((k) => `<option value="${k}" ${(r.type || 'score') === k ? 'selected' : ''}>${esc(typeLabel(k))}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>${esc(t('form.category'))}</label><input name="category" value="${esc(isEN() ? localRule(r, 'category') : (r.category || ''))}" placeholder="${esc(t('rule.categoryPh'))}" /></div>
        <div class="field"><label>${esc(t('form.scopes'))} *</label>
          <div class="row wrap" id="scope-common" style="gap:4px 12px;padding-top:6px">
            ${SCOPE_COMMON.map((k) => `<label class="check tiny"><input type="checkbox" name="scopes" value="${k}" ${(r.scopes || []).includes(k) ? 'checked' : ''} /> ${esc(scopeLabel(k))}</label>`).join('')}
          </div>
          <div class="row wrap" id="scope-extra" style="gap:4px 12px;margin-top:6px" ${(r.scopes || []).some((s) => SCOPE_EXTRA.includes(s)) ? '' : 'hidden'}>
            ${SCOPE_EXTRA.map((k) => `<label class="check tiny"><input type="checkbox" name="scopes" value="${k}" ${(r.scopes || []).includes(k) ? 'checked' : ''} /> ${esc(scopeLabel(k))}</label>`).join('')}
          </div>
          <button type="button" class="btn sm ghost" id="scope-toggle" style="margin-top:6px">${esc(t('rule.moreScopes'))}</button>
        </div>
        <div class="field"><label>${esc(t('form.weight'))} (0-100)</label><input type="number" name="weight" value="${r.weight ?? (r.type === 'constraint' ? 100 : 10)}" /></div>
        <div class="field"><label>${esc(t('form.priority'))}</label><input type="number" name="priority" value="${r.priority ?? 50}" /></div>
        <div class="field"><label>${esc(t('form.effectiveFrom'))}</label><input type="date" name="effectiveFrom" value="${esc((r.effectiveFrom || new Date().toISOString().slice(0, 10)).slice(0, 10))}" /></div>
        <div class="field"><label>${esc(t('form.source'))}</label><input name="source" value="${esc(isEN() ? localRule(r, 'source') : (r.source || ''))}" placeholder="${esc(t('rule.sourcePh'))}" /></div>
        <div class="field full"><label>${esc(t('form.rationale'))}</label>
          <textarea name="rationale" placeholder="${esc(t('rule.rationalePh'))}">${esc(r.rationale || '')}</textarea>
        </div>
      </div>

      <div class="field" id="rule-polarity-wrap" ${r.type === 'constraint' || r.type === 'guidance' ? 'hidden' : ''}>
        <label>${esc(t('rule.direction'))}</label>
        <select name="polarity">
          <option value="for" ${r.polarity !== 'against' ? 'selected' : ''}>${esc(t('rule.directionFor'))}</option>
          <option value="against" ${r.polarity === 'against' ? 'selected' : ''}>${esc(t('rule.directionAgainst'))}</option>
        </select>
      </div>

      <div class="hr-label">${esc(t('form.condition'))}</div>
      <div class="tiny muted-2" style="margin-bottom:6px">${esc(t('rule.presetHint'))}</div>
      <div class="row wrap" style="gap:6px;margin-bottom:8px">
        ${CONDITION_PRESETS.map((p) => `<button type="button" class="btn sm ghost" data-preset="${p.id}">${esc(t(p.labelKey))}</button>`).join('')}
      </div>
      <div id="cond-root" class="cond-builder"></div>
      <div id="cond-preview" class="tiny" style="color:var(--accent);margin-top:6px"></div>
      <div class="tiny muted-2" style="margin-top:6px">${esc(t('rule.conditionHint'))}</div>

      <div class="field" style="margin-top:16px"><label>${esc(t('form.advice'))}</label>
        <textarea name="advice" placeholder="${esc(t('rule.advicePh'))}">${esc(isEN() ? (localAdvice(r) || '') : (r.action?.advice || ''))}</textarea>
      </div>
      <div class="field" id="severity-wrap" ${r.type !== 'constraint' ? 'hidden' : ''}>
        <label>${esc(t('form.constraintKind'))}</label>
        <select name="constrKind">
          <option value="block" ${r.action?.kind !== 'warn' ? 'selected' : ''}>${esc(t('rule.constraintBlock'))}</option>
          <option value="warn" ${r.action?.kind === 'warn' ? 'selected' : ''}>${esc(t('rule.constraintWarn'))}</option>
        </select>
      </div>
      <div class="field"><label>${esc(t('form.changeReason'))}</label><input name="reason" placeholder="${esc(t('rule.reasonPh'))}" /></div>
    </form>
  `;

  openModal({
    title: rule ? t('rule.editTitle', { code: rule.code }) : t('rule.newTitle'),
    body,
    wide: true,
    footer: `<button class="btn ghost" data-close>${esc(t('common.cancel'))}</button>
      ${rule ? '' : `<button class="btn" data-save-publish>${esc(t('rule.savePublish'))}</button>`}
      <button class="btn primary" data-save>${rule ? esc(t('rule.saveNewVersion')) : esc(t('rule.saveDraft'))}</button>`,
    onMount: (modal, close) => {
      fillCondition($('#cond-root', modal), r.when);

      /* 人话预览 + 常用条件 + 场景折叠 */
      const previewBox = $('#cond-preview', modal);
      const refreshPreview = () => {
        if (!previewBox) return;
        const text = condPreviewText($('#cond-root', modal));
        previewBox.textContent = text ? t('rule.previewWhen', { cond: text }) : '';
      };
      refreshPreview();
      $('#cond-root', modal).addEventListener('input', refreshPreview);
      $('#cond-root', modal).addEventListener('change', refreshPreview);
      modal.querySelectorAll('[data-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const preset = CONDITION_PRESETS.find((p) => p.id === btn.dataset.preset);
          if (!preset) return;
          fillCondition($('#cond-root', modal), preset.when);
          refreshPreview();
        });
      });
      const moreBtn = $('#scope-toggle', modal);
      const extra = $('#scope-extra', modal);
      moreBtn?.addEventListener('click', () => {
        const open = !extra.hidden;
        extra.hidden = open;
        moreBtn.textContent = open ? t('rule.moreScopes') : t('rule.fewerScopes');
      });
      if (!extra?.hidden) moreBtn && (moreBtn.textContent = t('rule.fewerScopes'));

      const typeSel = $('#rule-type-sel', modal);
      typeSel.addEventListener('change', () => {
        const type = typeSel.value;
        $('#rule-polarity-wrap', modal).hidden = type !== 'score';
        $('#severity-wrap', modal).hidden = type !== 'constraint';
      });

      const collect = () => {
        const fd = new FormData($('#rule-form', modal));
        const type = fd.get('type');
        const when = readConditions($('#cond-root', modal));
        const action = type === 'constraint'
          ? { kind: fd.get('constrKind'), severity: 'high', advice: String(fd.get('advice') || '') }
          : { kind: 'advice', advice: String(fd.get('advice') || '') };
        return {
          title: fd.get('title'),
          type,
          category: fd.get('category'),
          scopes: fd.getAll('scopes'),
          weight: Number(fd.get('weight') || 0),
          priority: Number(fd.get('priority') || 50),
          effectiveFrom: fd.get('effectiveFrom'),
          source: fd.get('source'),
          rationale: fd.get('rationale'),
          polarity: type === 'score' ? fd.get('polarity') : 'for',
          when: type === 'guidance' && !when ? { kind: 'cmp', left: 'emp.status', op: '==', right: 'const:active' } : when,
          action,
          reason: fd.get('reason'),
        };
      };

      const save = async (publish) => {
        const payload = collect();
        if (!payload.title?.trim()) return toast(t('rule.titleRequired'), 'warn');
        if (!payload.scopes.length) return toast(t('rule.scopeRequired'), 'warn');
        if (payload.type !== 'guidance' && !payload.when) return toast(t('rule.conditionRequired'), 'warn');
        const res = rule
          ? await guard(api.updateRule(rule.id, payload), t('common.save'))
          : await guard(api.createRule(payload), t('rule.new'));
        if (!res) return;
        if (publish) {
          const pub = await guard(api.publishRule(res.id, payload.reason || t('rule.publish')), t('rule.publish'));
          if (!pub) return;
        }
        toast(t('common.saved'));
        close();
        onDone?.();
      };

      $('[data-save]', modal).addEventListener('click', () => save(false));
      $('[data-save-publish]', modal)?.addEventListener('click', () => save(true));
    },
  });
}

function localAdvice(rule) {
  if (!isEN()) return rule.action?.advice || '';
  const adviceEn = {
    'R-001': 'Move to the promotion review: prepare 3 months of performance evidence and a project retrospective.',
    'R-002': 'Tenure satisfies the promotion application requirement.',
    'R-003': 'Do not start promotion while a PIP is open; reapply after the improvement is signed off.',
    'R-004': 'An unresolved disciplinary record blocks promotion, salary change and recognition. Close the case first.',
    'R-005': 'A drop of more than 8 points warrants a performance conversation and explicit goals before any incentive decision.',
    'R-101': 'Meets the performance threshold for the annual salary review; propose an increase within budget.',
    'R-102': 'Already high in the pay band; prefer non-cash incentives (equity, training, level).',
    'R-201': 'Start a 30/60/90-day plan: 3 measurable goals, weekly review with the manager.',
    'R-202': 'Include attendance improvement in the plan and confirm it in writing.',
    'R-203': 'Performance is trending up; prefer informal coaching to a formal PIP.',
    'R-301': 'High flight risk: hold a retention conversation before a transfer or recognition decision.',
    'R-302': 'Before termination, complete training or reassignment and be able to prove continued inability to perform; give 30 days written notice or pay in lieu, and keep all records.',
    'R-304': 'Upward trend can support a recognition nomination.',
    'R-305': 'Above 106 on average: a strong candidate for the quarterly award.',
    'R-310': 'Does not meet the "trained or reassigned and still unable" standard; choose the PIP path instead.',
    'R-401': 'Before deciding, verify: (1) the last 3 months of KPI evidence, (2) any open disciplinary case or complaint, (3) a joint conversation with the manager and HRBP.',
    'R-402': 'The plan needs the employee signature, goals, period, coach and acceptance criteria, filed to the employee record.',
  };
  return adviceEn[rule.code] || rule.action?.advice || '';
}

/* ── 版本历史 ── */

async function openVersions(rule, onDone) {
  const res = await guard(api.rule(rule.id), t('rule.versions'));
  if (!res) return;
  const body = `
    <div class="card tight" style="margin-bottom:14px">
      <div class="row between">
        <div>
          <div style="font-weight:600">${esc(localRule(res.rule, 'title'))} <span class="mono tiny muted-2">${esc(res.rule.code)}</span></div>
          <div class="tiny muted-2">${esc(t('rule.currentV', { v: res.rule.version, status: ruleStatusWord(res.rule.status), time: fmt.datetime(res.rule.updatedAt) }))}</div>
        </div>
        ${ruleStatusPill(res.rule.status)}
      </div>
    </div>
    <div class="col" style="gap:10px">
      ${res.versions.map((v, i) => `
        <div class="card tight" style="background:rgba(37,99,235,.04)">
          <div class="row between">
            <div class="row" style="gap:8px">
              <span class="score-dot" style="width:auto;padding:0 10px;font-size:11px">v${v.version}</span>
              ${pill(actionLabel(v.action), v.action === 'publish' ? 'good' : v.action === 'delete' ? 'bad' : 'neutral')}
              <span class="tiny muted-2">${esc(t('rule.versionActor', { time: fmt.datetime(v.at), actor: v.actor }))}</span>
              ${i === 0 ? pill(t('rule.latest'), 'info') : ''}
            </div>
            <button class="btn sm ghost" data-rollback="${esc(v.id)}" ${i === 0 ? 'disabled' : ''}>${esc(t('rule.rollback'))}</button>
          </div>
          <div class="tiny" style="margin-top:4px">${esc(t('rule.changeReason'))}${esc(v.reason || '—')}</div>
          ${v.changes?.length ? `
            <details class="fold"><summary>${esc(t('rule.changesN', { n: v.changes.length }))}</summary>
              <div class="col" style="gap:4px;margin-top:6px">
                ${v.changes.map((c) => `<div class="tiny mono" style="color:var(--muted)">${esc(c.field)}: ${esc(JSON.stringify(c.from))} → ${esc(JSON.stringify(c.to))}</div>`).join('')}
              </div>
            </details>` : ''}
        </div>`).join('')}
    </div>
  `;
  openModal({
    title: t('rule.versionTitle'),
    body,
    wide: true,
    onMount: (modal, close) => {
      modal.querySelectorAll('[data-rollback]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!(await confirmModal({ title: t('rule.rollbackTitle'), message: t('rule.rollbackMsg'), okText: t('rule.rollbackOk') }))) return;
          const r2 = await guard(api.rollbackRule(rule.id, btn.dataset.rollback, t('rule.rollback')), t('rule.rollback'));
          if (r2) {
            toast(t('rule.rollbackDone', { v: r2.version }));
            close();
            onDone?.();
          }
        });
      });
    },
  });
}

function ruleStatusWord(status) {
  return status === 'active' ? t('rule.active') : status === 'draft' ? t('rule.draft') : t('rule.archived');
}

function actionLabel(action) {
  const key = `rule.actionLabel.${action}`;
  const v = t(key);
  return v === key ? action : v;
}

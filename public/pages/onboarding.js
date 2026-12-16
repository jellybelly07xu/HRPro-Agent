import { api, guard } from '../lib/api.js';
import { $, $$, esc, openModal, toast } from '../lib/ui.js';
import { scopeLabel, t } from '../lib/i18n.js';
import { getPolicy } from '../lib/policy.js';
import { openFeishuGuide } from './feishu-guide.js';

/**
 * 首次配置向导（三步，不再有单独的欢迎页）：
 *  1 管理规则：套用模板 / 自选+自写 / 上传制度文件
 *  2 员工信息：Excel / 飞书 / 稍后
 *  3 公司与我：公司信息、我的资料、第一位审核人
 */

let S = null;
const FILE_ACCEPT = '.docx,.md,.markdown,.txt,.csv,.json,.xlsx,.xls';

export async function maybeOpenOnboarding(ctx) {
  const meta = await guard(api.meta(), t('page.overview'));
  if (!meta || meta.onboarding?.done) return false;
  openOnboarding(ctx, meta);
  return true;
}

export function openOnboarding(ctx, meta) {
  S = {
    step: 1,
    mode: '',            // 规则来源：template / pick / file
    templates: [],       // 总库列表
    picked: new Set(),   // 自选勾选的 code
    custom: '',          // 自写规则文本
    parsed: null,        // 文件解析结果
    fileName: '',
    rulesDone: false,
    rulesCount: 0,
    recommended: false,
    employeesDone: false,
    employeesCount: 0,
    company: meta?.company || '',
    hrOwner: '',
    myName: '',
    myTitle: '',
    reviewerName: '',
    reviewerTitle: '',
    reviewerEmail: '',
    busy: false,
    identitySaved: false,
    kpiDims: null,       // 评分维度与权重（来自设置，可改）
  };

  const { modal, close } = openModal({
    title: t('ob.title'),
    body: '<div id="ob-body"></div>',
    wide: true,
    footer: '<div id="ob-foot"></div>',
    onClose: () => { S = null; },
  });

  const totalSteps = 3;
  // 预取评分维度，供第 1 步填写权重；失败则用默认五维
  (async () => {
    try {
      const info = await api.kpiScoring();
      if (info?.dimensions?.length) {
        S.kpiDims = info.dimensions.map((d) => ({ key: d.key, label: d.label, weight: d.weight }));
        render();
      }
    } catch { /* 用默认值 */ }
  })();
  const render = () => {
    $('#ob-body', modal).innerHTML = bodyHtml();
    $('#ob-foot', modal).innerHTML = footHtml();
    bind(modal, close, render);
  };
  render();

  async function ensureTemplates() {
    if (S.templates.length) return;
    const res = await guard(api.ruleTemplates(), t('ob.useTemplate'));
    if (res) S.templates = res.items || [];
  }

  function bodyHtml() {
    const stepLabels = [t('ob.identity'), t('ob.step2'), t('ob.step3')];
    const stepper = `
      <div class="steps mb">
        ${stepLabels.map((label, i) => `<div class="step ${S.step >= i + 1 ? 'done' : ''}">${esc(label)}</div>`).join('')}
      </div>`;

    if (S.step === 1) return `${stepper}${identityStep()}`;
    if (S.step === 2) return `${stepper}${rulesStep()}`;
    return `${stepper}${employeesStep()}`;
  }

  /* ── 第 1 步：规则 ── */

  function rulesStep() {
    const tplCount = S.templates.length || 17;
    const pickerOpen = S.mode === 'pick';
    const fileOpen = S.mode === 'file';

    return `
      <div class="tiny muted" style="margin-bottom:12px">${esc(t('ob.rulesIntro'))}</div>

      <div class="col" style="gap:10px">
        <div class="rule-card">
          <div class="row between">
            <div>
              <div style="font-weight:600;font-size:13.5px">${esc(t('ob.optTemplate'))}</div>
              <div class="tiny muted-2">${esc(t('ob.optTemplateDesc', { n: tplCount }))}</div>
            </div>
            <button class="btn sm" data-act="apply-template" ${S.rulesDone ? 'disabled' : ''}>${esc(t('ob.applyTemplate'))}</button>
          </div>
          ${S.rulesDone && S.mode === 'template' ? `<div class="tiny" style="color:var(--good)">${esc(t('ob.rulesApplied', { n: S.rulesCount }))}</div>` : ''}
        </div>

        <div class="rule-card">
          <div class="row between">
            <div>
              <div style="font-weight:600;font-size:13.5px">${esc(t('ob.optPick'))}</div>
              <div class="tiny muted-2">${esc(t('ob.optPickDesc'))}</div>
            </div>
            <button class="btn sm ${pickerOpen ? 'primary' : ''}" data-act="open-pick">${esc(pickerOpen ? t('common.close') : t('ob.openPick'))}</button>
          </div>
          ${pickerOpen ? pickerHtml() : ''}
          ${S.rulesDone && S.mode === 'pick' ? `<div class="tiny" style="color:var(--good)">${esc(t('ob.rulesMixed', { n: S.rulesCount }))}</div>` : ''}
        </div>

        <div class="rule-card">
          <div class="row between">
            <div>
              <div style="font-weight:600;font-size:13.5px">${esc(t('ob.optFile'))}</div>
              <div class="tiny muted-2">${esc(t('ob.optFileDesc'))}</div>
            </div>
            <button class="btn sm ${fileOpen ? 'primary' : ''}" data-act="open-file">${esc(fileOpen ? t('common.close') : t('ob.chooseFile'))}</button>
          </div>
          <input type="file" id="ob-rule-file" accept="${FILE_ACCEPT}" hidden />
          ${fileOpen ? fileHtml() : ''}
          ${S.rulesDone && S.mode === 'file' ? `<div class="tiny" style="color:var(--good)">${esc(t('ob.rulesFromFile', { n: S.rulesCount }))}</div>` : ''}
        </div>
      </div>

      ${S.rulesDone ? `<div class="row wrap" style="gap:8px;margin-top:12px">
        <button class="btn sm" data-act="download-doc">${esc(t('ob.downloadDoc'))}</button>
        <span class="tiny muted-2">${esc(t('ob.downloadDocHint'))}</span>
      </div>` : ''}
    `;
  }

  function pickerHtml() {
    if (!S.templates.length) return `<div class="tiny muted-2" style="margin-top:8px">${esc(t('common.loadingPage'))}</div>`;
    const groups = new Map();
    for (const tpl of S.templates) {
      const key = tpl.category || '其他';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(tpl);
    }
    return `
      <div style="margin-top:10px">
        <div class="row between" style="margin-bottom:6px">
          <span class="tiny muted-2">${esc(t('ob.pickHint'))}</span>
          <span class="row" style="gap:6px">
            <button class="btn sm ghost" data-act="pick-all">${esc(t('common.all'))}</button>
            <button class="btn sm ghost" data-act="pick-none">${esc(t('common.clear'))}</button>
          </span>
        </div>
        <div style="max-height:220px;overflow:auto;border:1px solid var(--line-soft);border-radius:10px;padding:8px 10px">
          ${[...groups.entries()].map(([cat, list]) => `
            <div class="tiny" style="color:var(--muted);margin:6px 0 4px">${esc(cat)}</div>
            ${list.map((tpl) => `
              <label class="check" style="display:flex;gap:8px;align-items:flex-start;padding:3px 0">
                <input type="checkbox" data-pick="${esc(tpl.code)}" ${S.picked.has(tpl.code) ? 'checked' : ''} />
                <span style="min-width:0">
                  <span style="font-size:12.5px">${esc(tpl.title)}</span>
                  <span class="tiny muted-2"> · ${(tpl.scopes || []).map((x) => scopeLabel(x, true)).join('/')}</span>
                </span>
              </label>`).join('')}
          `).join('')}
        </div>
        <div class="field" style="margin-top:10px">
          <label>${esc(t('ob.customLabel'))}</label>
          <textarea id="ob-custom" placeholder="${esc(t('ob.customPh'))}" style="min-height:72px">${esc(S.custom)}</textarea>
          <span class="help">${esc(t('ob.customHint'))}</span>
        </div>
        <button class="btn primary" data-act="build-pick">${esc(t('ob.build'))}</button>
      </div>`;
  }

  function fileHtml() {
    return `
      <div style="margin-top:10px">
        <div class="row" style="gap:8px">
          <button class="btn sm" data-act="choose-rule-file">${esc(t('ob.chooseFile'))}</button>
          <span class="tiny muted-2">${esc(t('ob.fileHint'))}</span>
        </div>
        ${S.parsed ? `
          <div class="tiny" style="margin-top:8px;color:var(--good)">${esc(t('ob.parsedN', { n: S.parsed.count, f: S.fileName }))}</div>
          <div style="max-height:200px;overflow:auto;border:1px solid var(--line-soft);border-radius:10px;padding:8px 10px;margin-top:6px">
            ${S.parsed.suggestions.slice(0, 60).map((s, i) => `
              <label class="check" style="display:flex;gap:8px;align-items:flex-start;padding:4px 0">
                <input type="checkbox" data-clause="${i}" checked />
                <span style="min-width:0">
                  <span style="font-size:12.5px;font-weight:600">${esc(s.title)}</span>
                  <span class="tiny muted-2" style="display:block">${esc(s.body.slice(0, 90))}${s.body.length > 90 ? '…' : ''}</span>
                </span>
              </label>`).join('')}
          </div>
          <div class="row" style="gap:8px;margin-top:8px">
            <button class="btn primary" data-act="import-clauses">${esc(t('ob.importClauses'))}</button>
            <span class="tiny muted-2">${esc(t('ob.importClausesHint'))}</span>
          </div>` : ''}
      </div>`;
  }

  /* ── 第 2 步：员工 ── */

  function employeesStep() {
    return `
      <div class="tiny muted" style="margin-bottom:12px">${esc(t('ob.empIntro'))}</div>
      <div class="col" style="gap:10px">
        <div class="rule-card">
          <div class="row between">
            <div>
              <div style="font-weight:600;font-size:13.5px">${esc(t('ob.uploadEmp'))}</div>
              <div class="tiny muted-2">${esc(t('ob.uploadEmpDesc'))}</div>
            </div>
            <div class="row" style="gap:6px">
              <button class="btn sm ghost" data-act="emp-template">${esc(t('ob.downloadTemplate'))}</button>
              <button class="btn sm primary" data-act="upload-emp" ${S.busy ? 'disabled' : ''}>${esc(t('ob.chooseFile'))}</button>
            </div>
          </div>
          <input type="file" id="ob-emp-file" accept=".xlsx,.xls,.csv,.json" hidden />
          ${S.employeesDone ? `<div class="tiny" style="color:var(--good)">${esc(t('ob.empImported', { n: S.employeesCount }))}</div>` : ''}
        </div>

        <div class="rule-card">
          <div class="row between">
            <div>
              <div style="font-weight:600;font-size:13.5px">${esc(t('ob.feishu'))}</div>
              <div class="tiny muted-2">${esc(t('ob.feishuDesc'))}</div>
            </div>
            <div class="row" style="gap:6px">
              <button class="btn sm ghost" data-act="feishu-config">${esc(t('ob.feishuConfig'))}</button>
              <button class="btn sm" data-act="feishu-import" ${S.busy ? 'disabled' : ''}>${esc(t('ob.feishuImport'))}</button>
            </div>
          </div>
          <div class="tiny muted-2" style="margin-top:4px">${esc(t('ob.feishuHint'))}</div>
        </div>

        <div class="rule-card">
          <div class="row between">
            <div>
              <div style="font-weight:600;font-size:13.5px">${esc(t('ob.empLater'))}</div>
              <div class="tiny muted-2">${esc(t('ob.empLaterDesc'))}</div>
            </div>
            <button class="btn sm ghost" data-act="skip-emp">${esc(t('ob.doLater'))}</button>
          </div>
        </div>
      </div>`;
  }

  /* ── 第 1 步：身份信息 ── */

  function identityStep() {
    return `
      <div class="tiny muted" style="margin-bottom:12px">${esc(t('ob.identityIntro'))}</div>
      <div class="form-grid">
        <div class="field"><label>${esc(t('set.company'))}</label>
          <input id="ob-company" value="${esc(S.company)}" placeholder="${esc(t('ob.companyPh'))}" /></div>
        <div class="field"><label>${esc(t('set.hrOwner'))}</label>
          <input id="ob-hr" value="${esc(S.hrOwner)}" placeholder="${esc(t('ob.hrOwnerPh'))}" /></div>
      </div>

      <div class="hr-label">${esc(t('ob.weightsTitle'))}</div>
      <div class="tiny muted-2" style="margin-bottom:8px">${esc(t('ob.weightsDesc'))}</div>
      <div class="row wrap" style="gap:10px;align-items:flex-end">
        ${weightDims().map((d) => `
          <label class="field" style="margin:0;width:88px">
            <span class="tiny muted-2">${esc(d.label)}</span>
            <input type="number" min="0" max="100" data-w="${esc(d.key)}" value="${esc(d.weight)}" />
          </label>`).join('')}
        <button class="btn sm ghost" data-act="suggest-weights" style="margin-bottom:2px">${esc(t('ob.weightSuggest'))}</button>
      </div>
      <div id="ob-weight-out" class="tiny muted-2" style="margin-top:6px"></div>

      <div class="hr-label">${esc(t('ob.meTitle'))}</div>
      <div class="tiny muted-2" style="margin-bottom:10px">${esc(t('ob.meDesc'))}</div>
      <div class="form-grid">
        <div class="field"><label>${esc(t('common.name'))}</label><input id="ob-me-name" value="${esc(S.myName)}" /></div>
        <div class="field"><label>${esc(t('set.reviewerTitle'))}</label><input id="ob-me-title" value="${esc(S.myTitle)}" placeholder="${esc(t('set.reviewerTitlePh'))}" /></div>
      </div>
      <div class="hr-label">${esc(t('ob.reviewerTitle'))}</div>
      <div class="tiny muted-2" style="margin-bottom:10px">${esc(t('ob.reviewerDesc'))}</div>
      <div class="form-grid">
        <div class="field"><label>${esc(t('form.name'))}</label><input id="ob-rev-name" value="${esc(S.reviewerName)}" /></div>
        <div class="field"><label>${esc(t('set.reviewerTitle'))}</label><input id="ob-rev-title" value="${esc(S.reviewerTitle)}" placeholder="${esc(t('set.reviewerTitlePh'))}" /></div>
        <div class="field full"><label>${esc(t('form.email'))}</label><input id="ob-rev-email" value="${esc(S.reviewerEmail)}" /></div>
      </div>`;
  }

  /** 权重维度：优先用已保存的设置，没有就用默认五维 */
  function weightDims() {
    if (S.kpiDims?.length) return S.kpiDims;
    return [
      { key: 'performance', label: t('field.kpi.radar.performance') || '业绩产出', weight: 30 },
      { key: 'ability', label: t('field.kpi.radar.ability') || '专业能力', weight: 20 },
      { key: 'collaboration', label: t('field.kpi.radar.collaboration') || '协作沟通', weight: 20 },
      { key: 'attendance', label: t('field.kpi.radar.attendance') || '出勤纪律', weight: 15 },
      { key: 'growth', label: t('field.kpi.radar.growth') || '成长潜力', weight: 15 },
    ];
  }

  const collectWeights = (modal) => {
    const dims = weightDims().map((d) => ({
      key: d.key,
      label: d.label,
      weight: Number($(`[data-w="${d.key}"]`, modal)?.value ?? d.weight) || 0,
    }));
    return dims;
  };

  /* ── 底部按钮 ── */

  function footHtml() {
    const left = S.step > 1
      ? `<button class="btn ghost" data-act="back">${esc(t('ob.back'))}</button>`
      : `<button class="btn ghost" data-act="exit">${esc(t('ob.exit'))}</button>`;
    const skipLabel = S.step === 1 ? t('ob.skipIdentity') : t('ob.skipStep');
    const right = S.step < totalSteps
      ? `<button class="btn" data-act="skip-step">${esc(skipLabel)}</button>
         <button class="btn primary" data-act="next">${esc(t('ob.next'))} →</button>`
      : `<button class="btn primary" data-act="finish" ${S.busy ? 'disabled' : ''}>${esc(t('ob.finish'))}</button>`;
    return `<div class="row between" style="width:100%">
      <div>${left}</div>
      <div class="row" style="gap:8px"><span class="tiny muted-2">${esc(t('ob.stepOf3', { n: S.step }))}</span>${right}</div>
    </div>`;
  }

  /* ── 事件绑定 ── */

  function bind(modal, close, rerender) {
    const on = (sel, evt, fn) => $(sel, modal)?.addEventListener(evt, fn);
    const onAll = (sel, fn) => $$(sel, modal).forEach((el) => el.addEventListener('change', fn));

    /* 身份信息：离开第 1 步时先落库，避免用户在后面退出导致资料丢失 */
    const captureIdentity = () => {
      S.company = $('#ob-company', modal)?.value.trim() ?? S.company;
      S.hrOwner = $('#ob-hr', modal)?.value.trim() ?? S.hrOwner;
      S.myName = $('#ob-me-name', modal)?.value.trim() ?? S.myName;
      S.myTitle = $('#ob-me-title', modal)?.value.trim() ?? S.myTitle;
      S.reviewerName = $('#ob-rev-name', modal)?.value.trim() ?? S.reviewerName;
      S.reviewerTitle = $('#ob-rev-title', modal)?.value.trim() ?? S.reviewerTitle;
      S.reviewerEmail = $('#ob-rev-email', modal)?.value.trim() ?? S.reviewerEmail;
    };

    const saveIdentity = async () => {
      if (!S.identitySaved && (S.company || S.hrOwner)) {
        await guard(api.saveSettings({ company: S.company, hrOwner: S.hrOwner }), t('set.save'));
      }
      // 权重：用户填了就用用户的（总量归一到 100）
      if (!S.identitySaved) {
        const dims = collectWeights(modal);
        if (dims.some((d) => d.weight > 0)) {
          await guard(api.saveSettings({ kpi: { dimensions: dims } }), t('ob.weightsTitle'));
        }
      }
      if (!S.identitySaved && (S.myName || S.myTitle)) {
        await guard(api.saveMe({ me: { name: S.myName, title: S.myTitle } }), t('set.save'));
      }
      if (!S.identitySaved && S.reviewerName) {
        await guard(api.saveReviewer({
          name: S.reviewerName, title: S.reviewerTitle, email: S.reviewerEmail, roles: [],
        }), t('set.reviewerSaved'));
      }
      S.identitySaved = true;
      ctx.refreshShell?.();
    };

    const goNext = async () => {
      if (S.step === 1) {
        captureIdentity();
        await saveIdentity();
        S.step = 2;
        rerender();
        return;
      }
      if (S.step === 2) { S.step = 3; rerender(); }
    };

    on('[data-act="next"]', 'click', goNext);
    on('[data-act="skip-step"]', 'click', goNext);
    on('[data-act="back"]', 'click', () => { if (S.step > 1) { S.step -= 1; rerender(); } });
    on('[data-act="exit"]', 'click', () => close());

    /* 权重：让系统按数据推荐（无大模型时用规则推荐） */
    on('[data-act="suggest-weights"]', 'click', async () => {
      const res = await guard(api.suggestWeights({ useLLM: true }), t('ob.weightSuggest'));
      const box = $('#ob-weight-out', modal);
      if (!res || !box) return;
      $$('[data-w]', modal).forEach((input) => {
        const key = input.dataset.w;
        if (res.weights?.[key] !== undefined) input.value = res.weights[key];
      });
      S.kpiDims = weightDims().map((d) => ({ ...d, weight: Number($(`[data-w="${d.key}"]`, modal)?.value ?? d.weight) || 0 }));
      box.innerHTML = `
        <div>${esc(res.source === 'llm' ? t('ob.weightFromLlm') : t('ob.weightFromRule'))}</div>
        ${(res.rationale || []).slice(0, 3).map((r) => `<div>· ${esc(r)}</div>`).join('')}`;
    });

    /* 规则：全量模板 */
    on('[data-act="apply-template"]', 'click', async () => {
      const res = await guard(api.applyRuleTemplates([]), t('ob.applyTemplate'));
      if (!res) return;
      S.mode = 'template';
      S.rulesDone = true;
      S.rulesCount = res.applied;
      toast(t('ob.rulesApplied', { n: res.applied }));
      rerender();
    });

    /* 规则：自选 + 自写 */
    on('[data-act="open-pick"]', 'click', async () => {
      if (S.mode === 'pick') { S.mode = ''; rerender(); return; }
      S.mode = 'pick';
      rerender();
      await ensureTemplates();
      rerender();
    });
    onAll('[data-pick]', (e) => {
      if (e.target.checked) S.picked.add(e.target.dataset.pick);
      else S.picked.delete(e.target.dataset.pick);
    });
    on('[data-act="pick-all"]', 'click', () => {
      S.templates.forEach((tpl) => S.picked.add(tpl.code));
      rerender();
    });
    on('[data-act="pick-none"]', 'click', () => { S.picked.clear(); rerender(); });
    on('[data-act="build-pick"]', 'click', async () => {
      const custom = ($('#ob-custom', modal)?.value || '').trim();
      const codes = [...S.picked];
      const lines = custom ? await parseCustomRules(custom) : [];
      if (!codes.length && !lines.length) return toast(t('ob.pickEmpty'), 'warn');

      S.busy = true;
      rerender();

      let applied = 0;
      if (codes.length) {
        const res = await guard(api.applyRuleTemplates(codes), t('ob.build'));
        if (res) applied = res.applied;
      }
      let customCreated = 0;
      if (lines.length) {
        const res = await guard(api.importRuleText({
          items: lines,
          sourceName: t('ob.customSource'),
        }), t('ob.build'));
        if (res) customCreated = res.created;
      }
      S.busy = false;
      S.rulesDone = applied + customCreated > 0;
      S.rulesCount = applied + customCreated;
      S.mode = 'pick';
      toast(t('ob.rulesMixed', { n: S.rulesCount }));
      rerender();
    });

    /* 规则：上传文件 */
    on('[data-act="open-file"]', 'click', () => {
      S.mode = S.mode === 'file' ? '' : 'file';
      rerender();
    });
    on('[data-act="choose-rule-file"]', 'click', () => $('#ob-rule-file', modal)?.click());
    on('#ob-rule-file', 'change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      S.fileName = file.name;
      const res = await guard(parseRuleFile(file), t('ob.optFile'));
      if (!res) return;
      S.parsed = res;
      rerender();
    });
    on('[data-act="import-clauses"]', 'click', async () => {
      const checked = $$('[data-clause]', modal).filter((el) => el.checked).map((el) => Number(el.dataset.clause));
      const items = checked.map((i) => S.parsed.suggestions[i]).filter(Boolean);
      if (!items.length) return toast(t('ob.noClausePicked'), 'warn');
      const res = await guard(api.importRuleText({ items, sourceName: S.fileName }), t('ob.importClauses'));
      if (!res) return;
      S.rulesDone = true;
      S.rulesCount = res.created;
      toast(t('ob.rulesFromFile', { n: res.created }));
      rerender();
    });
    on('[data-act="download-doc"]', 'click', () => downloadRuleDoc());

    /* 员工 */
    on('[data-act="emp-template"]', 'click', () => downloadEmployeeTemplate());
    on('[data-act="upload-emp"]', 'click', () => $('#ob-emp-file', modal)?.click());
    on('#ob-emp-file', 'change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      S.busy = true;
      rerender();
      const res = await guard(importSpreadsheet(file), t('ob.uploadEmp'));
      S.busy = false;
      if (res) {
        S.employeesDone = true;
        S.employeesCount = res.created + res.updated;
        toast(t('ob.empImported', { n: S.employeesCount }));
        ctx.refreshShell?.();
      }
      rerender();
    });
    on('[data-act="feishu-config"]', 'click', () => openFeishuGuide({
      onConfigure: () => { close(); ctx.navigate('#/settings'); toast(t('ob.feishuGoSettings'), 'warn', 4200); },
    }));
    on('[data-act="feishu-import"]', 'click', async () => {
      const status = await guard(api.feishuStatus(), t('ob.feishu'));
      if (!status?.configured) {
        openFeishuGuide({
          reason: t('ob.feishuNotReady'),
          onConfigure: () => { close(); ctx.navigate('#/settings'); toast(t('ob.feishuGoSettings'), 'warn', 4200); },
        });
        return;
      }
      S.busy = true;
      rerender();
      const res = await guard(api.feishuImport(), t('ob.feishuImport'));
      S.busy = false;
      if (res) {
        S.employeesDone = true;
        S.employeesCount = res.fetched;
        toast(t('ob.empImported', { n: res.fetched }));
        ctx.refreshShell?.();
      }
      rerender();
    });
    on('[data-act="skip-emp"]', 'click', () => { S.step = 3; rerender(); });

    /* 完成（第 3 步：员工） */
    on('[data-act="finish"]', 'click', async () => {
      S.busy = true;
      rerender();
      await saveIdentity();
      await guard(api.completeOnboarding({
        skippedRules: !S.rulesDone,
        skippedEmployees: !S.employeesDone,
      }), t('ob.finish'));
      S.busy = false;
      close();
      toast(t('ob.done'));
      await ctx.refreshShell?.();
      ctx.rerender?.();
    });
  }
}

/* ── 工具函数 ── */

/** 手写规则文本 → 条款：解析规则在服务端（/api/rules/parse-custom），这里只做请求封装 */
export async function parseCustomRules(text) {
  const res = await api.parseCustomRules(text);
  return res?.items || [];
}

/** 读取制度文件：xlsx 由浏览器解析成文本，其余交给服务端 */
async function parseRuleFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const { ensureXLSXLib } = await import('../lib/assets.js');
    const XLSX = await ensureXLSXLib();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const text = wb.SheetNames.map((sheetName) => {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '' });
      return rows.map((r) => r.join(' ')).join('\n');
    }).join('\n\n');
    return api.parseRuleText({ filename: file.name, text });
  }
  const buf = await file.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  const base64 = btoa(binary);
  return api.parseRuleFile({ filename: file.name, base64 });
}

function downloadRuleDoc() {
  return (async () => {
    const res = await guard(api.ruleDocument(true), t('ob.downloadDoc'));
    if (!res) return;
    const blob = new Blob([res.markdown], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const today = new Date().toISOString().slice(0, 10);
    a.download = `人力资源规则文档_${today}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast(t('ob.docDownloaded', { n: res.count }));
  })();
}

async function importSpreadsheet(file) {
  const { ensureXLSXLib } = await import('../lib/assets.js');
  const XLSX = await ensureXLSXLib();
  const buf = await file.arrayBuffer();
  let rows;
  if (file.name.toLowerCase().endsWith('.json')) {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(buf));
    rows = Array.isArray(parsed) ? parsed : parsed.rows || parsed.employees || [];
  } else {
    const wb = XLSX.read(buf, { type: 'array', cellDates: true });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  }
  if (!rows.length) throw new Error('empty');
  const res = await api.importData({ rows, mode: 'auto', commit: true });
  return res.summary;
}

function downloadEmployeeTemplate() {
  const rows = [
    getPolicy().importColumns || [],
    ['E1001', '张三', '研发中心', '后端工程师', 'P6', '2023-04-12', 'active', '22000', '55', '全职', '李四', 'zhangsan@example.com', '13800000000', '核心模块', '示例行，可删除'],
  ];
  const csv = '\uFEFF' + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = '员工档案模板.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

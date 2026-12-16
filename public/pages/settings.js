import { api, guard } from '../lib/api.js';
import {
  showLoadError,
  $, $$, confirmModal, emptyState, esc, fmt, openModal, pill, toast,
} from '../lib/ui.js';
import { auditSummary as localSummary, isEN, scopeLabel, t } from '../lib/i18n.js';
import { openOnboarding } from './onboarding.js';
import { openFeishuGuide } from './feishu-guide.js';

export async function renderSettings(view, ctx) {
  const [settings, reviewers, audit] = await Promise.all([
    guard(api.settings(), t('page.settings')),
    guard(api.reviewers(), t('set.reviewers')),
    guard(api.audit({ limit: 200 }), t('set.audit')),
  ]);
  if (!settings) return showLoadError(view);
  const llm = settings.llm || {};
  const feishu = settings.feishu || {};
  const revs = reviewers?.items || [];
  const logs = audit?.items || [];

  view.innerHTML = `
    <div class="grid split mb">
      <div class="card">
        <div class="card-head"><h3>${esc(t('set.companyKpi'))}</h3><span class="hint">${esc(t('set.companyKpiHint'))}</span></div>
        <div class="form-grid">
          <div class="field"><label>${esc(t('set.company'))}</label><input id="set-company" value="${esc(settings.company)}" /></div>
          <div class="field"><label>${esc(t('set.hrOwner'))}</label><input id="set-hr" value="${esc(settings.hrOwner || '')}" /></div>
          <div class="field"><label>${esc(t('set.monthTarget'))}</label><input type="number" id="set-target" value="${esc(settings.kpi?.monthTarget ?? 100)}" /></div>
        </div>
        <div class="hr-label">${esc(t('set.dimensions'))}</div>
        <div id="dim-list" class="col" style="gap:8px">
          ${(settings.kpi?.dimensions || []).map((d, i) => `
            <div class="cond-row" data-dim="${i}" style="grid-template-columns:1fr 90px auto">
              <input class="dim-label" value="${esc(dimLabel(d))}" />
              <input class="dim-weight" type="number" value="${esc(d.weight)}" />
              <span class="tiny muted-2 mono">${esc(d.key)}</span>
            </div>`).join('')}
        </div>
        <div class="row between wrap" style="margin-top:8px;gap:8px">
          <span class="tiny muted-2">${esc(t('set.dimensionHint'))}</span>
          <button class="btn sm ghost" id="set-suggest">${esc(t('set.suggestWeights'))}</button>
        </div>
        <div id="set-suggest-out" class="col" style="gap:4px;margin-top:6px"></div>
        <details class="fold" style="margin-top:10px">
          <summary>${esc(t('set.scoringDetail'))}</summary>
          <div class="col" style="gap:6px;margin-top:8px" id="set-scoring-detail">
            <div class="tiny muted-2">${esc(t('common.loading'))}</div>
          </div>
        </details>
        <div class="row" style="justify-content:flex-end;margin-top:14px">
          <button class="btn primary" id="set-save">${esc(t('set.save'))}</button>
        </div>
      </div>

      <div class="col" style="gap:16px">
        <div class="card">
          <div class="card-head"><h3>${esc(t('set.llmCard'))}</h3>
            <span class="hint">${llm.configured ? pill(t('set.llmOn'), 'good') : pill(t('set.llmOff'), 'neutral')}</span>
          </div>
          <div class="tiny muted" style="margin-bottom:12px">${esc(t('set.llmHelp'))}</div>
          <div class="field">
            <label class="row between">${esc(t('set.llmEnable'))}
              <span class="switch"><input type="checkbox" id="llm-enabled" ${llm.enabled ? 'checked' : ''} /><i></i></span>
            </label>
          </div>
          <div class="field"><label>${esc(t('set.llmEndpoint'))}</label>
            <input id="llm-base" value="${esc(llm.baseURL || 'https://api.deepseek.com/v1')}" placeholder="https://api.deepseek.com/v1" /></div>
          <div class="field"><label>${esc(t('set.llmModel'))}</label>
            <input id="llm-model" value="${esc(llm.model || 'deepseek-chat')}" placeholder="deepseek-chat" /></div>
          <div class="field"><label>${esc(t('set.llmKey'))}</label>
            <input type="password" id="llm-key" value="" placeholder="${esc(llm.apiKeyMasked || 'sk-…')}" />
            <span class="help">${esc(t('set.llmKeyHint'))}</span>
          </div>
          <div class="field">
            <label>${esc(t('set.llmPrompt'))}</label>
            <textarea id="llm-prompt" style="min-height:110px;font-family:var(--mono);font-size:11.5px" placeholder="${esc(t('set.llmPromptPh'))}">${esc(llm.systemPrompt || '')}</textarea>
            <span class="help">${esc(t('set.llmPromptHint'))}</span>
          </div>
          <div class="row wrap" style="gap:8px;margin-bottom:10px">
            <button class="btn sm ghost" id="llm-prompt-view">${esc(t('set.llmPromptView'))}</button>
            <button class="btn sm ghost" id="llm-prompt-reset">${esc(t('set.llmPromptReset'))}</button>
          </div>
          <div class="row" style="gap:8px">
            <button class="btn" id="llm-save">${esc(t('set.llmSaveTest'))}</button>
            <button class="btn ghost" id="llm-test">${esc(t('set.llmTest'))}</button>
          </div>
          <div id="llm-result" class="tiny" style="margin-top:10px"></div>
        </div>

        <div class="card">
          <div class="card-head"><h3>${esc(t('set.feishuTitle'))}</h3>
            <span class="hint">${feishu.configured ? pill(t('set.llmOn'), 'good') : pill(t('set.feishuNotConfigured'), 'neutral')}</span>
          </div>
          <div class="tiny muted" style="margin-bottom:12px">${esc(t('set.feishuDesc'))}</div>
          <div class="field"><label>${esc(t('set.feishuAppId'))}</label>
            <input id="fs-appid" value="${esc(feishu.appId || '')}" placeholder="cli_xxxxxxxx" /></div>
          <div class="field"><label>${esc(t('set.feishuSecret'))}</label>
            <input type="password" id="fs-secret" value="" placeholder="${esc(feishu.appSecretMasked || 'App Secret')}" />
            <span class="help">${esc(t('set.llmKeyHint'))}</span>
          </div>
          <div class="field"><label>${esc(t('set.feishuBase'))}</label>
            <input id="fs-base" value="${esc(feishu.baseURL || 'https://open.feishu.cn')}" /></div>
          <div class="row wrap" style="gap:8px">
            <button class="btn" id="fs-save">${esc(t('set.feishuSave'))}</button>
            <button class="btn ghost" id="fs-test">${esc(t('set.feishuTest'))}</button>
            <button class="btn ghost" id="fs-preview">${esc(t('set.feishuPreview'))}</button>
            <button class="btn primary" id="fs-sync">${esc(t('set.feishuSync'))}</button>
            <button class="btn ghost" id="fs-guide">${esc(t('ob.fgTitle'))} ↗</button>
          </div>
          <div id="fs-result" class="tiny" style="margin-top:10px"></div>
          <div class="tiny muted-2" style="margin-top:10px">${esc(t('set.feishuScopeHint'))}</div>
          <div class="tiny muted-2" style="margin-top:4px">${esc(t('set.feishuKpiHint'))}</div>
          <div class="divider"></div>
          <div class="row between">
            <span class="tiny muted-2">${esc(feishu.lastSyncAt ? t('set.feishuLastSync', { time: fmt.datetime(feishu.lastSyncAt), n: feishu.lastSyncCount || 0 }) : t('set.feishuNever'))}</span>
            <button class="btn sm ghost" id="fs-reopen">${esc(t('ob.reopen'))}</button>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>${esc(t('set.reviewers'))}</h3>
            <button class="btn sm" id="rev-add">${esc(t('set.addReviewer'))}</button>
          </div>
          <div class="col" style="gap:8px">
            ${revs.length ? revs.map((r) => `
              <div class="rule-card" data-rev="${esc(r.id)}">
                <div class="row between">
                  <div>
                    <div style="font-weight:600;font-size:13px">${esc(r.name)} <span class="tiny muted-2">${esc(r.title || '')}</span></div>
                    <div class="tiny muted-2">${esc(r.email || '')} ${r.phone ? `· ${esc(r.phone)}` : ''}</div>
                  </div>
                  <div class="row" style="gap:6px">
                    ${r.inbox ? pill(t('set.pendingN', { n: r.inbox }), 'warn') : pill(t('set.noPending'), 'neutral')}
                    <button class="btn sm ghost" data-rev-edit>${esc(t('common.edit'))}</button>
                  </div>
                </div>
                <div class="tiny">${esc(t('set.handles'))}${(r.roles || []).map((x) => `<span class="tag">${esc(scopeLabel(x) || x)}</span>`).join(' ') || `<span class="muted-2">${esc(t('set.allScopes'))}</span>`}</div>
                ${r.note ? `<div class="tiny muted-2">${esc(r.note)}</div>` : ''}
              </div>`).join('') : emptyState(t('set.noReviewers'))}
          </div>
        </div>
      </div>
    </div>

    <div class="card flush">
      <div class="card-head" style="padding:16px 18px 10px;margin:0">
        <h3>${esc(t('set.audit'))}</h3>
        <div class="row" style="gap:8px">
          <select id="audit-action" style="max-width:190px">
            <option value="">${esc(t('set.auditAll'))}</option>
            <option value="rule.">${esc(t('set.auditRules'))}</option>
            <option value="decision.">${esc(t('set.auditDecisions'))}</option>
            <option value="employee.">${esc(t('set.auditEmployees'))}</option>
            <option value="import">${esc(t('set.auditImport'))}</option>
            <option value="settings">${esc(t('set.auditSettings'))}</option>
          </select>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th style="width:150px">${esc(t('set.auditTime'))}</th>
            <th style="width:120px">${esc(t('set.auditActor'))}</th>
            <th style="width:140px">${esc(t('set.auditAction'))}</th>
            <th>${esc(t('set.auditSummary'))}</th>
          </tr></thead>
          <tbody id="audit-body">
            ${logs.length ? logs.map((a) => `
              <tr>
                <td class="mono tiny muted-2">${esc(fmt.datetime(a.at))}</td>
                <td class="tiny">${esc(a.actor)}</td>
                <td><span class="tag mono">${esc(a.action)}</span></td>
                <td class="wrap-cell">${esc(localSummary(a.summary))}</td>
              </tr>`).join('') : `<tr><td colspan="4" class="empty">${esc(t('set.noAudit'))}</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `;

  /* 评分细则 + 权重推荐 */
  const outBox = $('#set-suggest-out');
  const renderRationale = (res) => {
    if (!outBox) return;
    outBox.innerHTML = `
      <div class="tiny muted-2">${esc(t('set.suggestSource', { src: res.source === 'llm' ? t('set.sourceLlm') : t('set.sourceRule') }))}</div>
      ${(res.rationale || []).map((r) => `<div class="tiny muted">· ${esc(r)}</div>`).join('')}`;
  };
  const applyWeights = (weights) => {
    $$('[data-dim]', view).forEach((row) => {
      const key = settings.kpi.dimensions[Number(row.dataset.dim)].key;
      if (weights[key] !== undefined) $('.dim-weight', row).value = weights[key];
    });
  };
  $('#set-suggest')?.addEventListener('click', async () => {
    const res = await guard(api.suggestWeights({ useLLM: Boolean(llm.configured) }), t('set.suggestWeights'));
    if (!res) return;
    applyWeights(res.weights);
    renderRationale(res);
    toast(t('set.suggestDone'));
  });
  (async () => {
    const info = await guard(api.kpiScoring(), t('set.scoringDetail'));
    const box2 = $('#set-scoring-detail');
    if (!info || !box2) return;
    box2.innerHTML = `
      <div class="tiny muted-2">${esc(t('set.currentWeights'))}</div>
      <div class="row wrap" style="gap:6px">
        ${info.dimensions.map((d) => pill(`${d.label} ${d.weight}（${d.share}%）`, 'info')).join('')}
      </div>
      <div class="tiny muted-2" style="margin-top:6px">${esc(t('set.formula'))}</div>
      ${info.formula.map((f) => `<div class="tiny muted">· ${esc(f.text)}</div>`).join('')}`;
  })();

  /* 保存公司设置 */
  $('#set-save').addEventListener('click', async () => {
    const dims = $$('[data-dim]', view).map((row) => ({
      key: settings.kpi.dimensions[Number(row.dataset.dim)].key,
      label: $('.dim-label', row).value,
      weight: Number($('.dim-weight', row).value || 0),
    }));
    const res = await guard(api.saveSettings({
      company: $('#set-company').value,
      hrOwner: $('#set-hr').value,
      kpi: { monthTarget: Number($('#set-target').value || 100), dimensions: dims },
    }), t('set.save'));
    if (res) {
      toast(t('set.saved'));
      ctx.refreshShell?.();
      renderSettings(view, ctx);
    }
  });

  /* 大模型 */
  const llmPayload = () => {
    const key = $('#llm-key').value.trim();
    return {
      llm: {
        enabled: $('#llm-enabled').checked,
        baseURL: $('#llm-base').value,
        model: $('#llm-model').value,
        systemPrompt: $('#llm-prompt').value,
        ...(key ? { apiKey: key } : {}),
      },
    };
  };
  $('#llm-prompt-reset').addEventListener('click', async () => {
    $('#llm-prompt').value = '';
    toast(t('set.llmPromptResetDone'));
  });
  $('#llm-prompt-view').addEventListener('click', async () => {
    const res = await guard(api.llmPrompt(), t('set.llmPromptView'));
    if (!res) return;
    openModal({
      title: t('set.llmPromptTitle', { kind: res.isCustom ? t('set.llmCustom') : t('set.llmDefault') }),
      body: `<pre class="block" style="max-height:min(60vh,600px)">${esc(res.systemPrompt)}</pre>`,
      wide: true,
    });
  });
  const showTest = (test) => {
    $('#llm-result').innerHTML = test?.ok
      ? `<span style="color:var(--good)">${esc(t('set.llmOk', { msg: String(test.body || '').slice(0, 120) }))}</span>`
      : `<span style="color:var(--warn)">${esc(t('set.llmErr', { msg: test?.error || `HTTP ${test?.status}` }))}</span>`;
  };
  $('#llm-save').addEventListener('click', async () => {
    const res = await guard(api.saveSettings(llmPayload()), t('set.llmSaveTest'));
    if (!res) return;
    toast(t('set.llmSaved'));
    showTest(await guard(api.testLLM(), t('set.llmTest')));
    ctx.refreshShell?.();
  });
  $('#llm-test').addEventListener('click', async () => {
    const test = await guard(api.testLLM(), t('set.llmTest'));
    if (test) showTest(test);
  });

  /* 飞书 */
  const fsResult = (html) => { const el = $('#fs-result'); if (el) el.innerHTML = html; };
  const focusFeishuFields = () => {
    const el = $('#fs-appid');
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => el?.focus(), 260);
  };
  $('#fs-save').addEventListener('click', async () => {
    const secret = $('#fs-secret').value.trim();
    const res = await guard(api.saveFeishu({
      appId: $('#fs-appid').value,
      baseURL: $('#fs-base').value,
      ...(secret ? { appSecret: secret } : {}),
    }), t('set.feishuSave'));
    if (!res) return;
    toast(t('common.saved'));
    renderSettings(view, ctx);
  });
  $('#fs-guide')?.addEventListener('click', () => openFeishuGuide({
    reason: feishu.configured ? '' : t('ob.feishuNotReady'),
    onConfigure: focusFeishuFields,
  }));
  $('#fs-test').addEventListener('click', async () => {
    if (!feishu.configured && !$('#fs-appid').value.trim()) {
      openFeishuGuide({ reason: t('ob.feishuNotReady'), onConfigure: focusFeishuFields });
      return;
    }
    fsResult(`<span class="muted-2">…</span>`);
    const res = await guard(api.testFeishu(), t('set.feishuTest'));
    if (!res) return;
    fsResult(res.ok
      ? `<span style="color:var(--good)">${esc(t('set.feishuOk', { n: res.departmentsVisible }))}</span>`
      : `<span style="color:var(--bad)">${esc(t('set.feishuErr', { msg: res.error }))}</span>`);
  });
  $('#fs-preview').addEventListener('click', async () => {
    fsResult(`<span class="muted-2">…</span>`);
    const res = await guard(api.previewFeishu(), t('set.feishuPreview'));
    if (!res) return;
    if (!res.ok) {
      fsResult(`<span style="color:var(--bad)">${esc(t('set.feishuErr', { msg: res.error }))}</span>`);
      return;
    }
    fsResult(`<div class="tiny" style="color:var(--good);margin-bottom:6px">${esc(t('set.feishuVisible', { n: res.count }))}</div>
      <div class="table-wrap" style="max-height:180px;border:1px solid var(--line-soft);border-radius:8px">
        <table><thead><tr><th>${esc(t('common.name'))}</th><th>${esc(t('common.department'))}</th><th>${esc(t('form.role'))}</th></tr></thead>
        <tbody>${res.sample.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.department)}</td><td class="tiny muted-2">${esc(s.role)}</td></tr>`).join('')}</tbody></table>
      </div>`);
  });
  $('#fs-sync').addEventListener('click', async () => {
    fsResult(`<span class="muted-2">…</span>`);
    const res = await guard(api.feishuImport(), t('set.feishuSync'));
    if (!res) return;
    toast(t('set.feishuSynced', { n: res.fetched, c: res.created, u: res.updated }), 'ok', 5000);
    ctx.refreshShell?.();
    renderSettings(view, ctx);
  });
  $('#fs-reopen')?.addEventListener('click', async () => {
    await guard(api.reopenOnboarding(), t('ob.reopen'));
    openOnboarding(ctx, null);
  });

  /* 审核人 */
  $('#rev-add').addEventListener('click', () => openReviewerForm(null, settings, () => renderSettings(view, ctx)));  $$('[data-rev]', view).forEach((card) => {
    const r = revs.find((x) => x.id === card.dataset.rev);
    $('[data-rev-edit]', card)?.addEventListener('click', () => openReviewerForm(r, settings, () => renderSettings(view, ctx)));
  });

  /* 审计过滤 */
  $('#audit-action').addEventListener('change', async (e) => {
    const res = await guard(api.audit({ limit: 200, action: e.target.value }), t('set.audit'));
    if (!res) return;
    $('#audit-body').innerHTML = res.items.length ? res.items.map((a) => `
      <tr>
        <td class="mono tiny muted-2">${esc(fmt.datetime(a.at))}</td>
        <td class="tiny">${esc(a.actor)}</td>
        <td><span class="tag mono">${esc(a.action)}</span></td>
        <td class="wrap-cell">${esc(localSummary(a.summary))}</td>
      </tr>`).join('') : `<tr><td colspan="4" class="empty">${esc(t('set.noAudit'))}</td></tr>`;
  });
}

function dimLabel(dim) {
  if (!isEN()) return dim.label;
  return ({
    performance: 'Performance', ability: 'Expertise', collaboration: 'Collaboration',
    attendance: 'Attendance', growth: 'Growth',
  })[dim.key] || dim.label;
}

function openReviewerForm(r, settings, onDone) {
  const rev = r || {};
  const body = `
    <form id="rev-form" class="form-grid">
      <div class="field"><label>${esc(t('form.name'))} *</label><input name="name" value="${esc(rev.name || '')}" /></div>
      <div class="field"><label>${esc(t('set.reviewerTitle'))}</label><input name="title" value="${esc(rev.title || '')}" placeholder="${esc(t('set.reviewerTitlePh'))}" /></div>
      <div class="field"><label>${esc(t('form.email'))}</label><input type="email" name="email" value="${esc(rev.email || '')}" /></div>
      <div class="field"><label>${esc(t('form.phone'))}</label><input name="phone" value="${esc(rev.phone || '')}" /></div>
      <div class="field full"><label>${esc(t('form.roleScopes'))}</label>
        <div class="row wrap" style="gap:6px 14px;padding-top:4px">
          ${settings.decisionTypes.map((type) => `<label class="check tiny"><input type="checkbox" name="roles" value="${esc(type.key)}" ${(rev.roles || []).includes(type.key) ? 'checked' : ''} /> ${esc(scopeLabel(type.key) || type.label)}</label>`).join('')}
        </div>
      </div>
      <div class="field full"><label>${esc(t('form.note'))}</label><input name="note" value="${esc(rev.note || '')}" /></div>
    </form>
    ${r ? `<button class="btn sm danger" data-del-rev>${esc(t('set.deleteReviewer'))}</button>` : ''}
  `;
  openModal({
    title: r ? t('set.reviewerEdit', { name: r.name }) : t('set.reviewerNew'),
    body,
    footer: `<button class="btn ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn primary" data-save>${esc(t('common.save'))}</button>`,
    onMount: (modal, close) => {
      $('[data-save]', modal).addEventListener('click', async () => {
        const fd = new FormData($('#rev-form', modal));
        const payload = {
          name: fd.get('name'),
          title: fd.get('title'),
          email: fd.get('email'),
          phone: fd.get('phone'),
          note: fd.get('note'),
          roles: fd.getAll('roles'),
        };
        if (!payload.name?.trim()) return toast(t('set.nameRequired'), 'warn');
        const res = await guard(api.saveReviewer(payload, r?.id), t('set.reviewerSaved'));
        if (res) {
          toast(t('set.reviewerSaved'));
          close();
          onDone?.();
        }
      });
      $('[data-del-rev]', modal)?.addEventListener('click', async () => {
        if (!(await confirmModal({ title: t('set.deleteReviewer'), message: t('set.deleteReviewerMsg', { name: r.name }), danger: true }))) return;
        const res = await guard(api.deleteReviewer(r.id), t('set.deleteReviewer'));
        if (res) { toast(t('common.deleted')); close(); onDone?.(); }
      });
    },
  });
}

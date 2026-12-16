import { api, guard } from '../lib/api.js';
import {
  $, confirmModal, emptyState, esc, fmt, openModal, pill, showLoadError, toast,
} from '../lib/ui.js';
import { auditSummary, isEN, t } from '../lib/i18n.js';
import { getPolicy } from '../lib/policy.js';

/** 项目状态枚举来自服务端政策，界面只做渲染 */
const statusList = () => (getPolicy().projectStatuses || []);
const statusMeta = (s) => statusList().find((x) => x.key === s) || { key: s, label: s, tone: 'neutral' };

const statusLabel = (s) => statusMeta(s).label;

export async function renderProfile(view, ctx) {
  const data = await guard(api.me(), t('page.profile'));
  if (!data) return showLoadError(view);
  const me = data.me || {};
  const projects = data.projects || [];
  const s = data.stats || {};

  view.innerHTML = `
    <div class="grid split mb">
      <div class="card">
        <div class="profile-head">
          <div class="avatar">${esc((me.name || (isEN() ? 'Me' : '我')).slice(0, 1))}</div>
          <div style="flex:1;min-width:0">
            <div class="row" style="gap:8px">
              <strong style="font-size:17px">${esc(me.name || t('pf.noName'))}</strong>
              ${me.title ? pill(me.title, 'info') : ''}
            </div>
            <div class="tiny muted" style="margin-top:2px">
              ${esc(data.company || '—')}${data.hrOwner ? ` · ${esc(t('set.hrOwner'))} ${esc(data.hrOwner)}` : ''}
            </div>
          </div>
          <span class="tag">${esc(t('pf.companyHint'))}</span>
        </div>

        <div class="hr-label">${esc(t('pf.myInfo'))}</div>
        <div class="form-grid">
          <div class="field"><label>${esc(t('common.name'))}</label><input id="pf-name" value="${esc(me.name || '')}" /></div>
          <div class="field"><label>${esc(t('set.reviewerTitle'))}</label><input id="pf-title" value="${esc(me.title || '')}" placeholder="${esc(t('set.reviewerTitlePh'))}" /></div>
          <div class="field full"><label>${esc(t('form.email'))}</label><input id="pf-email" value="${esc(me.email || '')}" /></div>
        </div>
        <div class="row" style="justify-content:flex-end">
          <button class="btn primary" id="pf-save">${esc(t('pf.save'))}</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${esc(t('pf.stats'))}</h3></div>
        <div class="grid cols-2" style="gap:10px">
          ${[
            [t('pf.stat.decisions'), s.decisions ?? 0],
            [t('pf.stat.pending'), s.pending ?? 0],
            [t('pf.stat.approved'), s.approved ?? 0],
            [t('pf.stat.projects'), s.projects ?? projects.length],
          ].map(([label, value]) => `
            <div class="metric"><span class="label">${esc(label)}</span><span class="value">${fmt.num(value)}</span></div>`).join('')}
        </div>
        <div class="divider"></div>
        <div class="tiny muted-2" style="margin-bottom:6px">${esc(t('pf.recent'))}</div>
        <div class="col" style="gap:6px">
          ${(data.recent || []).length ? data.recent.map((a) => `
            <div class="row" style="gap:8px;align-items:flex-start">
              <span class="mono tiny muted-2" style="flex:0 0 58px">${esc((a.at || '').slice(11, 16))}</span>
              <span class="tiny" style="flex:1;min-width:0">${esc(auditSummary(a.summary))}</span>
            </div>`).join('') : `<div class="tiny muted-2">${esc(t('set.noAudit'))}</div>`}
        </div>
      </div>
    </div>

    <div class="card flush">
      <div class="card-head" style="padding:16px 18px 10px;margin:0">
        <h3>${esc(t('pf.projects'))}</h3>
        <button class="btn sm" id="pf-add">${esc(t('pf.addProject'))}</button>
      </div>
      ${projects.length ? `
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>${esc(t('pf.projectName'))}</th>
            <th>${esc(t('pf.projectRole'))}</th>
            <th>${esc(t('pf.projectStatus'))}</th>
            <th>${esc(t('pf.start'))} / ${esc(t('pf.end'))}</th>
            <th>${esc(t('pf.remark'))}</th>
            <th class="right">${esc(t('common.action'))}</th>
          </tr></thead>
          <tbody>
            ${projects.map((p) => `
              <tr>
                <td><strong>${esc(p.name)}</strong></td>
                <td>${esc(p.role || '—')}</td>
                <td>${pill(statusLabel(p.status), statusMeta(p.status).tone, true)}</td>
                <td class="tiny muted">${esc(fmt.date(p.startDate))} → ${esc(fmt.date(p.endDate))}</td>
                <td class="tiny muted-2 wrap-cell">${esc(p.note || '')}</td>
                <td class="right nowrap">
                  <button class="btn sm ghost" data-edit="${esc(p.id)}">${esc(t('common.edit'))}</button>
                  <button class="btn sm ghost" data-del="${esc(p.id)}" style="color:var(--bad)">${esc(t('pf.deleteProject'))}</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>` : emptyState(t('pf.noProjects'), `<button class="btn primary" id="pf-add-2">${esc(t('pf.addProject'))}</button>`)}
    </div>
  `;

  $('#pf-save').addEventListener('click', async () => {
    const res = await guard(api.saveMe({
      me: {
        name: $('#pf-name').value,
        title: $('#pf-title').value,
        email: $('#pf-email').value,
      },
    }), t('pf.save'));
    if (res) {
      toast(t('pf.saved'));
      renderProfile(view, ctx);
    }
  });

  const openProjectForm = (project) => {
    const p = project || {};
    openModal({
      title: project ? t('pf.editProject') : t('pf.addProject'),
      body: `
        <form id="prj-form" class="form-grid">
          <div class="field full"><label>${esc(t('pf.projectName'))} *</label>
            <input name="name" value="${esc(p.name || '')}" /></div>
          <div class="field"><label>${esc(t('pf.projectRole'))}</label>
            <input name="role" value="${esc(p.role || '')}" placeholder="${esc(isEN() ? 'e.g. HRBP lead' : '例如：HRBP 负责人')}" /></div>
          <div class="field"><label>${esc(t('pf.projectStatus'))}</label>
            <select name="status">
              ${statusList().map((x) => `<option value="${x.key}" ${(p.status || 'ongoing') === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>${esc(t('pf.start'))}</label><input type="date" name="startDate" value="${esc((p.startDate || '').slice(0, 10))}" /></div>
          <div class="field"><label>${esc(t('pf.end'))}</label><input type="date" name="endDate" value="${esc((p.endDate || '').slice(0, 10))}" /></div>
          <div class="field full"><label>${esc(t('pf.remark'))}</label><textarea name="note">${esc(p.note || '')}</textarea></div>
        </form>`,
      footer: `<button class="btn ghost" data-close>${esc(t('common.cancel'))}</button><button class="btn primary" data-save>${esc(t('common.save'))}</button>`,
      onMount: (modal, close) => {
        $('[data-save]', modal).addEventListener('click', async () => {
          const fd = new FormData($('#prj-form', modal));
          const item = {
            id: p.id,
            name: String(fd.get('name') || '').trim(),
            role: fd.get('role'),
            status: fd.get('status'),
            startDate: fd.get('startDate'),
            endDate: fd.get('endDate'),
            note: fd.get('note'),
          };
          if (!item.name) return toast(t('pf.projectName'), 'warn');
          const next = project
            ? projects.map((x) => (x.id === project.id ? item : x))
            : [...projects, item];
          const res = await guard(api.saveMe({ projects: next }), t('common.save'));
          if (res) {
            toast(t('common.saved'));
            close();
            renderProfile(view, ctx);
          }
        });
      },
    });
  };

  $('#pf-add')?.addEventListener('click', () => openProjectForm(null));
  $('#pf-add-2')?.addEventListener('click', () => openProjectForm(null));
  view.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => openProjectForm(projects.find((p) => p.id === btn.dataset.edit)));
  });
  view.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = projects.find((p) => p.id === btn.dataset.del);
      if (!(await confirmModal({ title: t('pf.deleteProject'), message: target?.name || '', danger: true }))) return;
      const res = await guard(api.saveMe({ projects: projects.filter((p) => p.id !== btn.dataset.del) }), t('common.delete'));
      if (res) {
        toast(t('common.deleted'));
        renderProfile(view, ctx);
      }
    });
  });
}

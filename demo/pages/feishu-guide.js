import { $, esc, openModal } from '../lib/ui.js';
import { t } from '../lib/i18n.js';

/**
 * 飞书接入引导：
 * 列出在飞书开放平台创建自建应用的步骤，并提供「一键打开发布平台」，
 * 同时给出本系统需要填的位置。不假装已经连上，只负责把人送到正确的地方。
 */

export const FEISHU_LINKS = {
  console: 'https://open.feishu.cn/app',
  create: 'https://open.feishu.cn/document/home/introduction-to-custom-app-development/self-built-application-development-process',
  scopeUser: 'https://open.feishu.cn/document/server-docs/contact-v3/user/list',
  token: 'https://open.feishu.cn/document/server-docs/authentication-management/access-token/tenant_access_token_internal',
};

function link(href, text) {
  return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer"
    style="color:var(--accent);text-decoration:underline">${esc(text)}</a>`;
}

/**
 * @param {{ onConfigure?: () => void, reason?: string }} opts
 */
export function openFeishuGuide(opts = {}) {
  const steps = [
    ['ob.fgStep1', 'ob.fgStep1d', 'console', 'ob.openConsole'],
    ['ob.fgStep2', 'ob.fgStep2d', 'create', 'ob.readDoc'],
    ['ob.fgStep3', 'ob.fgStep3d', 'scopeUser', 'ob.readScope'],
    ['ob.fgStep4', 'ob.fgStep4d', null, null],
    ['ob.fgStep5', 'ob.fgStep5d', 'token', 'ob.readToken'],
  ];

  const body = `
    ${opts.reason ? `<div class="tiny" style="color:var(--warn);margin-bottom:10px">${esc(opts.reason)}</div>` : ''}
    <div class="card tight" style="background:rgba(37,99,235,.04);margin-bottom:14px">
      <div class="tiny muted" style="line-height:1.9">${esc(t('ob.fgIntro'))}</div>
    </div>
    <div class="col" style="gap:10px">
      ${steps.map(([titleKey, descKey, href, hrefKey], i) => `
        <div class="row" style="gap:10px;align-items:flex-start">
          <span class="score-dot" style="flex:0 0 24px;width:24px;height:24px;font-size:11px">${i + 1}</span>
          <div style="min-width:0">
            <div style="font-size:13px;font-weight:600">${esc(t(titleKey))}</div>
            <div class="tiny muted-2" style="margin-top:2px;line-height:1.8">${esc(t(descKey))}</div>
            ${href ? `<div class="tiny" style="margin-top:3px">${link(FEISHU_LINKS[href], t(hrefKey))} ↗</div>` : ''}
          </div>
        </div>`).join('')}
    </div>
    <div class="divider"></div>
    <div class="tiny" style="color:var(--warn);line-height:1.8">${esc(t('ob.fgWarn'))}</div>
    <div class="tiny muted-2" style="margin-top:6px;line-height:1.8">${esc(t('ob.fgKpiNote'))}</div>
  `;

  openModal({
    title: t('ob.fgTitle'),
    body,
    wide: false,
    footer: `
      <button class="btn ghost" data-close>${esc(t('common.close'))}</button>
      <button class="btn" data-open-console>${esc(t('ob.openConsole'))} ↗</button>
      <button class="btn primary" data-configure>${esc(t('ob.fgFill'))}</button>`,
    onMount: (modal, close) => {
      $('[data-open-console]', modal)?.addEventListener('click', () => {
        window.open(FEISHU_LINKS.console, '_blank', 'noopener,noreferrer');
      });
      $('[data-configure]', modal)?.addEventListener('click', () => {
        close();
        opts.onConfigure?.();
      });
    },
  });
}

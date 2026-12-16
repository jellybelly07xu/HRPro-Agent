/**
 * 评分规则问号：所有展示分数/等级的位置统一用它。
 * 文案来自服务端政策（/api/policy → scoreGuides），按当前语言取值。
 */
import { getPolicy } from './policy.js';
import { isEN } from './i18n.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

/** 渲染一个带说明的问号图标；没有对应指南时返回空串 */
export function guide(key) {
  const g = getPolicy().scoreGuides?.[key];
  if (!g) return '';
  const lang = isEN() ? 'en' : 'zh';
  const title = g.title?.[lang] || g.title?.zh || '';
  const items = (g.items || []).map((i) => i[lang] || i.zh).filter(Boolean);
  if (!items.length) return '';
  return `<span class="info-tip" tabindex="0" role="button" aria-label="${esc(title)}">?<span class="tip">
    <div class="tip-title">${esc(title)}</div>
    <ul>${items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
  </span></span>`;
}

/** 只取标题，用于 aria/title */
export function guideTitle(key) {
  const g = getPolicy().scoreGuides?.[key];
  if (!g) return '';
  const lang = isEN() ? 'en' : 'zh';
  return g.title?.[lang] || g.title?.zh || '';
}

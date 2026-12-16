import { randomUUID } from 'node:crypto';

export const uid = (prefix = 'id') => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

export const nowISO = () => new Date().toISOString();

/** 统一错误：带上 HTTP 状态码，交给 server 兜底 */
export class AppError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const bad = (msg, details) => new AppError(400, msg, details);
export const notFound = (msg = '资源不存在') => new AppError(404, msg);

export const round = (n, d = 2) => {
  const p = 10 ** d;
  return Math.round((Number(n) + Number.EPSILON) * p) / p;
};

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export const sum = (arr) => arr.reduce((a, b) => a + (Number(b) || 0), 0);

export const avg = (arr) => (arr.length ? sum(arr) / arr.length : 0);

/** 简单中位数 */
export const median = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export const pct = (n, d = 1) => `${round(n, d)}%`;

/** 日期差（月），用于司龄 */
export function monthsBetween(fromISO, toISO = nowISO()) {
  const a = new Date(fromISO);
  const b = new Date(toISO);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
}

export function deepClone(obj) {
  return obj === undefined ? obj : JSON.parse(JSON.stringify(obj));
}

/** 只保留对象中给定的键，且忽略 undefined */
export function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/** 生成两份对象之间的字段级差异，用于规则变更留痕 */
export function diffObjects(before = {}, after = {}) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changes = [];
  for (const k of keys) {
    const a = stableStringify(before[k]);
    const b = stableStringify(after[k]);
    if (a !== b) changes.push({ field: k, from: before[k] ?? null, to: after[k] ?? null });
  }
  return changes;
}

export function normalizeText(v) {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

export function toNumber(v, fallback = null) {
  if (v === '' || v === null || v === undefined) return fallback;
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  const n = Number(String(v).replace(/[,%¥$\s]/g, ''));
  return Number.isFinite(n) ? n : fallback;
}

/** 中文月份归一：2026-03 / 2026/3 / 202603 / 2026年3月 -> 2026-03 */
export function normalizeMonth(v) {
  const s = normalizeText(v);
  if (!s) return '';
  let m = s.match(/^(\d{4})[-/年.](\d{1,2})/);
  if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}`;
  m = s.match(/^(\d{4})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}`;
  return s;
}

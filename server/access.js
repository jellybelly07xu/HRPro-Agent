import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * 访问密钥：本机访问不需要密钥；其他电脑访问时必须带上同一把密钥。
 * 优先读环境变量 HR_ACCESS_KEY，其次 data/access.key；分享模式（HOST 非回环）下没有就自动生成。
 */

export function isLoopback(addr) {
  const a = String(addr || '');
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

export function isLoopbackHost(host) {
  return ['127.0.0.1', 'localhost', '::1'].includes(String(host || ''));
}

export function makeKey() {
  // 形如 7F3C9A2E5B1D，便于口头或聊天里转达
  return crypto.randomBytes(6).toString('hex').toUpperCase();
}

export function loadAccessKey() {
  const env = String(process.env.HR_ACCESS_KEY || '').trim();
  if (env) return { key: env, source: 'env' };
  return { key: '', source: 'none' };
}

export function readOrCreateKey(dataDir, { create = false } = {}) {
  const file = path.join(dataDir, 'access.key');
  try {
    const v = fs.readFileSync(file, 'utf8').trim();
    if (v) return { key: v, source: 'file', file };
  } catch { /* 文件不存在时继续 */ }
  if (!create) return { key: '', source: 'none', file };
  const key = makeKey();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, key + '\n', 'utf8');
  return { key, source: 'generated', file };
}

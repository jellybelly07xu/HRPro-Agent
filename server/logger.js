import fs from 'node:fs';
import path from 'node:path';

/**
 * 极简日志：同时写控制台和 logs/server.log，方便没有窗口时也能回看。
 * - 单文件超过 2MB 自动轮转成 server.log.1（只保留一份）
 * - UTF-8，Windows 记事本 / PowerShell 都能正确显示中文
 */

const LOG_DIR = path.resolve(import.meta.dirname, '..', 'logs');
const LOG_FILE = path.join(LOG_DIR, 'server.log');
const MAX_BYTES = 2 * 1024 * 1024;

fs.mkdirSync(LOG_DIR, { recursive: true });

function rotateIfNeeded() {
  try {
    const stat = fs.statSync(LOG_FILE);
    if (stat.size < MAX_BYTES) return;
    const backup = `${LOG_FILE}.1`;
    if (fs.existsSync(backup)) fs.rmSync(backup, { force: true });
    fs.renameSync(LOG_FILE, backup);
  } catch {
    /* 文件还不存在，忽略 */
  }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function log(line) {
  const text = `[${stamp()}] ${line}`;
  console.log(text);
  try {
    rotateIfNeeded();
    fs.appendFileSync(LOG_FILE, `${text}\n`, 'utf8');
  } catch (err) {
    console.error('[logger] 写日志失败：', err.message);
  }
}

export const LOG_PATH = LOG_FILE;

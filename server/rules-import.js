/**
 * 把「制度文件」变成规则草稿。
 *
 * 支持：.docx（自行解压 word/document.xml）、.md、.txt、.csv、
 *      以及前端已解析好的 .xlsx/.xls（浏览器用 SheetJS 转成文本后传入）。
 * 不支持：.doc（旧二进制格式）、.pdf —— 会给出明确提示。
 *
 * 说明：制度文本是自然语言，无法可靠推断出「条件表达式」。
 * 所以这里只做「拆条款 + 生成规则草稿（guidance 类型）」，
 * 由 HR 在规则库里补全触发条件后再发布，不会假装已经结构化。
 */
import zlib from 'node:zlib';
import { bad } from './util.js';

const MAX_TEXT = 200 * 1000;

/* ── 极简 ZIP 读取（只为从 docx 里取 document.xml） ── */

function findEocd(buf) {
  const sig = 0x06054b50;
  const start = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= start; i--) {
    if (buf.readUInt32LE(i) === sig) return i;
  }
  return -1;
}

function readZipEntries(buf) {
  const eocd = findEocd(buf);
  if (eocd < 0) throw bad('文件不是有效的 docx（zip 结构缺失）');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    entries.set(name, { method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function extractZipFile(buf, entry) {
  const p = entry.localOffset;
  if (buf.readUInt32LE(p) !== 0x04034b50) throw bad('docx 内部结构损坏');
  const nameLen = buf.readUInt16LE(p + 26);
  const extraLen = buf.readUInt16LE(p + 28);
  const dataStart = p + 30 + nameLen + extraLen;
  const data = buf.subarray(dataStart, dataStart + entry.compSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) {
    try { return zlib.inflateRawSync(data); } catch { throw bad('docx 解压失败'); }
  }
  throw bad(`不支持的压缩方式：${entry.method}`);
}

function docxToText(buf) {
  const entries = readZipEntries(buf);
  const entry = entries.get('word/document.xml');
  if (!entry) throw bad('无法在 docx 中找到正文（word/document.xml）');
  const xml = extractZipFile(buf, entry).toString('utf8');
  return xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\r\n?/g, '\n');
}

/* ── 文件 → 纯文本 ── */

export const MAX_CUSTOM_RULES = 50;

/**
 * 把 HR 手写的多行规则文本解析成条款。
 * 解析规则属于业务判断，统一放服务端：界面只提交原文、展示结果。
 */
export function parseCustomText(text) {
  const rawLines = String(text || '').split(/\r?\n/);
  const lines = rawLines.map((s) => s.trim()).filter(Boolean);
  const items = [];
  let skipped = 0;

  for (const line of lines) {
    if (items.length >= MAX_CUSTOM_RULES) { skipped += 1; continue; }
    const cleaned = line
      .replace(/^[-*•·—]\s*/, '')
      .replace(/^\d+[.、)）]\s*/, '')
      .replace(/^[（(]\d+[)）]\s*/, '')
      .trim();
    if (!cleaned) { skipped += 1; continue; }
    const m = cleaned.match(/^([^：:]{1,40})[：:]\s*(.+)$/);
    if (m) {
      items.push({ title: m[1].trim(), body: m[2].trim() });
    } else {
      items.push({ title: cleaned.slice(0, 34), body: cleaned });
    }
  }

  return { items, skipped, total: lines.length, limit: MAX_CUSTOM_RULES };
}

export function fileToText({ filename = '', base64 = '', text = '' }) {
  const name = String(filename).toLowerCase();
  if (text) return text.slice(0, MAX_TEXT);

  if (!base64) throw bad('没有收到文件内容');
  const buf = Buffer.from(String(base64).replace(/^data:[^,]+,/, ''), 'base64');
  if (buf.length > 8 * 1024 * 1024) throw bad('文件过大（上限 8MB）');

  if (name.endsWith('.docx')) return docxToText(buf).slice(0, MAX_TEXT);
  if (name.endsWith('.doc')) throw bad('不支持旧版 .doc，请在 Word 里另存为 .docx 再上传');
  if (name.endsWith('.pdf')) throw bad('暂不支持 PDF，请上传 Word / Markdown / Excel / 文本文件');
  if (name.endsWith('.md') || name.endsWith('.markdown') || name.endsWith('.txt') || name.endsWith('.csv')) {
    return buf.toString('utf8').replace(/^\uFEFF/, '').slice(0, MAX_TEXT);
  }
  if (name.endsWith('.json')) return buf.toString('utf8').slice(0, MAX_TEXT);
  // 兜底：当作 UTF-8 文本
  return buf.toString('utf8').slice(0, MAX_TEXT);
}

/* ── 文本 → 条款 ── */

const HEADING = /^(#{1,6})\s+(.+)$/;
const NUMBERED = /^(第[一二三四五六七八九十百零\d]+[条章节款]|\d+[.、)]|[（(]\d+[)）])\s*(.+)$/;
const BULLET = /^[-*•·]\s+(.+)$/;

function clean(line) {
  return line.replace(/\s+/g, ' ').trim();
}

function shortTitle(text, max = 34) {
  const t = clean(text).replace(/^[（(]?\d+[)）.、]\s*/, '');
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

/**
 * 拆成 [{ title, body }]
 * 先按 Markdown 标题分节，再在每节内按「第X条 / 1. /（一）/ 项目符号」拆条款；
 * 没有标题也没有编号时，按空行分段。
 */
export function splitClauses(rawText) {
  let text = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];

  // Word 里的「第X章 / 第X节」是标题而不是条款：先转成 Markdown 标题，交给分节逻辑
  text = text
    .split('\n')
    .map((line) => {
      const l = line.trim();
      if (/^第[一二三四五六七八九十百零\d]+[章编]\s*/.test(l)) return `## ${l}`;
      if (/^第[一二三四五六七八九十百零\d]+节\s*/.test(l)) return `### ${l}`;
      return line;
    })
    .join('\n');

  const lines = text.split('\n').map((l) => l.trim());
  const sections = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(HEADING);
    if (m) {
      cur = { title: clean(m[2]), chunks: [] };
      sections.push(cur);
    } else if (cur) {
      if (line) cur.chunks.push(line);
    } else {
      if (!sections.length) {
        cur = { title: '', chunks: [] };
        sections.push(cur);
      }
      if (line) cur.chunks.push(line);
    }
  }

  const out = [];
  for (const sec of sections) {
    const body = sec.chunks.join('\n');
    if (!body.trim()) continue;
    const clauses = splitByNumbered(body);
    if (clauses.length > 1) {
      for (const c of clauses) {
        out.push({
          title: sec.title ? `${sec.title} · ${c.title}` : c.title,
          body: c.body,
        });
      }
    } else if (clauses.length === 1) {
      out.push({
        title: sec.title || clauses[0].title,
        body: clauses[0].body,
      });
    }
  }

  if (out.length) {
    // 文档大标题常常是独立一行（如「员工考勤管理办法」），不该当成一条规则
    if (out.length > 1) {
      const first = out[0];
      const looksLikeTitle = first.body.length <= 20 && !/[。；;！!？?，,]/.test(first.body);
      if (looksLikeTitle) out.shift();
    }
    return dedupe(out).slice(0, 200);
  }

  // 兜底：空行分段
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter((b) => b.length > 8);
  if (blocks.length >= 2) {
    return blocks.slice(0, 200).map((b) => ({ title: shortTitle(b), body: clean(b) }));
  }
  const first = lines.find(Boolean) || '制度条款';
  return [{ title: shortTitle(first), body: clean(text) }];
}

/** 按「第X条 / 1. / （一） / 项目符号」拆分；没有编号时整块返回 */
function splitByNumbered(rawBody) {
  const lines = rawBody.split('\n');
  const result = [];
  let acc = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = line.match(NUMBERED);
    if (m) {
      if (acc) result.push(finish(acc));
      acc = { title: shortTitle(m[2] || line), pieces: [line] };
      continue;
    }
    if (BULLET.test(line)) {
      if (acc) result.push(finish(acc));
      acc = { title: shortTitle(line.replace(BULLET, '$1')), pieces: [line] };
      continue;
    }
    if (acc) acc.pieces.push(line);
  }
  if (acc) result.push(finish(acc));
  if (result.length) return result;
  return [{ title: shortTitle(rawBody), body: clean(rawBody) }];
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((it) => {
    const key = `${it.title}::${it.body.slice(0, 40)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function finish(acc) {
  return { title: acc.title, body: acc.pieces.join(' ').replace(/\s+/g, ' ').trim() };
}

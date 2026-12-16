import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { AppError } from './util.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

export function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

export async function readBody(req, limit = 30 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new AppError(413, '请求体过大（上限 30MB）');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError(400, '请求体不是合法 JSON');
  }
}

/**
 * 静态文件服务：带路径穿越防护。
 * /api/* 之外的 GET 请求都从这里走，找不到就回落 index.html（单页应用）。
 */
export async function serveStatic(rootDir, urlPath, res) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
  const target = path.resolve(rootDir, rel);
  const rootResolved = path.resolve(rootDir);
  if (target !== rootResolved && !target.startsWith(rootResolved + path.sep)) {
    return json(res, 403, { error: '禁止访问' });
  }
  try {
    const stat = await fs.stat(target);
    if (stat.isDirectory()) return serveStatic(rootDir, path.join(clean, 'index.html'), res);
    const buf = await fs.readFile(target);
    const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
    // 第三方库文件不常变，允许强缓存；业务代码一律不缓存，
    // 避免改版后浏览器混用新旧文件（表现为白屏/一直加载中）
    const immutable = rel.startsWith('vendor/');
    res.writeHead(200, {
      'content-type': type,
      'content-length': buf.length,
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-store',
    });
    res.end(buf);
    return true;
  } catch {
    if (rel !== 'index.html' && !path.extname(rel)) {
      return serveStatic(rootDir, '/index.html', res);
    }
    return json(res, 404, { error: '文件不存在' });
  }
}

/** 极简路由表：支持 /api/employees/:id 这样的参数段 */
export class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    const keys = [];
    const regex = new RegExp(
      `^${pattern
        .split('/')
        .map((seg) => {
          if (seg.startsWith(':')) {
            keys.push(seg.slice(1));
            return '([^/]+)';
          }
          return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        })
        .join('/')}$`,
    );
    this.routes.push({ method, regex, keys, handler });
    return this;
  }

  get(p, h) { return this.add('GET', p, h); }
  post(p, h) { return this.add('POST', p, h); }
  put(p, h) { return this.add('PUT', p, h); }
  patch(p, h) { return this.add('PATCH', p, h); }
  delete(p, h) { return this.add('DELETE', p, h); }

  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = pathname.match(r.regex);
      if (m) {
        const params = {};
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
        return { handler: r.handler, params };
      }
    }
    return null;
  }
}

export function createServer(handler) {
  return http.createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof AppError) {
        json(res, err.status, { error: err.message, details: err.details ?? null });
      } else {
        console.error('[server] 未处理异常:', err);
        json(res, 500, { error: '服务器内部错误', message: err?.message });
      }
    }
  });
}

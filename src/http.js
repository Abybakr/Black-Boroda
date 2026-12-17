'use strict';
/*
 * Небольшой HTTP-слой без сторонних фреймворков: маршрутизация, разбор JSON,
 * cookie, заголовки безопасности, ограничение частоты запросов и раздача
 * статических файлов. Меньше зависимостей — меньше чужого кода, которому
 * приходится доверять.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

/* ---------- Маршрутизатор ---------- */
class Router {
  constructor() { this.routes = []; }
  add(method, pattern, ...handlers) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    this.routes.push({ method, re, keys, handlers });
  }
  get(p, ...h) { this.add('GET', p, ...h); }
  post(p, ...h) { this.add('POST', p, ...h); }
  put(p, ...h) { this.add('PUT', p, ...h); }
  delete(p, ...h) { this.add('DELETE', p, ...h); }
  match(method, pathname) {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params = {};
      try {
        r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      } catch (e) {
        throw new HttpError(400, 'bad_request');
      }
      return { route: r, params };
    }
    return pathMatched ? 'method' : null;
  }
}

/* ---------- Ответы ---------- */
function sendJson(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
  });
  res.end(body);
}

/* ---------- Тело запроса: только JSON и только небольшого размера ---------- */
function readJson(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '');
    if (!/^application\/json\b/i.test(type)) {
      reject(new HttpError(415, 'bad_content_type'));
      req.resume();
      return;
    }
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > limitBytes) {
      // не читаем тело: отвечаем 413 и закрываем соединение после ответа
      req.resume();
      reject(new HttpError(413, 'too_large'));
      return;
    }
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (c) => {
      if (tooLarge) return;
      size += c.length;
      if (size > limitBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(new HttpError(413, 'too_large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const obj = text ? JSON.parse(text) : {};
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('not an object');
        resolve(obj);
      } catch (e) {
        reject(new HttpError(400, 'bad_json'));
      }
    });
    req.on('error', reject);
  });
}

/* ---------- Cookie ---------- */
function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const k = part.slice(0, i).trim();
    if (!k) return;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch (e) { /* пропускаем битую cookie */ }
  });
  return out;
}

function cookieHeader(name, value, opts) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (opts.secure) parts.push('Secure');
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
  return parts.join('; ');
}

/* ---------- Заголовки безопасности ---------- */
function securityHeaders(res, { secure }) {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (secure) csp.push('upgrade-insecure-requests');
  res.setHeader('Content-Security-Policy', csp.join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

/* ---------- Ограничение частоты запросов (в памяти процесса) ---------- */
function rateLimiter(name, windowMs, limit) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (req) => {
    const key = `${name}:${req.ip}`;
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) { h = { count: 0, reset: now + windowMs }; hits.set(key, h); }
    h.count += 1;
    if (h.count > limit) {
      const e = new HttpError(429, 'rate_limited');
      e.retryAfter = Math.ceil((h.reset - now) / 1000);
      throw e;
    }
  };
}

/* ---------- Статические файлы ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json',
};

function serveStatic(root, req, res, pathname, aliases) {
  let rel = aliases[pathname] || pathname;
  if (rel.endsWith('/')) rel += 'index.html';
  let decoded;
  try { decoded = decodeURIComponent(rel); } catch (e) { return false; }
  if (decoded.includes('\0')) return false;
  const file = path.resolve(root, '.' + decoded);
  // защита от выхода за пределы папки public и от скрытых файлов
  if (!file.startsWith(root + path.sep) || /(^|[\\/])\./.test(path.relative(root, file))) return false;
  let stat;
  try { stat = fs.statSync(file); } catch (e) { return false; }
  if (!stat.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext];
  if (!type) return false;
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = { 'Content-Type': type, ETag: etag };
  // HTML, CSS и JS браузер каждый раз сверяет с сервером по ETag (ответ 304, если файл не менялся),
  // поэтому после обновления сайта посетители сразу получают новую версию скриптов и стилей
  if (ext === '.html' || ext === '.js' || ext === '.css') headers['Cache-Control'] = 'no-cache';
  else if (/\.(woff2?|jpg|jpeg|png|ico|svg)$/.test(ext)) headers['Cache-Control'] = 'public, max-age=604800';
  else headers['Cache-Control'] = 'public, max-age=3600';
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }
  if (COMPRESSIBLE.test(type)) {
    // текстовые файлы отдаём сжатыми (gzip): CSS и JS становятся в 3–5 раз меньше
    headers.Vary = 'Accept-Encoding';
    sendBody(req, res, 200, headers, fs.readFileSync(file), `${file}:${etag}`);
    return true;
  }
  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(file).pipe(res);
  return true;
}

/* ---------- Сжатие ответов ---------- */
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|manifest)|image\/svg)/;
const gzCache = new Map();

function sendBody(req, res, status, headers, body, cacheKey) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  const out = { ...headers, Vary: 'Accept-Encoding' };
  let data = buf;
  if (buf.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    data = cacheKey && gzCache.get(cacheKey);
    if (!data) {
      data = zlib.gzipSync(buf, { level: 6 });
      if (cacheKey) { if (gzCache.size > 200) gzCache.clear(); gzCache.set(cacheKey, data); }
    }
    out['Content-Encoding'] = 'gzip';
  }
  out['Content-Length'] = data.length;
  res.writeHead(status, out);
  res.end(req.method === 'HEAD' ? undefined : data);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

module.exports = { Router, HttpError, sendJson, sendBody, readJson, parseCookies, cookieHeader, securityHeaders, rateLimiter, serveStatic, sha256 };

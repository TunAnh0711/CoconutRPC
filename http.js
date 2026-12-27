// Lõi HTTP dùng chung: gửi file, đọc JSON, giới hạn tần suất, báo lỗi không lộ chi tiết máy chủ.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/shared.js': ['shared.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/donate.json': ['../ung-ho.json', 'application/json; charset=utf-8'],
  '/donate.png': ['../ung-ho.png', 'image/png'],
};

export const PAGE_HEADERS = {
  'Cache-Control': 'no-cache',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' https: http: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export const httpError = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });

// Trả về hàm cho biết còn phải chờ bao nhiêu giây, 0 là được đi tiếp. Mỗi khoá đếm riêng.
export function rateLimit(max, windowMs) {
  const hits = new Map();
  let sweptAt = Date.now();
  return (key = '') => {
    const now = Date.now();
    if (now - sweptAt >= windowMs) {
      sweptAt = now;
      for (const [k, times] of hits) if (now - times.at(-1) >= windowMs) hits.delete(k);
    }
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) return Math.ceil((recent[0] + windowMs - now) / 1000);
    recent.push(now);
    hits.set(key, recent);
    return 0;
  };
}

export const allow = (wait, message) => {
  if (wait) throw httpError(429, message.replace('{s}', wait), { retryAfter: wait });
};

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > limit) throw httpError(413, 'Dữ liệu quá lớn.');
    chunks.push(c);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  throw httpError(400, 'Dữ liệu không hợp lệ.');
}

export const duration = (value, unit) => {
  const n = Number(value ?? 0);
  return n > 0 ? Math.min(n * unit, 7 * 24 * 3_600_000) : 0;
};

// Trả về hàm (req, res) kiểu Node.
// guard(req, pathname) ném httpError để từ chối. routes nhận { req, res, url, body } và trả dữ liệu JSON,
// hoặc tự trả lời qua res.
export function createApp({ catalog, guard, routes, canLookup = () => true, headers = {}, bodyLimit = 1_000_000 }) {
  return async (req, res) => {
    const send = (status, type, body, extra = {}) => res.writeHead(status, { 'Content-Type': type, ...extra }).end(body);
    const json = (status, data) => send(status, 'application/json; charset=utf-8', JSON.stringify(data), { 'Cache-Control': 'no-store' });
    const common = { 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer', ...headers };
    for (const [name, value] of Object.entries(common)) res.setHeader(name, value);
    try {
      if (!URL.canParse(req.url, 'http://localhost')) throw httpError(400, 'Đường dẫn không hợp lệ.');
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;
      guard(req, pathname);

      const file = req.method === 'GET' && Object.hasOwn(FILES, pathname) && FILES[pathname];
      if (file) {
        const body = await readFile(path.join(ROOT, 'public', file[0])).catch((err) => {
          throw err.code === 'ENOENT' ? httpError(404, 'Không có file này.') : err; // ung-ho.png là file tuỳ chọn
        });
        return send(200, file[1], body, PAGE_HEADERS);
      }
      if (req.method === 'GET' && pathname === '/api/games') {
        const { raw, gzip } = await catalog.load();
        const zip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
        return send(200, 'application/json; charset=utf-8', zip ? gzip : raw, {
          'Cache-Control': 'max-age=3600',
          Vary: 'Accept-Encoding',
          ...(zip && { 'Content-Encoding': 'gzip' }),
        });
      }
      const icon = req.method === 'GET' && pathname.match(/^\/api\/icon\/(\d{17,20})$/);
      if (icon) {
        if (!(await canLookup(icon[1]))) throw httpError(404, 'Không có icon này.');
        const location = await catalog.iconUrl(icon[1]);
        if (!location) return send(404, 'text/plain', '', { 'Cache-Control': 'max-age=86400' });
        return res.writeHead(302, { Location: location, 'Cache-Control': 'max-age=86400' }).end();
      }

      const route = Object.hasOwn(routes, `${req.method} ${pathname}`) && routes[`${req.method} ${pathname}`];
      if (!route) throw httpError(404, 'Không có trang này.');
      if (req.method !== 'GET' && !req.headers['content-type']?.startsWith('application/json')) throw httpError(415, 'Cần gửi JSON.');
      const result = await route({ req, res, url, body: req.method === 'GET' ? null : await readBody(req, bodyLimit) });
      if (!res.writableEnded) json(200, result);
    } catch (err) {
      if (err.retryAfter) res.setHeader('Retry-After', err.retryAfter);
      if (err.status) return json(err.status, { error: err.message, errors: err.errors });
      console.error(err); // chi tiết chỉ in ra máy chủ, vì nó chứa đường dẫn trên máy
      json(500, { error: 'Coconut gặp lỗi. Thử lại sau ít phút.' });
    }
  };
}

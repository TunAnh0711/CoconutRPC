// Bản web: đăng nhập Discord, đặt và giữ thẻ thay người dùng.
// Không biết mình chạy ở đâu: web/server.js là máy chủ chạy liên tục, netlify/ là Netlify Functions.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PAGE_HEADERS, ROOT, allow, createApp, duration, httpError, rateLimit } from '../http.js';
import { buildActivity } from '../public/shared.js';
import { DiscordError, discordApi } from './discord-api.js';
import { WebPresence } from './presence.js';
import { LOGIN_MS } from './seal.js';

const MINUTE = 60_000;
export const contactLine = (contact) => (contact ? `Liên hệ: ${escapeHtml(contact)}` : 'Người vận hành trang này chưa điền thông tin liên hệ.');
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sameText = (a, b) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

export function createWebApp({ accounts, catalog, baseUrl, clientId, clientSecret, ipHeader = '', contact = '', discordBase, now, beatMs }) {
  const base = new URL(baseUrl);
  const secure = base.protocol === 'https:';
  const discord = discordApi({ clientId, clientSecret, redirectUri: `${base.origin}/callback`, discordBase });
  const presence = new WebPresence({ accounts, discord, now, beatMs });

  // ---------- Cookie và người dùng ----------
  // Tiền tố __Host- buộc trình duyệt chỉ nhận cookie qua HTTPS và từ đúng tên miền này.
  const cookieName = (name) => (secure ? `__Host-${name}` : name);
  const setCookie = (name, value, maxAge) =>
    `${cookieName(name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  const readCookie = (req, name) =>
    req.headers.cookie?.split('; ').find((c) => c.startsWith(`${cookieName(name)}=`))?.slice(cookieName(name).length + 1) ?? '';
  const currentUser = (req) => accounts.findLogin(readCookie(req, 'coconut'));
  const requireUser = async (req) => {
    const id = await currentUser(req);
    if (!id) throw httpError(401, 'Bạn cần đăng nhập Discord trước.');
    return id;
  };

  // ---------- Giới hạn và chặn ----------
  const ipWait = rateLimit(300, MINUTE);
  const loginWait = rateLimit(10, MINUTE);
  const storeWait = rateLimit(60, MINUTE);

  function clientIp(req) {
    // Chỉ tin header do proxy phía trước tự ghi. Nếu là danh sách thì chỉ mục cuối là của proxy, phần trước ai cũng bịa được.
    const forwarded = ipHeader && req.headers[ipHeader]?.split(',').at(-1).trim();
    const ip = (forwarded || req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip; // một nhà dùng IPv6 có cả dải /64
  }

  function guard(req, pathname) {
    if (req.headers.host !== base.host) throw httpError(421, 'Sai địa chỉ.');
    allow(ipWait(clientIp(req)), 'Bạn thao tác quá nhanh. Thử lại sau {s} giây.');
    const { origin, 'sec-fetch-site': site = 'none' } = req.headers;
    const foreign = !['same-origin', 'none'].includes(site) && pathname.startsWith('/api/');
    // Yêu cầu có thay đổi dữ liệu bắt buộc phải khai nguồn, và nguồn phải là chính trang này.
    if (foreign || (req.method !== 'GET' && origin !== base.origin)) throw httpError(403, 'Không được phép.');
  }

  // ---------- Đường dẫn ----------
  const redirect = (res, location, cookies = []) => res.writeHead(302, { Location: location, 'Set-Cookie': cookies, 'Cache-Control': 'no-store' }).end();

  async function state(id) {
    const user = id && (await accounts.get(id));
    return user?.profile
      ? { web: true, connected: true, user: user.profile, active: user.card, problem: user.problem }
      : { web: true, connected: false, user: null, active: null };
  }

  async function toCard(body) {
    if (body.gameId === undefined) {
      const { activity, errors } = buildActivity({ ...body, platform: body.platform ?? 'desktop' });
      if (!activity.name) errors.name = 'Cần tên hoạt động.';
      return { key: 'custom', activity, errors };
    }
    const game = typeof body.gameId === 'string' && (await catalog.game(body.gameId));
    if (!game) throw httpError(400, 'Không có game này trong danh sách.');
    const { details, state, platform = 'desktop' } = body;
    const largeImage = await catalog.iconUrl(body.gameId).catch(() => null); // thiếu icon vẫn bật được thẻ
    const { activity, errors } = buildActivity({ type: 0, details, state, platform, largeImage });
    return { key: body.gameId, activity: { ...activity, name: game.name.slice(0, 128) }, errors };
  }

  function explain(err) {
    if (!(err instanceof DiscordError)) return err;
    const retryAfter = Math.ceil(err.retryMs / 1000);
    if (err.status === 429) return httpError(429, `Discord đang bận. Thử lại sau ${retryAfter} giây.`, { retryAfter });
    if (err.status === 401) return httpError(401, err.message);
    if (err.status === 0 || err.status >= 500) return httpError(502, 'Discord không phản hồi. Thử lại sau ít phút.');
    return httpError(502, `Discord từ chối thẻ này: ${err.message}`);
  }

  const listener = createApp({
    catalog,
    guard,
    bodyLimit: 100_000,
    headers: secure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {},
    canLookup: (id) => catalog.game(id), // người lạ không mượn máy chủ này để hỏi Discord về ID bất kỳ
    routes: {
      'GET /login': ({ req, res }) => {
        allow(loginWait(clientIp(req)), 'Bạn đăng nhập quá nhiều lần. Thử lại sau {s} giây.');
        const token = randomBytes(24).toString('base64url');
        redirect(res, discord.authorizeUrl(token), [setCookie('coconut-state', token, 600)]);
      },
      'GET /callback': async ({ req, res, url }) => {
        const back = (problem, cookies = []) => redirect(res, problem ? `/?loi=${problem}` : '/', [setCookie('coconut-state', '', 0), ...cookies]);
        const expected = readCookie(req, 'coconut-state');
        // So state trước mọi thứ khác: không có nó, kẻ xấu có thể đăng nhập bạn vào tài khoản của họ.
        if (!expected || !sameText(expected, url.searchParams.get('state') ?? '')) return back('het-han');
        const refused = url.searchParams.get('error');
        if (refused) return back(refused === 'access_denied' ? 'tu-choi' : refused === 'invalid_scope' ? 'quyen' : 'discord');
        try {
          const tokens = await discord.exchange(url.searchParams.get('code') ?? '');
          const { user, allowed } = await discord.whoAmI(tokens.access);
          if (!allowed) return back('quyen');
          const { id, username, global_name, avatar } = user;
          await presence.signIn({ id, username, global_name, avatar }, tokens);
          await accounts.deleteLogin(readCookie(req, 'coconut'));
          return back('', [setCookie('coconut', await accounts.createLogin(id), LOGIN_MS / 1000)]);
        } catch (err) {
          if (!(err instanceof DiscordError)) throw err;
          console.error(`Đăng nhập lỗi: Discord trả ${err.status} ${err.message}`);
          return back('discord');
        }
      },
      'GET /rieng-tu': async ({ res }) => {
        const page = await readFile(path.join(ROOT, 'web', 'rieng-tu.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...PAGE_HEADERS }).end(page.replace('{{CONTACT}}', () => contactLine(contact)));
      },
      'GET /api/state': async ({ req }) => state(await currentUser(req)),
      'GET /api/store': async ({ req }) => {
        const id = await currentUser(req);
        return id ? accounts.getStore(id) : {};
      },
      'PUT /api/store': async ({ req, body }) => {
        const id = await requireUser(req);
        allow(storeWait(id), 'Bạn lưu quá nhanh. Thử lại sau {s} giây.');
        await accounts.saveStore(id, body);
        return {};
      },
      'POST /api/start': async ({ req, body }) => {
        const id = await requireUser(req);
        const { key, activity, errors } = await toCard(body);
        if (Object.keys(errors).length) throw httpError(400, 'Có ô chưa đúng.', { errors });
        allow(await accounts.startWait(id), 'Discord chỉ nhận 5 lần đổi thẻ trong 20 giây. Thử lại sau {s} giây.');
        await presence
          .start(id, { key, activity, timer: body.timer !== false, resetMs: duration(body.resetHours, 60 * MINUTE), offMs: duration(body.offMinutes, MINUTE) })
          .catch((err) => {
            throw explain(err);
          });
        return state(id);
      },
      'POST /api/stop': async ({ req }) => {
        const id = await requireUser(req);
        await presence.stop(id);
        return state(id);
      },
      'POST /api/logout': async ({ req, res }) => {
        await accounts.deleteLogin(readCookie(req, 'coconut'));
        res.setHeader('Set-Cookie', setCookie('coconut', '', 0));
        return state();
      },
      'POST /api/delete': async ({ req, res }) => {
        await presence.remove(await requireUser(req));
        res.setHeader('Set-Cookie', setCookie('coconut', '', 0));
        return state();
      },
    },
  });
  return { listener, presence };
}

export function readConfig(env) {
  const problems = [];
  const base = URL.canParse(env.BASE_URL) && new URL(env.BASE_URL);
  if (!base) problems.push('BASE_URL phải là địa chỉ đầy đủ, ví dụ http://localhost:4320');
  else if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) problems.push('BASE_URL phải dùng https:// khi không chạy trên máy mình');
  if (!/^\d{17,20}$/.test(env.DISCORD_CLIENT_ID ?? '')) problems.push('DISCORD_CLIENT_ID phải là 17 đến 20 chữ số');
  if (!env.DISCORD_CLIENT_SECRET) problems.push('DISCORD_CLIENT_SECRET còn trống');
  if (!/^[0-9a-f]{64}$/i.test(env.DATA_KEY ?? '')) problems.push('DATA_KEY phải là 64 ký tự hex');
  if (problems.length) {
    throw new Error(`Cấu hình chưa đủ:\n- ${problems.join('\n- ')}`);
  }
  return {
    baseUrl: env.BASE_URL,
    clientId: env.DISCORD_CLIENT_ID,
    clientSecret: env.DISCORD_CLIENT_SECRET,
    dataKey: env.DATA_KEY,
    ipHeader: (env.IP_HEADER ?? '').toLowerCase(),
    contact: env.CONTACT,
  };
}

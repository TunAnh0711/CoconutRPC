// Discord giả cho bản web: trang đồng ý, OAuth2 và headless-sessions.
// Hình dạng theo tài liệu OAuth2 của Discord và https://docs.discord.foundation/resources/presence
import http from 'node:http';

export async function fakeDiscordWeb({ clientId, clientSecret, port = 0 }) {
  const fake = {
    calls: [], // mọi lời gọi API: { path, body }
    now: Date.now,
    sessions: new Map(), // mã phiên -> { userId, activity, until }, tự hết hạn sau 20 phút
    access: new Map(), // mã truy cập -> ID người dùng
    refresh: new Map(),
    revoked: [],
    user: { id: '111111111111111111', username: 'dua', global_name: 'Dừa', avatar: null }, // người sẽ bấm đồng ý
    scopes: ['identify', 'openid', 'sdk.social_layer_presence'],
    fail: null, // (path) => ({ status, body }) để giả lỗi
    cardOf: (userId) => [...fake.sessions.values()].find((s) => s.userId === userId && s.until > fake.now())?.activity,
    count: (path) => fake.calls.filter((c) => c.path === path).length,
  };
  const users = new Map();
  let serial = 0;
  const grant = (userId) => {
    const n = ++serial;
    fake.access.set(`truycap-${n}`, userId);
    fake.refresh.set(`lammoi-${n}`, userId);
    return { access_token: `truycap-${n}`, refresh_token: `lammoi-${n}`, token_type: 'Bearer', expires_in: 604800, scope: fake.scopes.join(' ') };
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const reply = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(status === 204 ? '' : JSON.stringify(body));
    if (url.pathname === '/oauth2/authorize') {
      const to = (params) => `${url.searchParams.get('redirect_uri')}?${new URLSearchParams({ ...params, state: url.searchParams.get('state') })}`;
      users.set(fake.user.id, { ...fake.user });
      return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
        `<h1>Discord giả, chỉ để thử</h1><p>Quyền: ${url.searchParams.get('scope')}</p>
         <p><a id="yes" href="${to({ code: `ma-${fake.user.id}` })}">Đồng ý với tên ${fake.user.global_name}</a></p>
         <p><a id="no" href="${to({ error: 'access_denied' })}">Từ chối</a></p>`,
      );
    }

    let raw = '';
    for await (const c of req) raw += c;
    const path = url.pathname.replace('/api/v10', '');
    const body = req.headers['content-type']?.includes('json') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
    fake.calls.push({ path, body });
    for (const [token, s] of fake.sessions) if (s.until <= fake.now()) fake.sessions.delete(token);
    const failure = fake.fail?.(path);
    if (failure) return reply(failure.status, failure.body ?? {});

    const auth = req.headers.authorization ?? '';
    if (path === '/oauth2/token' || path === '/oauth2/token/revoke') {
      if (auth !== `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`) return reply(401, { error: 'invalid_client' });
      if (path.endsWith('revoke')) {
        fake.revoked.push(body.token);
        fake.access.delete(body.token);
        return reply(200, {});
      }
      const userId = body.grant_type === 'refresh_token' ? fake.refresh.get(body.refresh_token) : body.code?.replace('ma-', '');
      if (!users.has(userId)) return reply(400, { error: 'invalid_grant' });
      fake.refresh.delete(body.refresh_token);
      return reply(200, grant(userId));
    }

    const userId = fake.access.get(auth.replace('Bearer ', ''));
    if (!userId) return reply(401, { message: '401: Unauthorized' });
    if (path === '/oauth2/@me') return reply(200, { scopes: fake.scopes, user: users.get(userId) });
    if (path === '/users/@me/headless-sessions') {
      const activity = body.activities?.[0];
      if (!activity?.application_id || !activity.platform || !activity.name || activity.type === undefined) return reply(400, { message: 'Invalid Form Body' });
      if (body.token && !fake.sessions.delete(body.token)) return reply(404, { message: 'Unknown Session' });
      const token = `phien-${++serial}`; // mã phiên đổi sau mỗi lần gửi, như Discord thật
      fake.sessions.set(token, { userId, activity, until: fake.now() + 20 * 60_000 });
      return reply(200, { token, activities: [activity] });
    }
    if (path === '/users/@me/headless-sessions/delete') return fake.sessions.delete(body.token) ? reply(204) : reply(404, { message: 'Unknown Session' });
    reply(404, {});
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  fake.base = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => {
    server.closeAllConnections();
    return new Promise((r) => server.close(r));
  };
  return fake;
}

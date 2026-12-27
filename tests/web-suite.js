// Bộ kiểm thử bản web, chạy như nhau trên mọi kiểu lưu trữ. storage: { open(options), dump(), close() }.
// ipLimits = false: nơi hạn mức theo IP do nền tảng lo, như Netlify.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fakeDiscordWeb } from './fake-discord-web.js';

const CLIENT = { clientId: '555555555555555555', clientSecret: 'bi-mat-cua-app' };
const KEY = 'ab'.repeat(32);

export function webSuite(makeStorage, { ipLimits = true } = {}) {
const GAME = '200000000000000000';
const MINUTE = 60_000;
const A = { id: '111111111111111111', username: 'dua', global_name: 'Dừa', avatar: null };
const B = { id: '222222222222222222', username: 'cau', global_name: 'Cau', avatar: null };

let discord, web, dir, port, clock, outside, storage;
const catalogFetch = async (url) => {
  outside.push(url);
  return url.endsWith('/detectable') ? Response.json([{ id: GAME, name: 'Trò Dừa', icon_hash: 'abc', aliases: [] }]) : new Response('', { status: 404 });
};
async function boot(over = {}) {
  // Cần biết cổng trước khi tạo, vì địa chỉ trang nằm trong cấu hình.
  const probe = http.createServer();
  await new Promise((r) => probe.listen(port ?? 0, '127.0.0.1', r));
  port = probe.address().port;
  await new Promise((r) => probe.close(r));
  web = await storage.open({ baseUrl: `http://127.0.0.1:${port}`, ...CLIENT, dataKey: KEY, dataDir: dir, fetchImpl: catalogFetch, discordBase: discord.base, now: () => clock, ...over });
  await new Promise((r) => web.server.listen(port, '127.0.0.1', r));
}
beforeEach(async () => {
  clock = Date.now();
  outside = [];
  port = undefined;
  dir = await mkdtemp(path.join(tmpdir(), 'coconut-web-'));
  discord = await fakeDiscordWeb(CLIENT);
  discord.now = () => clock;
  storage = await makeStorage(dir);
  await boot();
});
afterEach(async () => {
  await web.close();
  await discord.close();
  await storage.close();
  await rm(dir, { recursive: true, force: true });
});

// Trình duyệt tối giản: nhớ cookie, không tự theo chuyển hướng.
function browser() {
  const jar = new Map();
  const go = (method, url, { body, headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const base = `http://127.0.0.1:${port}`;
      const req = http.request(
        new URL(url, base),
        {
          method,
          agent: false, // không dùng lại kết nối cũ sau khi máy chủ khởi động lại
          headers: {
            Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
            ...(method !== 'GET' && { Origin: base, 'Content-Type': 'application/json' }),
            ...headers,
          },
        },
        async (res) => {
          let text = '';
          for await (const c of res) text += c;
          for (const c of res.headers['set-cookie'] ?? []) {
            const [, name, value] = c.match(/^([^=]+)=([^;]*)/);
            value ? jar.set(name, value) : jar.delete(name);
          }
          const json = res.headers['content-type']?.includes('json') ? JSON.parse(text) : null;
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        },
      );
      req.on('error', reject);
      req.end(body && JSON.stringify(body));
    });
  const me = {
    jar,
    get: (url, headers) => go('GET', url, { headers }),
    post: (url, body = {}, headers) => go('POST', url, { body, headers }),
    put: (url, body) => go('PUT', url, { body }),
    async login(user = A, click = 'yes') {
      discord.user = user;
      const consent = await (await fetch((await me.get('/login')).headers.location)).text();
      return me.get(consent.match(new RegExp(`id="${click}" href="([^"]+)"`))[1].replaceAll('&amp;', '&'));
    },
  };
  return me;
}
const signedIn = async (user) => {
  const b = browser();
  await b.login(user);
  return b;
};

test('đăng nhập: cookie khoá chặt, thấy đúng tên, mã truy cập không nằm trần trên đĩa', async () => {
  const b = browser();
  const res = await b.login();
  assert.equal(res.headers.location, '/');
  const cookie = res.headers['set-cookie'].find((c) => c.startsWith('coconut='));
  assert.match(cookie, /HttpOnly; SameSite=Lax/);
  const { json } = await b.get('/api/state');
  assert.equal(json.user.global_name, 'Dừa');
  assert.doesNotMatch(JSON.stringify(json), /truycap|lammoi/, 'không đưa mã truy cập ra trình duyệt');
  const token = b.jar.get('coconut');
  const bytes = await storage.dump();
  assert.ok(bytes.length > 100);
  for (const secret of ['truycap-', 'lammoi-', 'global_name', token]) assert.equal(bytes.includes(secret), false, `kho dữ liệu chứa ${secret}`);
});

test('chạy HTTPS thì cookie có Secure và tiền tố __Host-', async () => {
  await web.close();
  await boot({ baseUrl: 'https://coconut.example' });
  const res = await browser().get('/login', { Host: 'coconut.example' });
  assert.match(res.headers['set-cookie'][0], /^__Host-coconut-state=.*; Secure$/);
  assert.match(res.headers['strict-transport-security'], /max-age/);
});

test('callback giả, sai state hoặc dùng lại đều bị từ chối trước khi gọi Discord', async () => {
  const victim = browser();
  assert.equal((await victim.get(`/callback?code=ma-${B.id}&state=doan-mo`)).headers.location, '/?loi=het-han');
  await victim.get('/login');
  for (const state of ['', 'sai', 'é'.repeat(16)]) {
    assert.equal((await victim.get(`/callback?code=ma-${B.id}&state=${encodeURIComponent(state)}`)).headers.location, '/?loi=het-han');
    await victim.get('/login');
  }
  assert.equal(discord.count('/oauth2/token'), 0);
  assert.equal((await victim.get('/api/state')).json.user, null);
});

test('người dùng từ chối, hoặc Discord không cấp quyền đặt hoạt động', async () => {
  const b = browser();
  assert.equal((await b.login(A, 'no')).headers.location, '/?loi=tu-choi');
  discord.scopes = ['identify'];
  assert.equal((await b.login()).headers.location, '/?loi=quyen');
  assert.equal((await b.get('/api/state')).json.user, null);
});

test('bật thẻ game: tên và icon do máy chủ tra, đúng hệ máy', async () => {
  const b = await signedIn();
  const { status, json } = await b.post('/api/start', { gameId: GAME, name: 'Tên giả', details: 'Leo hạng', platform: 'ps5' });
  assert.equal(status, 200);
  assert.equal(json.active.key, GAME);
  assert.deepEqual(discord.cardOf(A.id), {
    application_id: CLIENT.clientId, type: 0, name: 'Trò Dừa', details: 'Leo hạng', platform: 'ps5',
    assets: { large_image: `https://cdn.discordapp.com/app-icons/${GAME}/abc.png?size=128` },
    timestamps: { start: clock },
  });
});

test('thẻ tự đặt: nút là cặp chữ và link, thiếu tên hoặc sai hệ máy thì báo tại ô', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 3, name: 'yumi', buttons: [{ label: 'hoho', url: 'https://e.com' }], timer: false });
  const card = discord.cardOf(A.id);
  assert.deepEqual(card.buttons, [{ label: 'hoho', url: 'https://e.com' }]);
  assert.equal(card.platform, 'desktop');
  assert.equal('timestamps' in card, false);
  const bad = await b.post('/api/start', { type: 0, platform: 'toString' });
  assert.deepEqual(Object.keys(bad.json.errors).sort(), ['name', 'platform']);
  assert.equal((await b.post('/api/start', { gameId: '999999999999999999' })).status, 400);
  assert.equal((await b.post('/api/start', { gameId: { $gt: '' } })).status, 400);
});

test('hai người dùng tách biệt hoàn toàn', async () => {
  const [a, b] = [await signedIn(A), await signedIn(B)];
  await a.post('/api/start', { type: 0, name: 'Của Dừa' });
  await b.post('/api/start', { type: 0, name: 'Của Cau' });
  await a.put('/api/store', { templates: [{ name: 'riêng của Dừa' }] });
  await b.post('/api/stop');
  assert.equal(discord.cardOf(A.id).name, 'Của Dừa');
  assert.equal(discord.cardOf(B.id), undefined);
  assert.deepEqual((await b.get('/api/store')).json, {});
  assert.equal((await a.get('/api/store')).json.templates[0].name, 'riêng của Dừa');
});

test('chưa đăng nhập hoặc cookie bịa thì không làm được gì', async () => {
  const stranger = browser();
  for (const token of [undefined, 'x', A.id]) {
    if (token) stranger.jar.set('coconut', token);
    for (const url of ['/api/start', '/api/stop', '/api/delete']) assert.equal((await stranger.post(url, { type: 0, name: 'xx' })).status, 401);
    assert.equal((await stranger.put('/api/store', {})).status, 401);
  }
});

test('trang khác không bấm hộ được người đang đăng nhập', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 0, name: 'Giữ nguyên' });
  for (const headers of [{ Origin: 'https://evil.example' }, { Origin: '' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    assert.equal((await b.post('/api/stop', {}, headers)).status, 403);
    assert.equal((await b.post('/api/delete', {}, headers)).status, 403);
  }
  assert.equal((await b.get('/api/state', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await b.get('/', { Host: 'evil.example' })).status, 421);
  assert.equal(discord.cardOf(A.id).name, 'Giữ nguyên');
});

test('thẻ được gửi lại trước khi hết 20 phút, bằng mã phiên mới nhất, đồng hồ không đổi', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 0, name: 'Bền bỉ' });
  const started = discord.cardOf(A.id).timestamps.start;
  for (let i = 0; i < 4; i++) {
    const before = discord.count('/users/@me/headless-sessions');
    clock += 13 * MINUTE;
    await web.presence.tick();
    assert.equal(discord.count('/users/@me/headless-sessions'), before, 'chưa tới lúc thì không gửi');
    clock += 3 * MINUTE;
    await web.presence.tick();
    assert.equal(discord.count('/users/@me/headless-sessions'), before + 1);
  }
  assert.equal(discord.sessions.size, 1);
  assert.equal(discord.cardOf(A.id).timestamps.start, started);
});

test('hẹn giờ tắt và đồng hồ đếm lại đúng giờ', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 0, name: 'Đếm lại', resetHours: 1, offMinutes: 90 });
  const first = clock;
  clock = first + 60 * MINUTE;
  await web.presence.tick();
  assert.equal(discord.cardOf(A.id).timestamps.start, clock);
  clock = first + 76 * MINUTE; // nhịp giữ thẻ bình thường, để phiên còn sống tới lúc hẹn tắt
  await web.presence.tick();
  assert.equal(discord.sessions.size, 1);
  clock = first + 90 * MINUTE;
  await web.presence.tick();
  assert.equal(discord.sessions.size, 0);
  assert.equal((await b.get('/api/state')).json.active, null);
});

test('máy chủ khởi động lại: thẻ và đăng nhập vẫn còn', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 0, name: 'Sống sót' });
  await web.close();
  await boot();
  clock += 15 * MINUTE + 1;
  await web.presence.tick();
  assert.equal((await b.get('/api/state')).json.active.activity.name, 'Sống sót');
  assert.equal(discord.sessions.size, 1);
});

test('máy chủ nghỉ lâu hoặc Discord mất phiên: tự tạo phiên mới', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 0, name: 'Trở lại' });
  discord.sessions.clear();
  clock += 15 * MINUTE + 1;
  await web.presence.tick();
  assert.equal(discord.cardOf(A.id).name, 'Trở lại');
});

test('mã truy cập hết hạn: tự đổi mã mới; bị thu hồi: tắt thẻ và mời đăng nhập lại', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 0, name: 'Đổi mã' });
  discord.access.clear();
  clock += 15 * MINUTE + 1;
  await web.presence.tick();
  assert.equal(discord.cardOf(A.id).name, 'Đổi mã');
  discord.access.clear();
  discord.refresh.clear();
  clock += 15 * MINUTE + 1;
  await web.presence.tick();
  const { json } = await b.get('/api/state');
  assert.equal(json.active, null);
  assert.match(json.problem, /Đăng nhập lại/);
  assert.equal((await b.post('/api/start', { type: 0, name: 'Thử nữa' })).status, 401);
  await b.login();
  assert.equal((await b.post('/api/start', { type: 0, name: 'Đã về' })).status, 200);
  assert.equal((await b.get('/api/state')).json.problem, null);
});

test('Discord giới hạn hoặc sập: chờ rồi gửi lại, không bỏ thẻ và không dội liên tục', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 0, name: 'Kiên nhẫn' });
  discord.fail = () => ({ status: 429, body: { retry_after: 120 } });
  clock += 15 * MINUTE + 1;
  await web.presence.tick();
  const before = discord.calls.length;
  clock += 119_000;
  await web.presence.tick();
  assert.equal(discord.calls.length, before);
  const res = await b.post('/api/start', { type: 0, name: 'Nóng vội' });
  assert.equal(res.status, 429);
  assert.equal(res.headers['retry-after'], '120');
  discord.fail = () => ({ status: 503 });
  clock += 2000;
  await web.presence.tick();
  discord.fail = null;
  clock += MINUTE;
  await web.presence.tick();
  assert.equal(discord.cardOf(A.id).name, 'Kiên nhẫn');
});

test('tắt thẻ lúc Discord sập: nói thật với người dùng, rồi gỡ khi Discord trở lại', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 0, name: 'Khó gỡ' });
  discord.fail = () => ({ status: 503 });
  const { json } = await b.post('/api/stop');
  assert.equal(json.active, null);
  assert.match(json.problem, /tối đa 20 phút/);
  discord.fail = null;
  clock += MINUTE;
  await web.presence.tick();
  assert.equal(discord.sessions.size, 0);
  assert.equal((await b.get('/api/state')).json.problem, null);
});

test('xoá tài khoản: gỡ thẻ, trả quyền, không còn dấu vết, cookie cũ vô dụng', async () => {
  const [a, b] = [await signedIn(A), await signedIn(B)];
  await a.post('/api/start', { type: 0, name: 'Sắp xoá' });
  await a.put('/api/store', { templates: [{ name: 'dau-vet-rieng' }] });
  const old = a.jar.get('coconut');
  assert.equal((await a.post('/api/delete')).status, 200);
  assert.equal(discord.cardOf(A.id), undefined);
  assert.equal(discord.revoked.length, 1);
  a.jar.set('coconut', old);
  assert.equal((await a.get('/api/state')).json.user, null);
  assert.equal((await b.get('/api/state')).json.user.username, 'cau');
  await web.close();
  const left = await storage.dump();
  assert.equal(left.includes('dau-vet-rieng'), false);
  assert.equal(left.includes(A.id), false);
  await boot();
});

test('đăng xuất huỷ cookie nhưng thẻ vẫn chạy', async () => {
  const b = await signedIn();
  await b.post('/api/start', { type: 0, name: 'Vẫn chạy' });
  const old = b.jar.get('coconut');
  await b.post('/api/logout');
  b.jar.set('coconut', old);
  assert.equal((await b.get('/api/state')).json.user, null);
  assert.equal(discord.cardOf(A.id).name, 'Vẫn chạy');
});

test('mất DATA_KEY: không sập, không lộ gì, chỉ cần đăng nhập lại', async (t) => {
  t.mock.method(console, 'error', () => {});
  const b = await signedIn();
  await web.close();
  await boot({ dataKey: 'cd'.repeat(32) });
  assert.equal((await b.get('/api/state')).status, 200);
  assert.equal((await b.post('/api/start', { type: 0, name: 'Khoá sai' })).status, 401);
  await b.login();
  assert.equal((await b.post('/api/start', { type: 0, name: 'Ổn rồi' })).status, 200);
});

test('giới hạn đổi thẻ tính theo từng người', async () => {
  const [a, b] = [await signedIn(A), await signedIn(B)];
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await a.post('/api/start', { type: 0, name: `lần ${i}` })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429]);
  assert.equal((await a.post('/api/stop')).status, 200, 'tắt thì luôn được');
  assert.equal((await b.post('/api/start', { type: 0, name: 'không bị vạ lây' })).status, 200);
});

test('hạn mức theo IP không lách được bằng X-Forwarded-For', { skip: !ipLimits }, async () => {
  const logins = [];
  for (let i = 0; i < 12; i++) logins.push((await browser().get('/login', { 'X-Forwarded-For': `10.0.0.${i}` })).status);
  assert.equal(logins.at(-1), 429);
});

test('sau proxy: mỗi IP một hạn mức, phần khách tự bịa thì bỏ qua', { skip: !ipLimits }, async () => {
  await web.close();
  await boot({ ipHeader: 'x-real-ip' });
  const login = async (ip) => (await browser().get('/login', { 'X-Real-IP': ip })).status;
  for (let i = 0; i < 10; i++) assert.equal(await login(`bia-${i}, 1.1.1.1`), 302);
  assert.equal(await login('bia-moi, 1.1.1.1'), 429);
  assert.equal(await login('2.2.2.2'), 302, 'người khác không bị vạ lây');
});

test('người lạ không mượn máy chủ để dò Discord, kho lưu có giới hạn dung lượng', async () => {
  const b = await signedIn();
  await b.get('/api/games');
  const before = outside.length;
  assert.equal((await b.get('/api/icon/300000000000000000')).status, 404);
  assert.equal(outside.length, before);
  assert.equal((await b.get('/api/app?id=300000000000000000')).status, 404);
  assert.equal((await b.put('/api/store', { x: 'a'.repeat(100_001) })).status, 413);
});

test('tắt đúng lúc nhịp hẹn giờ đang gửi lại: thẻ không sống dậy', async () => {
  const b = await signedIn();
  for (let i = 0; i < 4; i++) {
    assert.equal((await b.post('/api/start', { type: 0, name: `Vòng ${i}` })).status, 200);
    clock += 15 * MINUTE + 1;
    await Promise.all([web.presence.tick(), b.post('/api/stop'), web.presence.tick()]);
    await web.presence.tick();
    assert.equal(discord.cardOf(A.id), undefined);
    assert.equal((await b.get('/api/state')).json.active, null);
  }
});

test('nhiều tab bấm cùng lúc: tối đa 5 lần, thẻ lưu khớp thẻ trên Discord, không sót phiên', async () => {
  const b = await signedIn();
  const res = await Promise.all(Array.from({ length: 9 }, (_, i) => b.post('/api/start', { type: 0, name: `Tab ${i}` })));
  assert.equal(res.filter((r) => r.status === 200).length, 5);
  assert.equal(res.filter((r) => r.status === 429).length, 4);
  assert.equal(discord.sessions.size, 1);
  assert.equal((await b.get('/api/state')).json.active.activity.name, discord.cardOf(A.id).name);
});

test('trang riêng tư: chèn liên hệ an toàn', async () => {
  await web.close();
  await boot({ contact: '<script>alert(1)</script>' });
  const { text } = await browser().get('/rieng-tu');
  assert.doesNotMatch(text, /<script>/);
  assert.doesNotMatch(text, /\{\{/);
});
}

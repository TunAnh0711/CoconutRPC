// Mở bản web với Discord giả, để xem giao diện và thử đăng nhập mà không cần ứng dụng Discord thật.
import path from 'node:path';
import { ROOT } from '../http.js';
import { createWeb } from '../web/server.js';
import { fakeDiscordWeb } from './fake-discord-web.js';

const app = { clientId: '555555555555555555', clientSecret: 'chi-de-thu' };
const discord = await fakeDiscordWeb({ ...app, port: 4331 });
const web = createWeb({ ...app, baseUrl: 'http://localhost:4330', dataKey: '0'.repeat(64), dataDir: path.join(ROOT, 'data', 'demo'), discordBase: discord.base, contact: 'demo' });
web.server.listen(4330, '127.0.0.1', () => {
  web.presence.watch();
  console.log('Bản thử với Discord giả: http://localhost:4330');
});
let last = '';
setInterval(() => {
  const now = JSON.stringify([...discord.sessions.values()].map((s) => s.activity));
  if (now !== last) console.log('Discord giả đang giữ:', (last = now));
}, 1000);

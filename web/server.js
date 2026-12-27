// Bản web trên máy chủ chạy liên tục, dữ liệu trong một file SQLite. Cũng là cách chạy thử trên máy mình.
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCatalog } from '../catalog.js';
import { ROOT } from '../http.js';
import { openAccounts } from './accounts.js';
import { createWebApp, readConfig } from './app.js';

export function createWeb({ dataDir = path.join(ROOT, 'data'), dataKey, fetchImpl, accounts, ...options }) {
  mkdirSync(dataDir, { recursive: true });
  accounts ??= openAccounts(path.join(dataDir, 'web.db'), dataKey);
  const catalog = createCatalog({ file: path.join(dataDir, 'games.json'), fetchImpl });
  const { listener, presence } = createWebApp({ accounts, catalog, ...options });
  const server = http.createServer(listener);
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  return {
    server,
    presence,
    async close() {
      server.closeAllConnections();
      if (server.listening) await new Promise((done) => server.close(done));
      await presence.close();
      await accounts.close();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let config;
  try {
    config = readConfig(process.env);
  } catch (err) {
    console.error(`${err.message}\nSửa trong file .env rồi chạy lại.`);
    process.exit(1);
  }
  const web = createWeb({ ...config, dataDir: process.env.DATA_DIR || undefined });
  web.server.listen(Number(process.env.PORT) || 4320, process.env.HOST || '127.0.0.1', () => {
    web.presence.watch();
    console.log(`Coconut web đang chạy tại ${config.baseUrl}`);
  });
  // Tắt gọn: thẻ của người dùng còn hiện tối đa 20 phút, đủ để khởi động lại mà không ai thấy gián đoạn.
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => web.close().then(() => process.exit(0)));
}

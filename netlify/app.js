// Ghép bản web với Netlify: dữ liệu ở Netlify Blobs, yêu cầu tới dưới dạng Request thay vì req/res của Node.
import path from 'node:path';
import { Readable } from 'node:stream';
import { getStore } from '@netlify/blobs';
import { createCatalog } from '../catalog.js';
import { openBlobAccounts } from '../web/accounts-blobs.js';
import { createWebApp, readConfig } from '../web/app.js';

// File do netlify/build.js tạo và được đóng gói kèm hàm.
const catalog = createCatalog({ file: path.resolve('dist/games.json'), refresh: false });

export function coconut(options) {
  const config = readConfig(process.env);
  const accounts = openBlobAccounts(getStore({ name: 'coconut', consistency: 'strong' }), config.dataKey);
  // Nhịp hẹn giờ chạy 5 phút một lần, nên gửi lại từ phút thứ 9: lỡ một nhịp vẫn còn kịp trước phút 20.
  return createWebApp({ ...config, accounts, catalog, beatMs: 9 * 60_000, ...options });
}

export async function answer(listener, request, ip) {
  const url = new URL(request.url);
  const body = request.body ? Buffer.from(await request.arrayBuffer()) : Buffer.alloc(0);
  const req = Object.assign(Readable.from([body]), {
    method: request.method,
    url: url.pathname + url.search,
    headers: { ...Object.fromEntries(request.headers), host: url.host },
    socket: { remoteAddress: ip },
  });
  return new Promise((resolve) => {
    const headers = new Headers();
    let status = 200;
    const res = {
      writableEnded: false,
      setHeader(name, value) {
        headers.delete(name);
        for (const v of [value].flat()) headers.append(name, v); // nhiều Set-Cookie phải là nhiều dòng riêng
      },
      writeHead(code, extra = {}) {
        status = code;
        for (const [name, value] of Object.entries(extra)) res.setHeader(name, value);
        return res;
      },
      end(content) {
        res.writableEnded = true;
        resolve(new Response(content || null, { status, headers }));
      },
    };
    listener(req, res);
  });
}

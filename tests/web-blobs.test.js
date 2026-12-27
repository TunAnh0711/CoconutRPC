// Chạy đúng đường mà Netlify sẽ chạy: thư viện @netlify/blobs thật, và hàm nhận Request trả Response.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { getStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import { createCatalog } from '../catalog.js';
import { answer } from '../netlify/app.js';
import { openBlobAccounts } from '../web/accounts-blobs.js';
import { createWebApp } from '../web/app.js';
import { webSuite } from './web-suite.js';

async function localBlobs(directory) {
  const server = new BlobsServer({ directory, token: 'thu' });
  const url = `http://127.0.0.1:${(await server.start()).port}`;
  // Dịch vụ thật ghi có điều kiện một cách nguyên tử, máy chủ cục bộ này thì không: nó đọc, so, rồi mới ghi file.
  // Cho từng lời gọi đi lần lượt để có lại tính chất đó. Các bên vẫn chen vào giữa hai lời gọi của nhau.
  let last = Promise.resolve();
  const oneAtATime = (...args) => {
    const result = last.then(async () => {
      const res = await fetch(...args);
      return new Response([204, 304].includes(res.status) ? null : await res.arrayBuffer(), res);
    });
    last = result.catch(() => {});
    return result;
  };
  return { server, store: getStore({ name: 'coconut', siteID: 'thu', token: 'thu', edgeURL: url, uncachedEdgeURL: url, consistency: 'strong', fetch: oneAtATime }) };
}

test('khoá: hàm chết giữa chừng không khoá người dùng mãi, và mỗi lúc chỉ một bên được vào', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'coconut-khoa-'));
  const { server, store } = await localBlobs(dir);
  const [a, b] = [openBlobAccounts(store, 'ab'.repeat(32)), openBlobAccounts(store, 'ab'.repeat(32))];
  await store.setJSON('lock/1', { until: Date.now() - 1 });
  let inside = 0;
  let most = 0;
  const work = async () => {
    most = Math.max(most, ++inside);
    await new Promise((r) => setTimeout(r, 20));
    inside--;
  };
  await Promise.all([a.lock('1', work), b.lock('1', work), a.lock('1', work), b.lock('1', work)]);
  assert.equal(most, 1);
  await assert.rejects(a.lock('1', async () => { throw new Error('hỏng'); }), /hỏng/);
  await b.lock('1', work); // lỗi bên trong vẫn phải trả khoá
  assert.equal(await store.get('lock/1'), null);
  // Khoá quá hạn bị bên khác dọn mất ngay giữa lúc đọc và lúc ghi.
  await store.setJSON('lock/1', { until: Date.now() - 1 });
  const vanishing = { ...store, setJSON: store.setJSON.bind(store), delete: store.delete.bind(store), get: store.get.bind(store), list: store.list.bind(store), async getWithMetadata(...args) {
    const seen = await store.getWithMetadata(...args);
    await store.delete('lock/1');
    return seen;
  } };
  await openBlobAccounts(vanishing, 'ab'.repeat(32)).lock('1', work);
  await server.stop();
  await rm(dir, { recursive: true });
});

webSuite(async (dir) => {
  const directory = path.join(dir, 'blobs');
  const { server: blobsServer, store } = await localBlobs(directory);
  return {
    open({ dataDir, dataKey, fetchImpl, ...options }) {
      const catalog = createCatalog({ file: path.join(dataDir, 'games.json'), fetchImpl });
      // Mỗi yêu cầu dựng lại từ đầu, như khi mỗi lần gọi rơi vào một máy khác nhau.
      const build = () => createWebApp({ accounts: openBlobAccounts(store, dataKey), catalog, ...options });
      const { presence } = build();
      const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) headers.set(name, value);
        const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
        const response = await answer(build().listener, request, req.socket.remoteAddress);
        res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'set-cookie': response.headers.getSetCookie() });
        res.end(Buffer.from(await response.arrayBuffer()));
      });
      return { server, presence, close: () => (server.closeAllConnections(), new Promise((done) => server.close(done))) };
    },
    async dump() {
      const names = await readdir(directory, { recursive: true, withFileTypes: true });
      const files = names.filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
      return (await Promise.all(files.map(async (f) => f.slice(directory.length) + (await readFile(f, 'latin1'))))).join('\n');
    },
    close: () => blobsServer.stop(),
  };
}, { ipLimits: false });

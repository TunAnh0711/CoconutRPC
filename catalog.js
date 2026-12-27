// Danh sách game công khai của Discord và tra icon. Dùng chung cho bản trên máy và bản web.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { httpError, rateLimit } from './http.js';

const HOUR = 3_600_000;

export async function writeJson(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(data));
  await rename(`${file}.tmp`, file); // mất điện giữa chừng không làm hỏng file cũ
}

// Danh sách gốc nặng 13 MB, rút gọn rồi giữ trên máy 7 ngày.
export async function loadGames(file, fetchImpl = fetch) {
  const age = await stat(file).then((s) => Date.now() - s.mtimeMs, () => Infinity);
  if (age > 7 * 24 * HOUR) {
    try {
      const res = await fetchImpl('https://discord.com/api/v10/applications/detectable', { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await writeJson(file, (await res.json()).map((g) => [g.id, g.name, g.icon_hash ?? null, g.aliases ?? []]));
    } catch (err) {
      if (age === Infinity) throw httpError(502, `Không tải được danh sách game (${err.message}). Kiểm tra mạng rồi tải lại trang.`);
    }
  }
  return readFile(file);
}

// refresh = false: chỉ dùng file có sẵn, cho nơi không ghi được đĩa như Netlify.
export function createCatalog({ file, fetchImpl = fetch, refresh = true }) {
  const lookupWait = rateLimit(200, 60_000);
  const apps = new Map();
  let games = null;
  let loadedAt = 0;
  let appQueue = Promise.resolve();
  let discordPausedUntil = 0;

  // Máy chủ web chạy hàng tháng nên mỗi ngày kiểm tra lại một lần.
  function load() {
    if (!games || (refresh && Date.now() - loadedAt > 24 * HOUR)) {
      loadedAt = Date.now();
      games = (refresh ? loadGames(file, fetchImpl) : readFile(file)).then((raw) => ({
        raw,
        gzip: refresh ? gzipSync(raw) : null,
        byId: new Map(JSON.parse(raw).map(([id, name, icon]) => [id, { name, icon }])),
      }));
      games.catch(() => (games = null));
    }
    return games;
  }

  // Hỏi lần lượt từng app, và nghỉ khi Discord bảo nghỉ, để máy không bị Discord chặn.
  async function lookupApp(id) {
    if (!apps.has(id)) {
      const wait = Math.ceil((discordPausedUntil - Date.now()) / 1000);
      const retryAfter = wait > 0 ? wait : lookupWait();
      if (retryAfter) throw httpError(429, 'Đang hỏi Discord quá nhiều, chờ một lát.', { retryAfter });
      const found = appQueue.then(async () => {
        const res = await fetchImpl(`https://discord.com/api/v10/applications/${id}/rpc`, { signal: AbortSignal.timeout(10_000) });
        if (res.status === 404) return null;
        if (res.status === 429) discordPausedUntil = Date.now() + (Number(res.headers.get('retry-after')) || 60) * 1000;
        if (!res.ok) throw httpError(502, `Discord trả lỗi ${res.status}.`);
        const { name, icon } = await res.json();
        return { name, icon };
      });
      appQueue = found.catch(() => apps.delete(id));
      apps.set(id, found);
    }
    return apps.get(id);
  }

  async function iconUrl(id) {
    const icon = (await load().catch(() => null))?.byId.get(id)?.icon ?? (await lookupApp(id))?.icon;
    return icon ? `https://cdn.discordapp.com/app-icons/${id}/${icon}.png?size=128` : null;
  }

  return { load, lookupApp, iconUrl, game: async (id) => (await load()).byId.get(id) };
}

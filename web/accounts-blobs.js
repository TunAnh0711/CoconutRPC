// Kho tài khoản bằng Netlify Blobs. Mỗi lần gọi có thể là một máy khác nhau, nên khoá và hạn mức cũng nằm trong kho.
// blobs phải mở với consistency: 'strong'.
import { randomUUID } from 'node:crypto';
import { httpError } from '../http.js';
import { LOGIN_MS, hash, newToken, sealer } from './seal.js';

const LOCK_MS = 60_000; // bằng thời gian chạy tối đa của một hàm: hàm chết giữa chừng thì khoá tự hết hạn
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function openBlobAccounts(blobs, dataKey) {
  const { seal, unseal } = sealer(dataKey);
  const pack = (id, data) => data && seal(id, data).toString('base64');
  const unpack = (id, text) => text && unseal(id, Buffer.from(text, 'base64'));
  const read = (key) => blobs.get(key, { type: 'json' });
  const user = (id) => `user/${id}`;

  // Ghi nếu kho vẫn đúng như lúc đọc (seen). Mục đó vừa bị xoá thì Blobs ném lỗi 404 thay vì báo không ghi được.
  async function writeIfSame(key, value, seen) {
    try {
      return (await blobs.setJSON(key, value, seen ? { onlyIfMatch: seen.etag } : { onlyIfNew: true })).modified;
    } catch (err) {
      if (seen && err.status === 404) return false;
      throw err;
    }
  }

  // Chỉ gọi khi đang giữ khoá của người đó, nên đọc rồi ghi là an toàn.
  async function patch(id, change) {
    const row = await read(user(id));
    if (row) await blobs.setJSON(user(id), { ...row, ...change });
  }

  // Cookie có dạng <id>.<mã>, để tìm thẳng tới đúng người mà không phải dò cả kho.
  function loginKey(cookie) {
    const [, id, token] = cookie?.match(/^(\d{17,20})\.([\w-]{43})$/) ?? [];
    return id && { id, key: `login/${id}/${hash(token)}` };
  }

  return {
    async get(id) {
      const row = await read(user(id));
      return row && { profile: unpack(id, row.profile), secrets: unpack(id, row.secrets), card: row.card, dueAt: row.dueAt, problem: row.problem };
    },
    async signIn(profile, secrets) {
      const { id } = profile;
      const row = (await read(user(id))) ?? { card: null, dueAt: null };
      await blobs.setJSON(user(id), { ...row, profile: pack(id, profile), secrets: pack(id, secrets), problem: null });
    },
    saveSecrets: (id, secrets) => patch(id, { secrets: pack(id, secrets) }),
    async saveCard(id, card, dueAt, problem = null) {
      // Ghi dấu trước khi lưu thẻ và xoá dấu sau cùng: đứt giữa chừng thì chỉ thừa một lần kiểm tra, không sót thẻ.
      if (dueAt) await blobs.setJSON(`due/${id}`, {});
      await patch(id, { card, dueAt, problem });
      if (!dueAt) await blobs.delete(`due/${id}`);
    },
    getStore: async (id) => (await read(`store/${id}`)) ?? {},
    saveStore: (id, store) => blobs.setJSON(`store/${id}`, store),
    due: async () => (await blobs.list({ prefix: 'due/' })).blobs.map((b) => b.key.slice(4)),
    async remove(id) {
      const logins = (await blobs.list({ prefix: `login/${id}/` })).blobs.map((b) => b.key);
      await Promise.all([user(id), `store/${id}`, `due/${id}`, `rate/${id}`, ...logins].map((key) => blobs.delete(key)));
    },

    async createLogin(id) {
      for (const { key } of (await blobs.list({ prefix: `login/${id}/` })).blobs) {
        if (((await read(key))?.expiresAt ?? 0) <= Date.now()) await blobs.delete(key);
      }
      const cookie = `${id}.${newToken()}`;
      await blobs.setJSON(loginKey(cookie).key, { expiresAt: Date.now() + LOGIN_MS });
      return cookie;
    },
    async findLogin(cookie) {
      const login = loginKey(cookie);
      return login && (await read(login.key))?.expiresAt > Date.now() ? login.id : undefined;
    },
    async deleteLogin(cookie) {
      const login = loginKey(cookie);
      if (login) await blobs.delete(login.key);
    },

    // Đếm 5 lần trong 20 giây. Hai yêu cầu cùng lúc thì chỉ một bên ghi được, bên kia đọc lại rồi đếm tiếp.
    async startWait(id) {
      for (;;) {
        const now = Date.now();
        const seen = await blobs.getWithMetadata(`rate/${id}`, { type: 'json' });
        const recent = (seen?.data ?? []).filter((t) => now - t < 20_000);
        if (recent.length >= 5) return Math.ceil((recent[0] + 20_000 - now) / 1000);
        if (await writeIfSame(`rate/${id}`, [...recent, now], seen)) return 0;
      }
    },
    async lock(id, fn) {
      const key = `lock/${id}`;
      let until;
      for (let tries = 0; ; tries++) {
        const held = await blobs.getWithMetadata(key, { type: 'json' });
        if (!held || held.data.until <= Date.now()) {
          until = Date.now() + LOCK_MS;
          if (await writeIfSame(key, { until, by: randomUUID() }, held)) break;
        }
        if (tries === 40) throw httpError(503, 'Thẻ của bạn đang được xử lý ở nơi khác. Thử lại sau vài giây.');
        await sleep(100 + Math.random() * 150);
      }
      try {
        return await fn();
      } finally {
        if (Date.now() < until) await blobs.delete(key); // quá hạn thì khoá có thể đã thuộc về người khác
      }
    },
    close: async () => {},
  };
}

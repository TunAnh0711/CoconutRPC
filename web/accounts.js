// Kho tài khoản bằng một file SQLite, cho máy chủ chạy liên tục. Bản Netlify dùng accounts-blobs.js, cùng giao diện.
import { DatabaseSync } from 'node:sqlite';
import { rateLimit } from '../http.js';
import { LOGIN_MS, hash, newToken, sealer } from './seal.js';

export function openAccounts(file, dataKey) {
  const { seal, unseal } = sealer(dataKey);
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, profile BLOB NOT NULL, secrets BLOB, store TEXT NOT NULL DEFAULT '{}',
      card TEXT, due_at INTEGER, problem TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS users_due ON users (due_at) WHERE due_at IS NOT NULL;
    CREATE TABLE IF NOT EXISTS logins (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS logins_user ON logins (user_id);
  `);

  const sql = {
    get: db.prepare('SELECT * FROM users WHERE id = ?'),
    signIn: db.prepare(`INSERT INTO users (id, profile, secrets) VALUES (?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET profile = excluded.profile, secrets = excluded.secrets, problem = NULL`),
    secrets: db.prepare('UPDATE users SET secrets = ? WHERE id = ?'),
    card: db.prepare('UPDATE users SET card = ?, due_at = ?, problem = ? WHERE id = ?'),
    store: db.prepare('UPDATE users SET store = ? WHERE id = ?'),
    due: db.prepare('SELECT id FROM users WHERE due_at <= ? ORDER BY due_at LIMIT 500'),
    remove: db.prepare('DELETE FROM users WHERE id = ?'),
    login: db.prepare('INSERT INTO logins (hash, user_id, expires_at) VALUES (?, ?, ?)'),
    findLogin: db.prepare('SELECT user_id FROM logins WHERE hash = ? AND expires_at > ?'),
    logout: db.prepare('DELETE FROM logins WHERE hash = ?'),
    sweep: db.prepare('DELETE FROM logins WHERE expires_at <= ?'),
  };

  const queues = new Map();
  const startWait = rateLimit(5, 20_000);

  return {
    get(id) {
      const row = sql.get.get(id);
      return row && {
        profile: unseal(id, row.profile),
        secrets: row.secrets && unseal(id, row.secrets),
        card: row.card && JSON.parse(row.card),
        dueAt: row.due_at,
        problem: row.problem,
      };
    },
    signIn: (profile, secrets) => sql.signIn.run(profile.id, seal(profile.id, profile), seal(profile.id, secrets)),
    saveSecrets: (id, secrets) => sql.secrets.run(secrets && seal(id, secrets), id),
    saveCard: (id, card, dueAt, problem = null) => sql.card.run(card && JSON.stringify(card), dueAt, problem, id),
    getStore: (id) => JSON.parse(sql.get.get(id)?.store ?? '{}'),
    saveStore: (id, store) => sql.store.run(JSON.stringify(store), id),
    due(now) {
      sql.sweep.run(Date.now());
      return sql.due.all(now).map((r) => r.id);
    },
    remove: (id) => sql.remove.run(id),

    createLogin(id) {
      const token = newToken();
      sql.login.run(hash(token), id, Date.now() + LOGIN_MS);
      return token;
    },
    findLogin: (token) => (token ? sql.findLogin.get(hash(token), Date.now())?.user_id : undefined),
    deleteLogin: (token) => token && sql.logout.run(hash(token)),

    startWait,
    // Mỗi người một hàng đợi: bấm dồn dập hay nhịp gửi lại không giẫm lên nhau, và không ai phải chờ ai.
    lock(id, fn) {
      const result = (queues.get(id) ?? Promise.resolve()).then(fn);
      const tail = result.catch(() => {}).then(() => {
        if (queues.get(id) === tail) queues.delete(id);
      });
      queues.set(id, tail);
      return result;
    },
    async close() {
      await Promise.all(queues.values());
      db.close();
    },
  };
}

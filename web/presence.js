// Giữ thẻ của từng người dùng trên Discord. Thẻ tự hết hạn sau 20 phút nên phải gửi lại đều đặn.
import { DiscordError } from './discord-api.js';

const MINUTE = 60_000;
const SESSION_MS = 20 * MINUTE;
const LOGIN_AGAIN = 'Discord không còn cho Coconut đặt thẻ. Đăng nhập lại để tiếp tục.';

export class WebPresence {
  #ticking = null;
  #timer;

  // beatMs: khoảng cách giữa hai lần gửi lại. Phải đủ ngắn để lỡ một nhịp vẫn chưa quá 20 phút.
  constructor({ accounts, discord, now = Date.now, beatMs = 14 * MINUTE }) {
    Object.assign(this, { accounts, discord, now, beatMs });
  }

  watch(ms = 5000) {
    this.#timer = setInterval(() => this.tick(), ms);
  }

  // Gọi Discord bằng mã truy cập còn hạn. Bị từ chối thì đổi mã mới đúng một lần.
  async #withToken(id, fn) {
    let secrets = (await this.accounts.get(id))?.secrets;
    if (!secrets) throw new DiscordError(401, LOGIN_AGAIN);
    const renew = async () => {
      try {
        secrets = { ...secrets, ...(await this.discord.refresh(secrets.refresh)) };
      } catch (err) {
        if (err.status !== 400 && err.status !== 401) throw err;
        await this.accounts.saveSecrets(id, null); // mã đã bị thu hồi, giữ lại cũng vô ích
        throw new DiscordError(401, LOGIN_AGAIN);
      }
      await this.accounts.saveSecrets(id, secrets);
    };
    let renewed = secrets.expiresAt - this.now() < 10 * MINUTE;
    if (renewed) await renew();
    for (;;) {
      try {
        return await fn(secrets);
      } catch (err) {
        if (err.status !== 401) throw err;
        if (renewed) throw new DiscordError(401, LOGIN_AGAIN);
        await renew();
        renewed = true;
      }
    }
  }

  // Đăng nhập lại khi thẻ đang chạy: giữ phiên thẻ cũ, chỉ thay mã truy cập.
  signIn(profile, tokens) {
    return this.accounts.lock(profile.id, async () => {
      const session = (await this.accounts.get(profile.id))?.secrets?.session;
      await this.accounts.signIn(profile, { ...tokens, session });
    });
  }

  async #send(id, card) {
    const activity = {
      ...card.activity,
      application_id: this.discord.clientId,
      ...(card.startedAt && { timestamps: { start: card.startedAt } }),
    };
    await this.#withToken(id, async (secrets) => {
      const old = secrets.session?.until > this.now() ? secrets.session.token : undefined;
      let token;
      try {
        token = await this.discord.setCard(secrets.access, activity, old);
      } catch (err) {
        // Phiên cũ có thể đã mất ở phía Discord: thử tạo phiên mới trước khi báo lỗi.
        if (!old || err.status < 400 || err.status >= 500 || [401, 429].includes(err.status)) throw err;
        token = await this.discord.setCard(secrets.access, activity);
      }
      await this.accounts.saveSecrets(id, { ...secrets, session: { token, until: this.now() + SESSION_MS } });
    });
    const next = Math.min(this.now() + this.beatMs + Math.random() * MINUTE, card.until ?? Infinity, card.startedAt && card.resetMs ? card.startedAt + card.resetMs : Infinity);
    await this.accounts.saveCard(id, card, Math.round(next));
  }

  start(id, { key, activity, timer, resetMs = 0, offMs = 0 }) {
    return this.accounts.lock(id, async () => {
      const now = this.now();
      const active = (await this.accounts.get(id))?.card;
      const keep = active?.key === key ? active.startedAt : null;
      return this.#send(id, { key, activity, startedAt: timer ? keep ?? now : null, resetMs, offMs, until: offMs ? now + offMs : null });
    });
  }

  stop(id) {
    return this.accounts.lock(id, () => this.#stop(id));
  }

  async #stop(id, problem = null) {
    const session = (await this.accounts.get(id))?.secrets?.session;
    await this.accounts.saveCard(id, null, null, problem);
    if (!session || session.until <= this.now()) return;
    try {
      await this.#withToken(id, async (secrets) => {
        await this.discord.clearCard(secrets.access, session.token);
        await this.accounts.saveSecrets(id, { ...secrets, session: undefined });
      });
    } catch (err) {
      // Còn cơ hội thì hẹn gỡ lại. Tệ nhất Discord tự gỡ khi phiên hết hạn.
      const retry = err.status === 401 || (err.status >= 400 && err.status < 500 && err.status !== 429) ? null : this.now() + Math.max(err.retryMs, MINUTE);
      await this.accounts.saveCard(id, null, retry, problem ?? 'Đã tắt, nhưng Discord chưa phản hồi. Thẻ sẽ tự biến mất trong tối đa 20 phút.');
    }
  }

  // Xoá hẳn: gỡ thẻ, trả lại quyền truy cập cho Discord, rồi xoá dữ liệu dù Discord có trả lời hay không.
  remove(id) {
    return this.accounts.lock(id, async () => {
      await this.#stop(id);
      const secrets = (await this.accounts.get(id))?.secrets;
      if (secrets) await this.discord.revoke(secrets.access).catch(() => {});
      await this.accounts.remove(id);
    });
  }

  // budgetMs: hết ngần ấy thời gian thì thôi nhận thêm người, để dành cho nhịp sau.
  tick(budgetMs = Infinity) {
    return (this.#ticking ??= this.#tick(Date.now() + budgetMs).finally(() => (this.#ticking = null)));
  }

  async #tick(stopAt) {
    const ids = await this.accounts.due(this.now());
    const isDue = (user) => user?.dueAt && user.dueAt <= this.now();
    const worker = async () => {
      for (let id = ids.shift(); id && Date.now() < stopAt; id = ids.shift()) {
        try {
          if (!isDue(await this.accounts.get(id))) continue;
          // Xem lại sau khi giữ được khoá: người dùng có thể vừa tắt hoặc đổi thẻ.
          await this.accounts.lock(id, async () => {
            const user = await this.accounts.get(id);
            if (isDue(user)) await this.#beat(id, user.card);
          });
        } catch (err) {
          console.error(`Không gửi lại được một thẻ: ${err.message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
  }

  async #beat(id, card) {
    const now = this.now();
    if (!card || (card.until && now >= card.until)) return this.#stop(id);
    if (card.startedAt && card.resetMs && now - card.startedAt >= card.resetMs) card.startedAt = now;
    try {
      await this.#send(id, card);
    } catch (err) {
      if (!(err instanceof DiscordError)) throw err;
      if (err.status === 429 || err.status === 0 || err.status >= 500) await this.accounts.saveCard(id, card, now + Math.max(err.retryMs, MINUTE));
      else if (err.status === 401) await this.accounts.saveCard(id, null, null, LOGIN_AGAIN);
      else await this.#stop(id, `Discord không nhận thẻ này nữa: ${err.message}`);
    }
  }

  close() {
    clearInterval(this.#timer);
    return this.#ticking;
  }
}

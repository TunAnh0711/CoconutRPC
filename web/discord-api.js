// Gọi Discord thay người dùng đã đồng ý qua OAuth2.
// headless-sessions KHÔNG có trong tài liệu chính thức: Discord có thể đổi hoặc chặn bất cứ lúc nào.
// Hình dạng yêu cầu theo https://docs.discord.foundation/resources/presence
const SCOPE = 'identify openid sdk.social_layer_presence';

export class DiscordError extends Error {
  constructor(status, message, retryMs = 0) {
    super(message);
    Object.assign(this, { status, retryMs });
  }
}

export function discordApi({ clientId, clientSecret, redirectUri, discordBase = 'https://discord.com', fetchImpl = fetch }) {
  let pausedUntil = 0; // Discord chặn cả máy chủ thì mọi người dùng cùng chờ

  async function call(path, { token, form, json, method = 'POST' }) {
    const pause = pausedUntil - Date.now();
    if (pause > 0) throw new DiscordError(429, 'Discord đang giới hạn máy chủ.', pause);
    let res;
    try {
      res = await fetchImpl(`${discordBase}/api/v10${path}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: token ? `Bearer ${token}` : `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
          ...(json && { 'Content-Type': 'application/json' }),
        },
        body: form ? new URLSearchParams(form) : json && JSON.stringify(json),
      });
    } catch {
      throw new DiscordError(0, 'Không kết nối được tới Discord.');
    }
    const data = await res.json().catch(() => ({}));
    // 202: Discord chưa nạp xong ứng dụng, phải gửi lại.
    if (res.status === 429 || res.status === 202) {
      const seconds = Number(data.retry_after ?? res.headers.get('retry-after')) || 5;
      const retryMs = Math.min(seconds, res.status === 202 ? 30 : 3600) * 1000;
      if (data.global) pausedUntil = Date.now() + retryMs;
      throw new DiscordError(429, 'Discord bảo chờ.', retryMs);
    }
    if (!res.ok) throw new DiscordError(res.status, data.message ?? data.error_description ?? data.error ?? `HTTP ${res.status}`);
    return data;
  }

  const tokens = (t) => ({ access: t.access_token, refresh: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000 });

  return {
    clientId,
    authorizeUrl: (state) =>
      `${discordBase}/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, scope: SCOPE, redirect_uri: redirectUri, state })}`,
    exchange: async (code) => tokens(await call('/oauth2/token', { form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri } })),
    refresh: async (refresh) => tokens(await call('/oauth2/token', { form: { grant_type: 'refresh_token', refresh_token: refresh } })),
    revoke: (token) => call('/oauth2/token/revoke', { form: { token, token_type_hint: 'access_token' } }),
    async whoAmI(token) {
      const { user, scopes = [] } = await call('/oauth2/@me', { token, method: 'GET' });
      return { user, allowed: !!user && scopes.includes('sdk.social_layer_presence') };
    },
    setCard: async (token, activity, session) =>
      (await call('/users/@me/headless-sessions', { token, json: { activities: [activity], ...(session && { token: session }) } })).token,
    clearCard: (token, session) => call('/users/@me/headless-sessions/delete', { token, json: { token: session } }),
  };
}

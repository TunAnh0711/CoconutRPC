// Dùng chung cho máy chủ (kiểm tra dữ liệu) và trình duyệt (báo lỗi tại ô nhập, xem trước).

export const TYPES = { 0: 'Đang chơi', 2: 'Đang nghe', 3: 'Đang xem', 5: 'Đang thi đấu' };

// Chỉ bản web chọn được hệ máy: cổng trên máy luôn bị Discord ghi lại thành desktop.
export const PLATFORMS = { desktop: '', ps5: 'PlayStation 5', xbox: 'Xbox', meta_quest: 'Meta Quest' };

export const isAppId = (v) => /^\d{17,20}$/.test(v ?? '');

const isHttpUrl = (v) => {
  try {
    return ['http:', 'https:'].includes(new URL(v).protocol);
  } catch {
    return false;
  }
};

// Các giới hạn dưới đây đo từ phản hồi của Discord 1.0.9274, không phải phỏng đoán.
export function buildActivity(form) {
  const errors = {};
  const clean = (v) => (typeof v === 'string' ? v.trim() : '');

  const text = (key, min, max) => {
    const v = clean(form[key]);
    if (!v) return undefined;
    if (v.length < min || v.length > max) errors[key] = `Cần từ ${min} đến ${max} ký tự.`;
    return v;
  };
  const image = (key) => {
    const v = clean(form[key]);
    if (!v) return undefined;
    if (v.length > 300) errors[key] = 'Link ảnh dài quá 300 ký tự, Discord không nhận.';
    else if (!isHttpUrl(v) && !/^[\w-]+$/.test(v)) errors[key] = 'Cần link ảnh bắt đầu bằng https://';
    return v;
  };

  const type = Number(form.type ?? 0);
  if (!Object.hasOwn(TYPES, type)) errors.type = 'Loại hoạt động không hợp lệ.';

  const activity = { type, name: text('name', 2, 128), details: text('details', 2, 128), state: text('state', 2, 128) };
  if (form.platform !== undefined) {
    if (Object.hasOwn(PLATFORMS, String(form.platform))) activity.platform = form.platform;
    else errors.platform = 'Hệ máy không hợp lệ.';
  }

  const assets = {
    large_image: image('largeImage'),
    large_text: text('largeText', 2, 128),
    small_image: image('smallImage'),
    small_text: text('smallText', 2, 128),
  };
  if (assets.large_image || assets.small_image) activity.assets = assets;

  const buttons = [];
  (Array.isArray(form.buttons) ? form.buttons.slice(0, 2) : []).forEach((b, i) => {
    const label = clean(b?.label);
    const url = clean(b?.url);
    if (!label && !url) return;
    if (!label || label.length > 32) errors[`button${i}label`] = 'Chữ trên nút cần từ 1 đến 32 ký tự.';
    if (!isHttpUrl(url) || url.length > 512) errors[`button${i}url`] = 'Cần link bắt đầu bằng https://, tối đa 512 ký tự.';
    buttons.push({ label, url });
  });
  if (buttons.length) activity.buttons = buttons;

  return { activity, errors };
}

export function formatElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return `${h ? `${pad(h)}:` : ''}${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

export const normalize = (s) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// [id, tên, icon, [tên khác]] -> bản ghi có sẵn khoá tìm kiếm
export function indexGames(rows) {
  return rows.map(([id, name, icon, aliases]) => {
    const key = normalize(name);
    return { id, name, icon, key, initials: key.split(' ').map((w) => w[0]).join(''), aliases: aliases.map(normalize) };
  });
}

export function searchGames(games, query) {
  const q = normalize(query);
  if (!q) return games;
  const rank = (g) => {
    if (g.key === q) return 0;
    if (g.key.startsWith(q)) return 1;
    if (g.initials === q || g.aliases.includes(q)) return 2;
    if (g.key.includes(` ${q}`)) return 3;
    if (g.key.includes(q)) return 4;
    return g.aliases.some((a) => a.includes(q)) ? 5 : -1;
  };
  return games
    .map((g) => [rank(g), g])
    .filter(([r]) => r >= 0)
    .sort((a, b) => a[0] - b[0])
    .map(([, g]) => g);
}

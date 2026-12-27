import { PLATFORMS, TYPES, buildActivity, formatElapsed, indexGames, isAppId, searchGames } from './shared.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const PAGE = 60;

// Hiện đầu danh sách khi chưa tìm gì.
const POPULAR = [
  '1402418491272986635', '700136079562375258', '1402418696126992445', '363445589247131668', '1441993244895477830',
  '762434991303950386', '1421192030440263791', '1402418703554842694', '1158877933042143272', '1402418717781921935',
  '1121201675240210523', '1247227126416146462', '1257819671114289184', '356875988589740042', '542075586886107149',
  '356875221078245376', '1549082450502623313', '1402416706776989886', '1402418344912752671', '359509387670192128',
  '356877880938070016', '1402418440685486130', '1402418239342120960', '1402418436809953330', '1402418594532298837',
  '357607133254254632', '1531874756096295054', '1402418103702524046', '1402418075726254102', '1314395942253756416',
];

let store = {
  mode: 'game', appId: '', platform: 'desktop', favorites: [], recents: [], templates: [], resetHours: 0, offMinutes: 0,
  game: { id: null, details: '', state: '' },
  custom: { type: 0, timer: true },
};
let games = [];
let byId = new Map();
let view = 'game';
let filter = 'all';
let shown = PAGE;
let live = { connected: false, user: null, active: null };
let serverDown = false;
let web = false; // bản web có đăng nhập, bản trên máy thì không
let busy = false;
let failure = '';
let appName = '';

// ---------- Máy chủ ----------
async function api(method, path, body, extra) {
  let res;
  try {
    res = await fetch(path, { method, headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), ...extra });
  } catch {
    throw new Error(web ? 'Mất kết nối tới Coconut. Kiểm tra mạng rồi thử lại.' : 'Coconut đã tắt. Mở lại Coconut.cmd.');
  }
  const data = await res.json().catch(() => ({})); // chặn từ hosting thường trả về HTML
  if (!res.ok) {
    const fallback = res.status === 429 ? 'Bạn thao tác quá nhanh. Đợi một phút rồi thử lại.' : `Máy chủ đang trục trặc (${res.status}). Thử lại sau ít phút.`;
    throw Object.assign(new Error(data.error ?? fallback), { fields: data.errors });
  }
  return data;
}

let saveTimer;
const flush = (extra) => {
  clearTimeout(saveTimer);
  saveTimer = null;
  return api('PUT', '/api/store', store, extra).catch((err) => fail(`Chưa lưu được thay đổi: ${err.message}`));
};
const save = () => {
  if (web && !live.user) return; // chưa đăng nhập thì chưa có chỗ để lưu
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
};
addEventListener('pagehide', () => saveTimer && flush({ keepalive: true }));

const fail = (message) => {
  failure = message;
  renderRun();
};

// ---------- Thẻ đang soạn ----------
function currentForm() {
  const run = { resetHours: store.resetHours, offMinutes: store.offMinutes };
  if (web) run.platform = store.platform;
  if (store.mode === 'game') return { type: 0, [web ? 'gameId' : 'clientId']: store.game.id, details: store.game.details, state: store.game.state, ...run };
  const c = store.custom;
  const buttons = [0, 1].map((i) => ({ label: c[`button${i}label`], url: c[`button${i}url`] }));
  return { ...c, buttons, ...(!web && { clientId: store.appId }), ...run };
}

const cardName = () => (store.mode === 'game' ? byId.get(store.game.id)?.name ?? 'Chọn một game' : store.custom.name?.trim() || appName || 'Tên hoạt động');

const iconUrl = (g) => (g.icon ? `https://cdn.discordapp.com/app-icons/${g.id}/${g.icon}.png?size=128` : `/api/icon/${g.id}`);

function setImage(img, src) {
  img.hidden = !src;
  if (!src || img.getAttribute('src') === src) return;
  img.classList.remove('ready');
  img.src = src;
}

function renderPreview() {
  const { activity: a } = buildActivity(currentForm());
  const name = cardName();
  const user = live.user;
  $('who').textContent = user?.global_name || user?.username || (web ? 'Tên của bạn' : 'Chưa thấy Discord');
  $('handle').textContent = user?.username ?? (web ? 'Đăng nhập để hiện hồ sơ của bạn' : 'Mở Discord để hiện tên bạn');
  setImage($('avatar'), user?.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : '/icon.svg');

  // Nghe và xem: Discord đưa tên lên dòng đầu, dòng thứ nhất thành tiêu đề, chú thích ảnh thành dòng cuối.
  // Có hệ máy thì dòng đầu dành cho tên máy.
  const machine = PLATFORMS[a.platform];
  const named = !machine && (a.type === 2 || a.type === 3);
  $('p-verb').textContent = machine ? `${TYPES[a.type]} trên ${machine}` : named ? `${TYPES[a.type]} ${name}` : TYPES[a.type];
  $('p-title').textContent = named ? a.details ?? name : name;
  $('p-line1').textContent = (named ? a.state : a.details) ?? '';
  $('p-line2').textContent = (named ? a.assets?.large_text : a.state) ?? '';

  const linkOnly = (v) => (/^https?:/.test(v ?? '') ? v : '');
  const game = store.mode === 'game' && byId.get(store.game.id);
  $('p-letter').textContent = name[0];
  setImage($('p-large'), store.mode === 'game' ? game && iconUrl(game) : linkOnly(a.assets?.large_image) || (store.appId && `/api/icon/${store.appId}`));
  setImage($('p-small'), linkOnly(a.assets?.small_image));
  $('p-buttons').replaceChildren(...(a.buttons ?? []).filter((b) => b.label).map((b) => el('span', { textContent: b.label })));
  renderTime();
}
for (const img of [$('p-large'), $('p-small')]) {
  img.addEventListener('load', () => img.classList.add('ready'));
  img.addEventListener('error', () => (img.hidden = true));
}

const currentKey = () => (store.mode === 'game' ? store.game.id : web ? 'custom' : store.appId);
const isCurrentLive = () => !!live.active && (live.active.key ?? live.active.clientId) === currentKey();

function renderTime() {
  const timed = store.mode === 'game' || store.custom.timer;
  const start = isCurrentLive() && live.active.startedAt;
  $('p-time').textContent = timed ? formatElapsed(start ? Date.now() - start : 0) : '';
  const { until, offMs } = live.active ?? {};
  $('water').style.setProperty('--level', until ? Math.max(0, Math.min(1, (until - Date.now()) / offMs)) : 1);
}

function renderRun() {
  const { active, connected } = live;
  document.body.toggleAttribute('data-on', !!active && connected && !serverDown);
  $('start').textContent = !active ? 'Bật thẻ' : isCurrentLive() ? 'Cập nhật thẻ' : 'Đổi sang thẻ này';
  $('start').disabled = $('stop').disabled = busy;
  $('stop').hidden = !active;
  const signedOut = web && !live.user;
  $('login').hidden = !signedOut;
  $('start').hidden = signedOut;

  const activeName = active && (active.activity.name || byId.get(active.clientId)?.name || appName || 'Thẻ của bạn');
  const until = active?.until && new Date(active.until).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  $('status').className = failure || serverDown || (live.problem && !busy) ? 'bad' : '';
  $('status').textContent = serverDown
    ? web ? 'Mất kết nối tới Coconut. Thẻ đang bật vẫn chạy, trang sẽ tự nối lại.' : 'Coconut đã tắt. Mở lại Coconut.cmd.'
    : failure ||
      (busy ? 'Đang gửi tới Discord…'
      : live.problem ? live.problem
      : signedOut ? 'Đăng nhập để đưa thẻ này lên hồ sơ Discord của bạn.'
      : active && !connected ? `Discord đang đóng. ${activeName} sẽ hiện lại khi bạn mở Discord.`
      : active ? `${activeName} đang hiện trên Discord${until ? ` đến ${until}` : web ? ', tắt máy vẫn chạy' : ', đóng trình duyệt vẫn chạy'}.`
      : connected ? web ? 'Sẵn sàng bật.' : 'Đã thấy Discord, sẵn sàng bật.'
      : 'Discord chưa mở. Mở Discord trên máy này trước.');
}

// ---------- Ô nhập ----------
const FIELDS = { game: $('fields-game'), custom: $('view-custom') };

function showErrors(errors = {}) {
  let first = null;
  for (const box of FIELDS[store.mode].querySelectorAll('[data-key]')) {
    const input = box.querySelector('input');
    const message = errors[box.dataset.key] ?? '';
    box.querySelector('.error').textContent = message;
    input.setAttribute('aria-invalid', !!message);
    if (message) first ??= input;
  }
  return first;
}

function fillFields() {
  for (const mode of ['game', 'custom']) {
    for (const box of FIELDS[mode].querySelectorAll('[data-key]')) {
      if (box.dataset.key !== 'clientId') box.querySelector('input').value = store[mode][box.dataset.key] ?? '';
    }
  }
  $('fields-custom').elements.type.value = String(store.custom.type);
  $('c-timer').checked = store.custom.timer;
}

for (const mode of ['game', 'custom']) {
  FIELDS[mode].addEventListener('submit', (e) => {
    e.preventDefault();
    start();
  });
  FIELDS[mode].addEventListener('input', (e) => {
    const key = e.target.closest('[data-key]')?.dataset.key;
    if (key === 'clientId') return;
    if (key) store[mode][key] = e.target.value;
    else if (e.target.name === 'type') store.custom.type = Number(e.target.value);
    else store.custom.timer = e.target.checked;
    if (FIELDS[mode].querySelector('[aria-invalid="true"]')) showErrors(buildActivity(currentForm()).errors);
    failure = '';
    save();
    renderPreview();
    renderRun();
  });
}

async function checkApp() {
  const id = $('appId').value.trim();
  const valid = isAppId(id);
  const error = $('e-appId');
  error.textContent = !id || valid ? '' : 'Application ID chỉ gồm 17 đến 20 chữ số. Nếu đó là token thì đừng dán vào đây, Coconut không cần token.';
  $('appId').setAttribute('aria-invalid', !!error.textContent);
  // Chỉ lưu khi đúng dạng ID, để một token lỡ dán nhầm không bao giờ nằm lại trên đĩa.
  if (store.appId !== (valid ? id : '')) {
    store.appId = valid ? id : '';
    save();
  }
  appName = '';
  if (valid) {
    try {
      appName = (await api('GET', `/api/app?id=${id}`)).name;
    } catch (err) {
      if (store.appId === id) error.textContent = err.message;
    }
    if (store.appId !== id) return;
  }
  $('appSummary').textContent = appName ? `Ứng dụng đứng tên: ${appName}` : 'Bước đầu: tạo Application ID của bạn';
  renderPreview();
  renderRun();
}
$('appId').addEventListener('input', checkApp);

for (const key of ['offMinutes', 'resetHours', 'platform']) {
  $(key).addEventListener('change', (e) => {
    store[key] = key === 'platform' ? e.target.value : Number(e.target.value);
    save();
    renderPreview();
  });
}

// ---------- Danh sách game ----------
function visibleGames() {
  if (filter === 'all') return searchGames(games, $('search').value);
  return searchGames(store[filter].map((id) => byId.get(id)).filter(Boolean), $('search').value);
}

function renderGames() {
  const list = visibleGames();
  $('count').textContent = games.length ? `${list.length.toLocaleString('vi-VN')} game` : '';
  $('more').hidden = list.length <= shown;
  for (const b of document.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', b.dataset.filter === filter);
  if (games.length) {
    $('gamesNote').textContent = list.length ? ''
      : $('search').value ? 'Không có game nào khớp. Thử tên tiếng Anh, hoặc tự đặt thẻ riêng.'
      : filter === 'favorites' ? 'Chưa có game yêu thích. Bấm ngôi sao cạnh tên game để thêm.'
      : 'Game bạn đã bật sẽ nằm ở đây.';
  }
  $('games').replaceChildren(...list.slice(0, shown).map(gameRow));
}

function gameRow(g) {
  const picked = g.id === store.game.id;
  const loved = store.favorites.includes(g.id);
  const img = el('img', { src: iconUrl(g), alt: '', loading: 'lazy' });
  img.addEventListener('load', () => img.classList.add('ready'));
  img.addEventListener('error', () => img.remove());
  const pick = el('button', { type: 'button', className: 'pick' }, el('span', { className: 'disc' }, g.name[0], img), el('span', { textContent: g.name }));
  pick.dataset.id = g.id;
  pick.setAttribute('aria-pressed', picked);
  const star = el('button', { type: 'button', className: 'star', textContent: loved ? '★' : '☆' });
  star.dataset.id = g.id;
  star.setAttribute('aria-pressed', loved);
  star.setAttribute('aria-label', `Yêu thích ${g.name}`);
  return el('li', { className: picked ? 'picked' : '' }, pick, star);
}

$('games').addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  const { id } = button.dataset;
  const isStar = button.classList.contains('star');
  if (isStar) store.favorites = store.favorites.includes(id) ? store.favorites.filter((x) => x !== id) : [id, ...store.favorites];
  else store.game.id = id;
  failure = '';
  save();
  renderGames();
  renderPreview();
  renderRun();
  $('games').querySelector(`.${isStar ? 'star' : 'pick'}[data-id="${id}"]`)?.focus();
});
$('search').addEventListener('input', () => {
  shown = PAGE;
  renderGames();
});
$('more').addEventListener('click', () => {
  shown += PAGE;
  renderGames();
});
for (const b of document.querySelectorAll('[data-filter]')) {
  b.addEventListener('click', () => {
    filter = b.dataset.filter;
    shown = PAGE;
    renderGames();
  });
}
addEventListener('keydown', (e) => {
  if (e.key !== '/' || view !== 'game' || e.target.matches('input, select')) return;
  e.preventDefault();
  $('search').focus();
});

// ---------- Mẫu đã lưu ----------
function renderSaved() {
  $('savedNote').textContent = store.templates.length ? '' : 'Chưa có mẫu nào. Soạn thẻ ở mục Game hoặc Tự đặt, rồi quay lại đây lưu.';
  $('saved').replaceChildren(...store.templates.map((t, i) => {
    const kind = t.mode === 'game' ? byId.get(t.data.id)?.name ?? 'Game' : `${TYPES[t.data.type]} ${t.data.name ?? ''}`;
    const use = el('button', { type: 'button', className: 'quiet', textContent: 'Dùng' });
    const drop = el('button', { type: 'button', className: 'quiet', textContent: 'Xoá' });
    use.setAttribute('aria-label', `Dùng mẫu ${t.name}`);
    drop.setAttribute('aria-label', `Xoá mẫu ${t.name}`);
    use.addEventListener('click', () => {
      store.mode = t.mode;
      store[t.mode] = structuredClone(t.data);
      save();
      fillFields();
      showErrors();
      show(t.mode);
    });
    drop.addEventListener('click', () => {
      if (!confirm(`Xoá mẫu “${t.name}”?`)) return;
      store.templates.splice(i, 1);
      save();
      renderSaved();
    });
    return el('li', {}, el('div', {}, el('b', { textContent: t.name }), el('small', { textContent: kind })), use, drop);
  }));
}
$('saveForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('saveName').value.trim();
  if (!name) return;
  store.templates.unshift({ name, mode: store.mode, data: structuredClone(store[store.mode]) });
  $('saveName').value = '';
  save();
  renderSaved();
});

// ---------- Ủng hộ ----------
// Nội dung nằm trong ung-ho.json và ung-ho.png ở thư mục Coconut, sửa xong mở lại mục này là thấy.
async function renderDonate() {
  let info;
  try {
    info = await (await fetch('/donate.json')).json();
  } catch {
    $('donateText').textContent = 'Không đọc được ung-ho.json. File có thể thiếu dấu phẩy hoặc dấu ngoặc kép.';
    return;
  }
  const accounts = (info.taiKhoan ?? []).filter((a) => a.so);
  const links = (info.links ?? []).filter((l) => /^https?:\/\//.test(l.url));
  const qr = new Image();
  const hasQr = await new Promise((done) => {
    qr.onload = () => done(true);
    qr.onerror = () => done(false);
    qr.src = '/donate.png';
  });
  $('qr').hidden = !hasQr;
  if (hasQr) $('qr').src = qr.src;
  $('donateText').textContent = accounts.length || links.length || hasQr
    ? info.loiNhan ?? ''
    : 'Chưa có thông tin nhận ủng hộ. Mở file ung-ho.json trong thư mục Coconut để điền số tài khoản hoặc link, và đặt ảnh mã QR tên ung-ho.png cạnh file đó.';
  $('accounts').replaceChildren(...accounts.map((a) => {
    const copy = el('button', { type: 'button', className: 'quiet', textContent: 'Chép số' });
    copy.setAttribute('aria-label', `Chép số ${a.noi}`);
    copy.addEventListener('click', async () => {
      copy.textContent = await navigator.clipboard.writeText(a.so).then(() => 'Đã chép', () => 'Không chép được');
      setTimeout(() => (copy.textContent = 'Chép số'), 2000);
    });
    return el('li', {}, el('div', {}, el('small', { textContent: a.noi }), el('b', { textContent: a.so }), el('small', { textContent: a.ten })), copy);
  }));
  $('links').replaceChildren(...links.map((l) => el('li', {}, el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', className: 'quiet', textContent: l.ten || l.url }))));
}

// ---------- Tài khoản (chỉ bản web) ----------
function renderAccount() {
  $('accountActions').hidden = !live.user;
  $('accountText').textContent = live.user
    ? `Bạn đang đăng nhập với tên ${live.user.global_name || live.user.username}. Đăng xuất không tắt thẻ đang chạy.`
    : 'Bạn chưa đăng nhập.';
}
async function leave(path) {
  await act(() => api('POST', path, {}));
  if (!live.user) location.replace('/');
}
$('logout').addEventListener('click', () => leave('/api/logout'));
$('delete').addEventListener('click', () => {
  if (confirm('Xoá tài khoản Coconut của bạn? Thẻ đang bật sẽ tắt, mẫu đã lưu mất hẳn và không lấy lại được.')) leave('/api/delete');
});

const LOGIN_PROBLEMS = {
  'tu-choi': 'Bạn đã từ chối cấp quyền, nên Coconut chưa đặt được thẻ.',
  'het-han': 'Lần đăng nhập đó đã hết hạn. Bấm Đăng nhập Discord để thử lại.',
  quyen: 'Discord chưa cho ứng dụng này quyền đặt hoạt động. Báo người vận hành trang.',
  discord: 'Discord không hoàn tất được đăng nhập. Thử lại sau ít phút.',
};

// ---------- Chuyển mục, bật, tắt ----------
function show(next) {
  view = next;
  if (next in FIELDS && store.mode !== next) {
    store.mode = next;
    save();
  }
  failure = '';
  for (const v of ['game', 'custom', 'saved', 'donate', 'account']) $(`view-${v}`).hidden = v !== next;
  for (const b of document.querySelectorAll('[data-view]')) {
    if (b.dataset.view === next) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  if (next === 'game') renderGames();
  if (next === 'saved') renderSaved();
  if (next === 'donate') renderDonate();
  if (next === 'account') renderAccount();
  renderPreview();
  renderRun();
}
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => show(b.dataset.view));

async function act(fn) {
  if (busy) return;
  busy = true;
  failure = '';
  renderRun();
  try {
    live = await fn();
  } catch (err) {
    failure = err.message;
    if (err.fields) reveal(err.fields);
  }
  busy = false;
  renderPreview();
  renderRun();
}

function reveal(errors) {
  show(store.mode);
  if (errors.clientId) $('appBox').open = true;
  const first = showErrors(errors);
  first?.focus();
}

function start() {
  const form = currentForm();
  if (store.mode === 'game' && !store.game.id) return fail('Chọn một game trong danh sách trước.');
  const { errors } = buildActivity(form);
  if (!web && !form.clientId) errors.clientId = 'Dán Application ID vào đây trước khi bật.';
  if (web && store.mode === 'custom' && !form.name?.trim()) errors.name = 'Cần tên hoạt động.';
  if (Object.keys(errors).length) {
    reveal(errors);
    return fail(errors.clientId ? 'Thẻ tự đặt còn thiếu Application ID.' : 'Có ô chưa đúng, xem dòng chữ cam.');
  }
  showErrors();
  return act(async () => {
    const next = await api('POST', '/api/start', form);
    if (store.mode === 'game') {
      store.recents = [store.game.id, ...store.recents.filter((x) => x !== store.game.id)].slice(0, 30);
      save();
    }
    return next;
  });
}
$('start').addEventListener('click', start);
$('stop').addEventListener('click', () => act(() => api('POST', '/api/stop', {})));

async function poll() {
  if (!busy && !(web && document.hidden)) {
    try {
      const next = await api('GET', '/api/state');
      if (!busy) live = next;
      serverDown = false;
    } catch {
      serverDown = true;
    }
    renderPreview();
    renderRun();
  }
  setTimeout(poll, web ? 30_000 : 3000);
}

// ---------- Khởi động ----------
async function loadGames() {
  $('gamesNote').textContent = 'Đang tải danh sách game. Lần đầu mất khoảng nửa phút, các lần sau mở ngay.';
  try {
    const all = indexGames(await api('GET', '/api/games'));
    byId = new Map(all.map((g) => [g.id, g]));
    const top = new Set(POPULAR);
    games = [...POPULAR.map((id) => byId.get(id)).filter(Boolean), ...all.filter((g) => !top.has(g.id))];
    renderGames();
    renderPreview();
    renderRun();
  } catch (err) {
    $('gamesNote').textContent = err.message;
  }
}

live = await api('GET', '/api/state').catch(() => live);
web = !!live.web;
document.body.toggleAttribute('data-web', web);
const saved = await api('GET', '/api/store').catch(() => ({}));
store = { ...store, ...saved, game: { ...store.game, ...saved.game }, custom: { ...store.custom, ...saved.custom } };
$('appId').value = store.appId;
$('appBox').open = !store.appId;
$('offMinutes').value = store.offMinutes;
$('resetHours').value = store.resetHours;
$('platform').value = store.platform;
fillFields();
show(store.mode);
const loginProblem = new URLSearchParams(location.search).get('loi');
if (loginProblem) {
  fail(LOGIN_PROBLEMS[Object.hasOwn(LOGIN_PROBLEMS, loginProblem) ? loginProblem : 'discord']);
  history.replaceState(null, '', '/');
}
loadGames();
if (store.appId) checkApp();
poll();
setInterval(renderTime, 1000);

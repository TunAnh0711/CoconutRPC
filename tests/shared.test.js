import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildActivity, formatElapsed, indexGames, isAppId, searchGames } from '../public/shared.js';

test('thẻ đủ trường: đúng tên trường của Discord, bỏ khoảng trắng thừa', () => {
  const { activity, errors } = buildActivity({
    type: 3, name: ' yumi ', details: 'hihi', state: 'haha', largeImage: 'https://e.com/a.png', largeText: 'ảnh',
    buttons: [{ label: 'hoho', url: 'https://e.com' }, { label: '', url: '' }],
  });
  assert.deepEqual(errors, {});
  assert.deepEqual(JSON.parse(JSON.stringify(activity)), {
    type: 3, name: 'yumi', details: 'hihi', state: 'haha',
    assets: { large_image: 'https://e.com/a.png', large_text: 'ảnh' },
    buttons: [{ label: 'hoho', url: 'https://e.com' }],
  });
});

test('ô trống không gửi đi', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(buildActivity({ type: 0, details: '  ', buttons: [] }).activity)), { type: 0 });
});

test('bắt lỗi trước khi Discord từ chối', () => {
  const bad = (form) => Object.keys(buildActivity(form).errors);
  assert.deepEqual(bad({ details: 'x' }), ['details']);
  assert.deepEqual(bad({ name: 'a'.repeat(129) }), ['name']);
  assert.deepEqual(bad({ type: 4 }), ['type']);
  assert.deepEqual(bad({ largeImage: 'javascript:alert(1)' }), ['largeImage']);
  assert.deepEqual(bad({ largeImage: `https://e.com/${'a'.repeat(300)}` }), ['largeImage']);
  assert.deepEqual(bad({ buttons: [{ label: 'a'.repeat(33), url: 'javascript:alert(1)' }] }), ['button0label', 'button0url']);
  assert.deepEqual(bad({ buttons: [{ label: 'x' }] }), ['button0url']);
});

test('dữ liệu lạ kiểu không làm sập', () => {
  assert.deepEqual(buildActivity({ name: 5, details: {}, buttons: 'x' }).errors, {});
  assert.deepEqual(Object.keys(buildActivity({ buttons: [null, 7] }).errors), []);
});

test('Application ID phân biệt được với token', () => {
  assert.equal(isAppId('1402418491272986635'), true);
  assert.equal(isAppId('MTk4NjIyNDgzNDcxOTI1MjQ4.Cl2FMQ.abc'), false);
  assert.equal(isAppId(undefined), false);
});

test('đồng hồ', () => {
  assert.equal(formatElapsed(0), '00:00');
  assert.equal(formatElapsed(65_000), '01:05');
  assert.equal(formatElapsed((37 * 3600 + 47 * 60 + 46) * 1000), '37:47:46');
  assert.equal(formatElapsed(-5), '00:00');
});

test('tìm game: trùng khít trước, gõ tắt, không dấu, tên khác', () => {
  const games = indexGames([
    ['1', 'Rusty Lake', null, []], ['2', 'Rust', null, []], ['3', 'League of Legends', null, []],
    ['4', 'Pokémon', null, []], ['5', 'Minecraft', null, ['Minecraft Launcher']], ['6', 'Trust', null, []],
  ]);
  const ids = (q) => searchGames(games, q).map((g) => g.id).join();
  assert.equal(ids('rust'), '2,1,6');
  assert.equal(ids('LOL'), '3');
  assert.equal(ids('pokemon'), '4');
  assert.equal(ids('launcher'), '5');
  assert.equal(ids(''), '1,2,3,4,5,6');
  assert.equal(ids('khongco'), '');
});

// Tạo thư mục dist: trang tĩnh, danh sách game và trang riêng tư đã điền liên hệ.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadGames } from '../catalog.js';
import { ROOT } from '../http.js';
import { contactLine } from '../web/app.js';

const at = (...parts) => path.join(ROOT, ...parts);
await rm(at('dist'), { recursive: true, force: true });
await mkdir(at('dist'));
await cp(at('public'), at('dist'), { recursive: true });
await writeFile(at('dist', 'games.json'), await loadGames(at('data', 'games.json')));
await cp(at('ung-ho.json'), at('dist', 'donate.json'));
await cp(at('ung-ho.png'), at('dist', 'donate.png')).catch(() => {}); // ảnh QR là tuỳ chọn
const page = await readFile(at('web', 'rieng-tu.html'), 'utf8');
await writeFile(at('dist', 'rieng-tu.html'), page.replace('{{CONTACT}}', () => contactLine(process.env.CONTACT)));
console.log('Đã tạo dist.');

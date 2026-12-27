import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createWeb } from '../web/server.js';
import { webSuite } from './web-suite.js';

webSuite((dir) => ({
  open: createWeb,
  dump: async () => (await Promise.all((await readdir(dir)).filter((f) => f.startsWith('web.db')).map((f) => readFile(path.join(dir, f), 'latin1')))).join(''),
  close: () => {},
}));

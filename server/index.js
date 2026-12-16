import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';
import { openDatabase } from './db.js';
import { seed } from './seed.js';

const port = Number(process.env.PORT) || 3001;
const dataDir = path.resolve(process.env.DATA_DIR ?? 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = openDatabase(path.join(dataDir, 'inkwell.db'));
seed(db);

const server = createApp(db).listen(port, () => console.log(`Inkwell listening on http://localhost:${port}`));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => { db.close(); process.exit(0); }));
}

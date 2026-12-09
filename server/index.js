import { fileURLToPath } from 'node:url';

import { createApp } from './app.js';
import { openDatabase } from './database.js';

const port = Number(process.env.PORT ?? 8420);
if (!process.env.MYSQL_USER || !process.env.MYSQL_PASSWORD) {
  console.error('Set MYSQL_USER and MYSQL_PASSWORD in server/.env before starting the API.');
  process.exit(1);
}

const pool = openDatabase();

const app = createApp(pool, {
  port,
  webDirectory: fileURLToPath(new URL('../build/web/', import.meta.url)),
  exportDirectory: fileURLToPath(new URL('../database/exports/', import.meta.url)),
  devOrigin: process.env.WEB_DEV_ORIGIN,
});
const server = app.listen(port, '127.0.0.1', () => {
  console.log('Smart Glove is listening on http://127.0.0.1:' + port);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => pool.end()));
}

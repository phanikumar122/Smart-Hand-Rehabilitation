import { fileURLToPath } from 'node:url';

import { createApp } from './app.js';
import { isLocalDatabase, openDatabase } from './database.js';
import { createReportMailer } from './report_mailer.js';

const port = Number(process.env.PORT ?? 8420);
if (!process.env.MYSQL_USER || !process.env.MYSQL_PASSWORD) {
  console.error('Set MYSQL_USER and MYSQL_PASSWORD in the API environment before starting the server.');
  process.exit(1);
}

const pool = openDatabase();
// Check the configured database and schema before announcing a ready API.
try {
  await pool.query(
    'SELECT 1 FROM patients, patient_profiles, patient_recordings, recording_intakes, glove_readings, exercise_sessions LIMIT 0',
  );
} catch (error) {
  // Database messages can contain SQL values; print only the diagnostic code.
  console.error('Smart Glove database connection failed:', error.code ?? error.name);
  await pool.end();
  process.exit(1);
}
console.log(isLocalDatabase() ? 'Database connected: local MySQL.' : 'Database connected: remote TiDB/MySQL over verified TLS.');

const app = createApp(pool, {
  port,
  webDirectory: fileURLToPath(new URL('../build/web/', import.meta.url)),
  exportDirectory: process.env.SQL_EXPORT_DIRECTORY || (isLocalDatabase()
    ? fileURLToPath(new URL('../database/exports/', import.meta.url))
    : undefined),
  devOrigin: process.env.WEB_DEV_ORIGIN,
  tailnetOrigin: process.env.TAILSCALE_ORIGIN,
  tailnetOperators: process.env.TAILSCALE_OPERATORS,
  sendReport: createReportMailer(),
});
const server = app.listen(port, '127.0.0.1', () => {
  console.log('Smart Glove is listening on http://127.0.0.1:' + port);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => pool.end()));
}

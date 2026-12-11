import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

const loopbackHosts = new Set(['127.0.0.1', 'localhost', '::1']);

export function isLocalDatabase(env = process.env) {
  return loopbackHosts.has(env.MYSQL_HOST ?? '127.0.0.1');
}

export function openDatabase(env = process.env) {
  const local = isLocalDatabase(env);
  const ca = env.MYSQL_TLS_CA ? readFileSync(env.MYSQL_TLS_CA) : undefined;
  return mysql.createPool({
    host: env.MYSQL_HOST ?? '127.0.0.1',
    port: Number(env.MYSQL_PORT ?? 3306),
    user: env.MYSQL_USER,
    password: env.MYSQL_PASSWORD,
    database: env.MYSQL_DATABASE ?? 'smart_glove',
    ssl: !local || ca ? {
      ca,
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      verifyIdentity: !local,
    } : undefined,
    allowPublicKeyRetrieval: local,
    timezone: 'Z',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectionLimit: 8,
    queueLimit: 32,
  });
}

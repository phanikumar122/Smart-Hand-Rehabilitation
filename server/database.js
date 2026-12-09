import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';

export function openDatabase(env = process.env) {
  const host = env.MYSQL_HOST ?? '127.0.0.1';
  return mysql.createPool({
    host,
    port: Number(env.MYSQL_PORT ?? 3306),
    user: env.MYSQL_USER,
    password: env.MYSQL_PASSWORD,
    database: env.MYSQL_DATABASE ?? 'smart_glove',
    ssl: env.MYSQL_TLS_CA ? { ca: readFileSync(env.MYSQL_TLS_CA) } : undefined,
    allowPublicKeyRetrieval: ['127.0.0.1', 'localhost', '::1'].includes(host),
    timezone: 'Z',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectionLimit: 8,
    queueLimit: 32,
  });
}

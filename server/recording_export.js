import { randomUUID } from 'node:crypto';
import { access, mkdir, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import mysql from 'mysql2';

const readingColumns = ['recording_id', 'sample_sequence', 'captured_at',
  'thumb', 'index_finger', 'middle', 'ring', 'pinky', 'grip', 'calibrated'];

export async function* recordingReadingPages(pool, recordingId, readingCount) {
  const pageSize = 500;
  for (let offset = 0; offset < readingCount; offset += pageSize) {
    const [rows] = await pool.execute(
      `SELECT ${readingColumns.join(', ')} FROM glove_readings
       WHERE recording_id = ? AND sample_sequence > ? AND sample_sequence <= ?
       ORDER BY sample_sequence LIMIT 500`,
      [recordingId, offset, readingCount],
    );
    if (rows.length !== Math.min(pageSize, readingCount - offset) ||
        rows.some((row, index) => row.sample_sequence !== offset + index + 1)) {
      throw new Error('Recording sequence is incomplete');
    }
    yield rows;
  }
}

function sqlInsert(table, columns, rows) {
  const values = rows.map(row =>
    '(' + columns.map(column => mysql.escape(row[column])).join(', ') + ')');
  return 'INSERT INTO ' + table + ' (' + columns.join(', ') + ') VALUES\n' + values.join(',\n') + ';\n';
}

// Closed recordings are immutable. Write a complete file beside its destination
// and rename only after all rows and the final COMMIT have been written.
export function recordingExporter(pool, directory) {
  const pending = new Map();

  async function write(recordingId) {
    const filename = join(directory, recordingId + '.sql');
    try {
      await access(filename);
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    const columns = ['recording_id', 'recording_number', 'patient_id', 'started_at',
      'ended_at', 'next_sequence'];
    const [[recording]] = await pool.execute(
      `SELECT ${columns.join(', ')} FROM patient_recordings
       WHERE recording_id = ? AND ended_at IS NOT NULL AND next_sequence > 1`,
      [recordingId],
    );
    if (!recording) return;

    await mkdir(directory, { recursive: true });
    const temporary = join(directory, recordingId + '-' + randomUUID() + '.tmp');
    const file = await open(temporary, 'wx', 0o600);
    try {
      try {
        await file.writeFile('-- Apply to the database initialized with database/schema.sql.\nSTART TRANSACTION;\n');
        await file.writeFile(
          'INSERT INTO patients (patient_id) VALUES (' + mysql.escape(recording.patient_id) +
          ') ON DUPLICATE KEY UPDATE patient_id = patients.patient_id;\n',
        );
        await file.writeFile(sqlInsert('patient_recordings', columns, [recording]));
        for await (const rows of recordingReadingPages(pool, recordingId, recording.next_sequence - 1)) {
          await file.writeFile(sqlInsert('glove_readings', readingColumns, rows));
        }
        await file.writeFile('COMMIT;\n');
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, filename);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }

  return recordingId => {
    if (pending.has(recordingId)) return pending.get(recordingId);
    const job = write(recordingId).finally(() => pending.delete(recordingId));
    pending.set(recordingId, job);
    return job;
  };
}

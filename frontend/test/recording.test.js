import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PatientApi, PatientRecorder } from '../src/api.js';

test('database retries preserve patient, recording and sequence; batches never mix visits', async context => {
  let fail = true; const calls = [], ended = [];
  const api = { async append(ref, readings) { calls.push({ ref, readings }); if (fail) throw new Error('offline'); }, async end(ref) { ended.push(ref); } };
  const recorder = new PatientRecorder(api); context.after(() => clearInterval(recorder.timer));
  const sample = { timestamp: Date.now(), fingers: [1, 2, 3, 4, 5], grip: 12 };
  const first = { id: 'visit-a', patientId: 'PAT-A' }, second = { id: 'visit-b', patientId: 'PAT-B' };
  recorder.activate(first); recorder.add(sample, true); recorder.end(); await recorder.flush();
  assert.equal(recorder.delayed, true); assert.equal(recorder.waiting, 1);
  recorder.activate(second); recorder.add(sample, false); recorder.end();
  fail = false; await recorder.flush();
  assert.equal(recorder.waiting, 0); assert.equal(recorder.delayed, false);
  assert.deepEqual(calls.map(call => call.ref.patientId), ['PAT-A', 'PAT-A', 'PAT-B']);
  assert.deepEqual(calls[0].readings, calls[1].readings); assert.equal(calls[2].readings[0].sequence, 1);
  assert.equal(calls[2].readings[0].calibrated, false); assert.deepEqual(ended, [first, second]);
});
test('recording queue sends at most 100 readings per batch', async context => {
  const sizes = [], api = { async append(ref, rows) { sizes.push(rows.length); }, async end() {} };
  const recorder = new PatientRecorder(api); context.after(() => clearInterval(recorder.timer));
  recorder.activate({ id: 'visit', patientId: 'PAT' });
  for (let i = 0; i < 205; i++) recorder.add({ timestamp: i, fingers: [0, 0, 0, 0, 0], grip: 0 }, true);
  recorder.end(); await recorder.flush(); assert.deepEqual(sizes, [100, 100, 5]);
});
test('ambiguous patient intake retries the same UUID and profile', async context => {
  const calls = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    if (calls.length === 1) throw new TypeError('connection dropped');
    return new Response(null, { status: 204 });
  });
  const api = new PatientApi('http://127.0.0.1:8420');
  await api.open({ id: 'same-uuid', patientId: 'PAT-1' }, { patientId: 'PAT-1', name: 'Patient', revision: 1 });
  assert.deepEqual(calls[0], calls[1]); assert.equal(calls[0].body.profile.patientId, undefined);
});
test('profile conflicts do not retry or overwrite a newer profile', async context => {
  let calls = 0; context.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ error: 'profile_conflict' }, { status: 409 }); });
  const api = new PatientApi();
  await assert.rejects(api.open({ id: 'visit', patientId: 'PAT' }, { patientId: 'PAT', name: 'Patient', revision: 1 }), { code: 'profile_conflict' });
  assert.equal(calls, 1);
});

test('database unavailability has a translated TiDB error instead of exposing a raw API code', async context => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'database_unavailable' }, { status: 503 }));
  await assert.rejects(new PatientApi().lookup('PAT-1'), { status: 503, code: 'patientDatabaseUnavailable' });
});

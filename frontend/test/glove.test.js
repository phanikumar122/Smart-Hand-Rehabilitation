import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GloveController } from '../src/glove.js';
import { PatientRecorder } from '../src/api.js';

function harness(context) {
  let now = 1000; const writes = [], exercises = [];
  const api = { async append() {}, async end() {}, async open() {}, async exercise(ref, summary) { exercises.push({ ref, summary }); } };
  const recorder = new PatientRecorder(api);
  const glove = new GloveController(recorder, { clock: () => now });
  glove.writer = { async write(bytes) { writes.push(new TextDecoder().decode(bytes)); }, async abort() {}, releaseLock() {} };
  glove.update({ connected: true, patient: { patientId: 'PAT-1' } });
  recorder.activate({ id: 'visit-1', patientId: 'PAT-1' });
  context.after(async () => {
    await glove.disconnect(); clearInterval(recorder.timer);
  });
  return { glove, writes, recorder, exercises, setTime(value) { now = value; } };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const status = glove => glove.response('ACK,0,STATUS,3.0,AUTO,1,IDLE,1,0');

test('transport write does not confirm a motor; wrong ACK is ignored', async context => {
  const { glove, writes } = harness(context); status(glove);
  const result = glove.send('VIB:3,1'); await settle();
  assert.equal(writes[0], '<Q:1:VIB:3,1>');
  assert.equal(glove.state.mask, 0);
  glove.response('ACK,2,VIB,3,1,4'); assert.equal(glove.state.commandPending, true);
  glove.response('ACK,1,VIB,4,1,8'); assert.equal(glove.state.commandPending, true);
  glove.response('ACK,1,VIB,3,1,4'); await result;
  assert.equal(glove.state.mask, 4); assert.equal(glove.state.mode, 'MANUAL');
});
test('all off supersedes outstanding ACK wait and ignores the old ACK', async context => {
  const { glove, writes } = harness(context); status(glove);
  const first = glove.send('VIB:1,1'); const superseded = assert.rejects(first, { code: 'superseded' });
  await settle(); const stop = glove.send('VIB:ALL,0'); await settle();
  await superseded;
  assert.deepEqual(writes, ['<Q:1:VIB:1,1>', '<Q:2:VIB:ALL,0>']);
  glove.response('ACK,1,VIB,1,1,1'); assert.equal(glove.state.mask, null);
  glove.response('ACK,2,VIB,ALL,0,0'); await stop; assert.equal(glove.state.mask, 0);
});
test('retries retain request ID and fail to unknown output after three attempts', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { glove, writes } = harness(context); status(glove);
  const result = glove.send('MODE:MANUAL'), rejected = assert.rejects(result, { code: 'commandTimedOut' });
  await settle();
  context.mock.timers.tick(850); await settle(); context.mock.timers.tick(38); await settle();
  context.mock.timers.tick(850); await settle(); context.mock.timers.tick(51); await settle();
  context.mock.timers.tick(850); await settle(); await rejected;
  assert.deepEqual(writes, Array(3).fill('<Q:1:MODE:MANUAL>')); assert.equal(glove.state.mask, null);
});
test('calibration completion received before start ACK keeps completed phase', async context => {
  const { glove } = harness(context); status(glove);
  const result = glove.send('CAL:OPEN'); await settle();
  glove.response('EVT,CAL,OPEN,DONE'); glove.response('ACK,1,CAL,OPEN,STARTED'); await result;
  assert.equal(glove.state.phase, 'OPEN_READY');
  const closed = glove.send('CAL:CLOSED'); await settle();
  glove.response('EVT,CAL,CLOSED,DONE'); glove.response('ACK,2,CAL,CLOSED,STARTED'); await closed;
  assert.equal(glove.state.phase, 'READY');
});
test('recording uses only post-intake samples and a new sample after calibration', async context => {
  const { glove, recorder } = harness(context);
  glove.update({ patient: null }); glove.processLine('10,20,30,40,50,500');
  assert.equal(recorder.active.sequence, 0); assert.equal(glove.state.data, null);
  glove.update({ patient: { patientId: 'PAT-1' } });
  glove.processLine('10,20,30,40,50,500'); assert.equal(glove.canStart, false);
  status(glove); assert.equal(glove.canStart, false);
  glove.processLine('11,21,31,41,51,501'); assert.equal(glove.canStart, true);
  assert.deepEqual(recorder.active.readings.map(row => row.calibrated), [false, true]);
});
test('signal loss stops a measured exercise at its last real sample and saves it', async context => {
  const { glove, exercises, setTime } = harness(context); status(glove);
  glove.processLine('10,20,30,40,50,500'); assert.equal(glove.startSession(), true);
  setTime(1100); glove.processLine('20,30,40,50,60,600');
  setTime(1200); glove.processLine('30,40,50,60,70,700');
  setTime(2700); glove.tick(); await settle();
  assert.equal(glove.state.session, null); assert.equal(glove.state.data, null);
  assert.equal(exercises.length, 1); assert.equal(exercises[0].summary.readingCount, 2);
  assert.equal(exercises[0].summary.maxGrip, 700); assert.equal(exercises[0].summary.averageMovement, 45);
  assert.equal(glove.state.sessionElapsed, 200);
});
test('empty exercise is discarded instead of fabricating saved metrics', async context => {
  const { glove, exercises } = harness(context); status(glove); glove.processLine('0,0,0,0,0,0');
  glove.startSession(); assert.equal(await glove.stopSession(), false); assert.equal(exercises.length, 0);
});
test('motor timeout and lease events update confirmed state and require explicit OFF', async context => {
  const { glove } = harness(context); status(glove);
  glove.response('EVT,VIB,3,TIMEOUT,0'); assert.equal(glove.state.rearmMask, 4);
  const result = glove.send('VIB:3,0'); await settle(); glove.response('ACK,1,VIB,3,0,0'); await result;
  assert.equal(glove.state.rearmMask, 0);
  glove.response('EVT,LINK,LEASE_EXPIRED,0'); assert.equal(glove.state.mask, 0);
  assert.equal(glove.state.safetyMessage, 'manualExpired');
});
test('legacy mode remains explicit and unconfirmed and cannot replace known 3.0 firmware', async context => {
  const { glove, writes } = harness(context);
  await glove.setLegacy(true); await glove.send('VIB:5,1');
  assert.deepEqual(writes, ['<VIB:5,1>']); assert.equal(glove.state.mask, null); assert.equal(glove.state.requestedMask, 16);
  await assert.rejects(glove.send('CAL:OPEN'), { code: 'upgradeRequired' });
  status(glove); assert.equal(glove.state.legacy, false);
  assert.throws(() => glove.setLegacy(true), { code: 'legacyNotNeeded' });
});
test('disconnect cancels pending commands and requires fresh status on the next link', async context => {
  const { glove } = harness(context); status(glove); const result = glove.send('VIB:1,1');
  const rejected = assert.rejects(result, { code: 'disconnectedBeforeAck' });
  await settle(); await glove.disconnect(); await rejected;
  assert.equal(glove.state.mask, null); assert.equal(glove.state.firmware, null); assert.equal(glove.state.patient, null);
});

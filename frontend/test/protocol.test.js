import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chartPaths, LineDecoder, parseSensor, parseStatus } from '../src/protocol.js';

test('preserves five independent fingers and grip at their protocol limits', () => {
  assert.deepEqual(parseSensor('0,12,34,56,90,1023', 42), { fingers: [0, 12, 34, 56, 90], grip: 1023, timestamp: 42 });
  assert.equal(parseSensor('90,90,90,90,90,0').fingers.length, 5);
});
test('rejects malformed, signed, fractional, missing and out-of-range readings', () => {
  for (const row of ['1,2,3,4,5', '1,2,3,4,5,6,7', '91,2,3,4,5,6', '1,2,3,4,5,1024', '-1,2,3,4,5,6', '1.5,2,3,4,5,6', '+1,2,3,4,5,6', '1,2,3,4,,6', 'NaN,2,3,4,5,6', '1e1,2,3,4,5,6']) assert.equal(parseSensor(row), null, row);
});
test('reassembles split CRLF frames and drops damaged lines through LF', () => {
  const lines = [], decoder = new LineDecoder(line => lines.push(line)), encode = text => new TextEncoder().encode(text);
  decoder.push(encode('1,2,3,')); decoder.push(encode('4,5,6\r\nACK,1,STATUS')); decoder.push(encode(',3.0,AUTO,1,IDLE,1,0\n'));
  decoder.push(new Uint8Array([65, 255, 66])); decoder.push(encode('damaged\nhealthy\n'));
  decoder.push(encode('x'.repeat(2049) + '\nnext\n'));
  assert.deepEqual(lines, ['1,2,3,4,5,6', 'ACK,1,STATUS,3.0,AUTO,1,IDLE,1,0', 'healthy', 'next']);
});
test('assignment discards a partial frame from the previous patient context', () => {
  const lines = [], decoder = new LineDecoder(line => lines.push(line));
  decoder.push(new TextEncoder().encode('1,2,')); decoder.reset(true);
  decoder.push(new TextEncoder().encode('3,4,5,6\n10,20,30,40,50,60\n'));
  assert.deepEqual(lines, ['10,20,30,40,50,60']);
});
test('firmware status requires every valid field including an effective 5-bit mask', () => {
  assert.deepEqual(parseStatus(['3.0', 'MANUAL', '1', 'IDLE', '1', '31']), { version: '3.0', mode: 'MANUAL', valid: true, phase: 'IDLE', saved: true, motorMask: 31 });
  for (const fields of [['3.0', 'AUTO', '1', 'IDLE', '1', '32'], ['3.0', 'AUTO', '1', 'BROKEN', '1', '0'], ['3.0', 'AUTO', '2', 'IDLE', '1', '0']]) assert.equal(parseStatus(fields), null);
});
test('all five chart paths carry the corresponding sensor, bounded time window and signal gaps', () => {
  const rows = [parseSensor('0,10,20,30,40,10', 1000), parseSensor('10,20,30,40,50,20', 1100), parseSensor('20,30,40,50,60,30', 3000)];
  const paths = [0, 1, 2, 3, 4].map(finger => chartPaths(rows, finger, 4000, 4000, 400, 90));
  assert.equal(new Set(paths).size, 5);
  assert.equal(paths[0], 'M100.00,90.00L110.00,80.00M300.00,70.00');
  assert.equal(chartPaths(rows, 0, 4000, 2000, 400, 90), 'M200.00,70.00');
  assert.equal(chartPaths([], 0, 4000, 4000, 400, 90), '');
});

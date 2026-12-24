import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearLocalSessions, localSessions, readPreference, savePreference } from '../src/storage.js';
import { validCommand, validPatientId } from '../src/protocol.js';

test('earlier Flutter preferences and measured local sessions survive migration on the same origin', context => {
  const row = { id: 'old-visit', startTime: '2026-12-20T12:00:00.000Z', duration: 20, readingCount: 200, maxGrip: 642, averageMovement: 40 };
  const values = new Map([['flutter.theme_mode', JSON.stringify('dark')], ['flutter.app_locale', JSON.stringify('te')],
    ['flutter.rehab_sessions', JSON.stringify([JSON.stringify(row), 'broken', JSON.stringify({ ...row, readingCount: 0 })])]]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } });
  context.after(() => { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else delete globalThis.localStorage; });
  assert.equal(readPreference('theme_mode', 'system'), 'dark'); assert.equal(readPreference('app_locale', 'system'), 'te');
  assert.deepEqual(localSessions(), [row]);
  savePreference('theme_mode', 'light'); assert.equal(readPreference('theme_mode', 'system'), 'light');
  assert.equal(values.get('flutter.theme_mode'), JSON.stringify('dark'));
  clearLocalSessions(); assert.deepEqual(localSessions(), []); assert.equal(readPreference('app_locale', 'system'), 'te');
});
test('patient IDs and outgoing commands reject trailing line breaks and whitespace', () => {
  assert.equal(validPatientId('PAT-001'), true); assert.equal(validCommand('STATUS'), true);
  for (const id of ['PAT-001\n', 'PAT-001 ', ' PAT-001', 'PAT/001']) assert.equal(validPatientId(id), false);
  for (const command of ['STATUS\n', 'STATUS ', 'VIB:6,1', '<STATUS>']) assert.equal(validCommand(command), false);
});

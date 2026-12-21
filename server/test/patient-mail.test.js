import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';

import { createApp } from '../app.js';
import { recordingSvg } from '../hand_animation.js';
import { isMailAddressValid, parseProfile } from '../patient_profile.js';
import { createReportMailer } from '../report_mailer.js';

const profile = {
  name: 'Test patient', phone: '01234567890', area: 'Test area',
  city: 'Test city', state: 'Test state', mailAddress: 'doctor+reports@example.test',
};

function database({ address = profile.mailAddress, readings = true } = {}) {
  return {
    async execute(sql, values) {
      if (sql.includes('FROM patient_profiles')) {
        assert.deepEqual(values, ['PAT-001']);
        return [[{ mail_address: address, revision: 1 }]];
      }
      if (sql.includes('FROM patient_recordings')) {
        assert.deepEqual(values, ['PAT-001']);
        return [readings ? [{ recording_id: 'visit-1', started_at: '2026-12-16 12:00:00.000',
          ended_at: null, next_sequence: 2 }] : []];
      }
      assert.ok(sql.includes('FROM glove_readings'));
      assert.deepEqual(values, ['visit-1', 0, 1]);
      return [[{ sample_sequence: 1, captured_at: '2026-12-16 12:00:01.000',
        thumb: 10, index_finger: 20, middle: 30, ring: 40, pinky: 50, grip: 400, calibrated: 1 }]];
    },
  };
}

async function start(context, pool, options) {
  const server = createApp(pool, options).listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  return async (path, body) => fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

test('email validation rejects header injection and round-trips a report address', () => {
  assert.equal(parseProfile(profile).mailAddress, profile.mailAddress);
  for (const address of ['bad', 'a@b', 'a b@example.test', 'a@example.test\r\nBcc: other@example.test',
    'Name <a@example.test>', 'a@-example.test', 'a@example..test', 'a@example.test\n',
    '.a@example.test', 'a.@example.test', 'a..b@example.test', 'x'.repeat(65) + '@example.test']) {
    assert.equal(isMailAddressValid(address), false, address);
    assert.equal(parseProfile({ ...profile, mailAddress: address }), null);
  }
  assert.equal(parseProfile({ ...profile, mailAddress: null }).mailAddress, null);
  assert.equal(createReportMailer({}), null);
});

test('mail sends the same CSV and recording SVG as export to the saved address for the loaded patient', async context => {
  const sent = [];
  const api = await start(context, database(), {
    sendReport: async ({ patientId, mailAddress, contents, animations }) => {
      let csv = '';
      for await (const chunk of contents) csv += chunk;
      sent.push({ patientId, mailAddress, csv, animations });
    },
  });
  const body = { patientId: 'PAT-001', mailAddress: 'ignored@example.test' };
  const response = await api('patient-mail', body);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { mailAddress: profile.mailAddress });
  const csv = await (await api('patient-export', body)).text();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].patientId, 'PAT-001');
  assert.equal(sent[0].mailAddress, profile.mailAddress);
  assert.equal(sent[0].csv, csv);
  assert.ok(csv.includes('10,20,30,40,50,400,1'));
  assert.equal(sent[0].animations.length, 1);
  const [animation] = sent[0].animations;
  assert.equal(animation.filename, 'patient-PAT-001-recording-visit-1-hand-animation.svg');
  assert.equal(animation.contentType, 'image/svg+xml; charset=utf-8');
  let expected = '';
  for await (const chunk of recordingSvg({
    async execute(sql, values) {
      assert.ok(sql.includes('FROM glove_readings'));
      assert.deepEqual(values, ['visit-1', 0, 1]);
      return [[{ sample_sequence: 1, captured_at: '2026-12-16 12:00:01.000',
        thumb: 10, index_finger: 20, middle: 30, ring: 40, pinky: 50, grip: 400, calibrated: 1 }]];
    },
  }, 'PAT-001', { recording_id: 'visit-1', started_at: '2026-12-16 12:00:00.000',
    ended_at: null, next_sequence: 2 })) expected += chunk;
  assert.equal(animation.content, expected);
  assert.ok(animation.content.startsWith('<?xml'));
  assert.ok(animation.content.endsWith('</svg>'));
});

test('mail attaches one SVG per recording and fails before sending when a recording is corrupt', async context => {
  const pool = {
    async execute(sql, values) {
      if (sql.includes('FROM patient_profiles')) {
        return [[{ mail_address: profile.mailAddress, revision: 1 }]];
      }
      if (sql.includes('FROM patient_recordings') && sql.includes('ORDER BY started_at DESC')) {
        return [[
          { recording_id: 'visit-2', started_at: '2026-12-16 13:00:00.000',
            ended_at: null, next_sequence: 2 },
          { recording_id: 'visit-1', started_at: '2026-12-16 12:00:00.000',
            ended_at: null, next_sequence: 2 },
        ]];
      }
      assert.ok(sql.includes('FROM glove_readings'));
      assert.equal(values[1], 0);
      assert.equal(values[2], 1);
      return [[{ sample_sequence: 1, captured_at: '2026-12-16 12:00:01.000',
        thumb: 10, index_finger: 20, middle: 30, ring: 40, pinky: 50, grip: 400, calibrated: 1 }]];
    },
  };
  const sent = [];
  const api = await start(context, pool, {
    sendReport: async ({ patientId, mailAddress, contents, animations }) => {
      for await (const chunk of contents) void chunk;
      sent.push({ patientId, mailAddress, animations });
    },
  });
  const response = await api('patient-mail', { patientId: 'PAT-001' });
  assert.equal(response.status, 200);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].animations.map(animation => animation.filename), [
    'patient-PAT-001-recording-visit-1-hand-animation.svg',
    'patient-PAT-001-recording-visit-2-hand-animation.svg',
  ]);
  assert.ok(sent[0].animations.every(animation => animation.content.startsWith('<?xml')));

  const corrupt = {
    async execute(sql, values) {
      if (sql.includes('FROM patient_profiles')) {
        return [[{ mail_address: profile.mailAddress, revision: 1 }]];
      }
      if (sql.includes('FROM patient_recordings') && sql.includes('ORDER BY started_at DESC')) {
        return [[{ recording_id: 'visit-1', started_at: '2026-12-16 12:00:00.000',
          ended_at: null, next_sequence: 2 }]];
      }
      assert.ok(sql.includes('FROM glove_readings'));
      return [[{ sample_sequence: 1, captured_at: '2026-12-16 12:00:01.000',
        thumb: 91, index_finger: 20, middle: 30, ring: 40, pinky: 50, grip: 400, calibrated: 1 }]];
    },
  };
  let called = false;
  const failing = await start(context, corrupt, {
    sendReport: async () => { called = true; },
  });
  const failed = await failing('patient-mail', { patientId: 'PAT-001' });
  assert.equal(failed.status, 503);
  assert.equal(called, false);
});

test('mail reports missing setup, address, readings and SMTP failure without success', async context => {
  const unconfigured = await start(context, null);
  let response = await unconfigured('patient-mail', { patientId: 'PAT-001' });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'mail_not_configured');
  assert.equal((await unconfigured('patient-mail', { patientId: 'bad id' })).status, 400);

  for (const [pool, sendReport, status, error] of [
    [database({ address: null }), async () => assert.fail('No recipient'), 422, 'mail_address_missing'],
    [database({ readings: false }), async () => assert.fail('No readings'), 404, 'no_patient_readings'],
    [database(), async () => { throw new Error('SMTP unavailable'); }, 502, 'mail_delivery_failed'],
  ]) {
    const api = await start(context, pool, { sendReport });
    response = await api('patient-mail', { patientId: 'PAT-001' });
    assert.equal(response.status, status);
    assert.equal((await response.json()).error, error);
  }
});

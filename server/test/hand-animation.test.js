import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';

import { createApp } from '../app.js';
import { animationTimeline, recordingSvg } from '../hand_animation.js';

const id = '3632fb96-6540-4365-b69a-e4672989104a';
const recording = { recording_id: id, started_at: '2026-12-16 12:00:00.000',
  ended_at: '2026-12-16 12:00:10.000', next_sequence: 5 };
const sample = (sequence, time, bends = [0, 0, 0, 0, 0]) => ({
  sample_sequence: sequence, captured_at: `2026-12-16 12:00:${time}`,
  thumb: bends[0], index_finger: bends[1], middle: bends[2], ring: bends[3], pinky: bends[4],
  calibrated: 1, grip: 400,
});
const samples = [sample(1, '00.000'), sample(2, '00.100', [30, 0, 0, 0, 0]),
  sample(3, '00.900', [60, 10, 20, 30, 40]), sample(4, '02.000', [90, 30, 40, 50, 60])];

function database(rows = samples, saved = recording) {
  return { async execute(sql, params) {
    if (sql.includes('FROM patient_recordings')) {
      assert.ok(sql.includes('patient_id = ?'));
      return [[...(params[0] === id && params[1] === 'PAT-001' ? [saved] : [])]];
    }
    assert.ok(sql.includes('FROM glove_readings'));
    assert.equal(params[0], id);
    assert.equal(params[2], saved.next_sequence - 1);
    return [rows.filter(row => row.sample_sequence > params[1] && row.sample_sequence <= params[2]).slice(0, 500)];
  } };
}

async function collect(source) {
  let result = '';
  for await (const chunk of source) result += chunk;
  return result;
}

test('SVG uses recorded timestamps, five independent left-hand digits and native animation', async () => {
  const timeline = await animationTimeline(database(), recording);
  assert.equal(timeline.duration, 2000);
  assert.deepEqual(timeline.timelines[0], [[0, 0], [100, 30], [900, 60], [2000, 90]]);
  const svg = await collect(recordingSvg(database(), 'PAT-001', recording));
  assert.ok(svg.startsWith('<?xml'));
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"'));
  for (const finger of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
    assert.ok(svg.includes(`id="finger-${finger}"`));
  }
  assert.ok(svg.includes('dur="2000ms"'));
  assert.ok(svg.includes('keyTimes="0;0.05;0.45;1"'));
  assert.ok(svg.includes('&quot;recordingId&quot;:&quot;' + id));
  assert.ok(!/NaN|Infinity|undefined|<script|<image|\bhref="(?!#)/.test(svg));
  const ids = [...svg.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const reference of svg.matchAll(/(?:href="#|url\(#)([^"\)]+)/g)) {
    assert.ok(ids.includes(reference[1]), `Missing internal SVG resource ${reference[1]}`);
  }
  for (const animation of svg.matchAll(/<animate ([^>]+)\/>/g)) {
    const times = /keyTimes="([^"]+)"/.exec(animation[1])[1].split(';').map(Number);
    const values = /values="([^"]+)"/.exec(animation[1])[1].split(';');
    assert.equal(times.length, values.length);
    assert.equal(times[0], 0);
    assert.equal(times.at(-1), 1);
    assert.ok(times.every((time, i) => i === 0 || time > times[i - 1]));
    if (animation[1].includes('attributeName="d"')) {
      assert.equal(new Set(values.map(value => value.replace(/[^A-Za-z]/g, ''))).size, 1);
    }
  }
});

test('holds repeated poses, handles missing signal, repeated timestamps and a single sample', async () => {
  const rows = [sample(1, '00.000'), sample(2, '00.100'), sample(3, '00.200'),
    sample(4, '00.300'), sample(5, '04.000', [50, 0, 0, 0, 0]),
    sample(6, '04.000', [60, 0, 0, 0, 0]), sample(7, '03.000', [70, 0, 0, 0, 0])];
  const saved = { ...recording, next_sequence: 8 };
  const result = await animationTimeline(database(rows, saved), saved);
  assert.deepEqual(result.timelines[0], [[0, 0], [3999, 0], [4000, 50], [4001, 60], [4002, 70]]);
  assert.deepEqual(result.timelines[1], [[0, 0], [4002, 0]]);
  const single = { ...recording, next_sequence: 2 };
  const svg = await collect(recordingSvg(database([samples[0]], single), 'PAT-001', single));
  assert.ok(!svg.includes('<animate '));
  assert.ok(svg.includes('1 readings'));
});

test('paginates a long static session and keeps repeated poses compact', async () => {
  const rows = Array.from({ length: 1200 }, (_, i) => ({ ...samples[0], sample_sequence: i + 1,
    captured_at: new Date(Date.UTC(2026, 11, 16, 12) + i * 100).toISOString().slice(0, -1).replace('T', ' ') }));
  const saved = { ...recording, next_sequence: 1201 };
  const svg = await collect(recordingSvg(database(rows, saved), 'PAT-001', saved));
  assert.ok(svg.length < 30000);
  const still = await collect(recordingSvg(database([samples[0]], {
    ...recording, next_sequence: 2,
  }), 'PAT-001', { ...recording, next_sequence: 2 }));
  assert.ok(svg.length - still.length < 100, 'Held poses must not repeat geometry for every sample');
  assert.ok(svg.includes('119.900 s'));
  assert.ok(svg.includes('1200 readings'));
});

test('all calibrated bend values produce finite, compatible hand surfaces and fingers remain independent', async () => {
  const rows = Array.from({ length: 91 }, (_, bend) => ({
    ...samples[0], sample_sequence: bend + 1,
    captured_at: new Date(Date.UTC(2026, 11, 16, 12) + bend * 100).toISOString().slice(0, -1).replace('T', ' '),
    thumb: bend, index_finger: bend, middle: bend, ring: bend, pinky: bend,
  }));
  const saved = { ...recording, next_sequence: 92 };
  const allBends = await collect(recordingSvg(database(rows, saved), 'PAT-001', saved));
  assert.ok(!/NaN|Infinity|undefined/.test(allBends));
  const surfaces = [...allBends.matchAll(/<path id="surface-([^"]+)"[^>]*>([\s\S]*?)<\/path>/g)];
  assert.equal(surfaces.length, 5);
  for (const surface of surfaces) {
    const values = /values="([^"]+)"/.exec(surface[2])[1].split(';');
    assert.equal(values.length, 91);
    assert.equal(new Set(values.map(path => path.replace(/[^A-Za-z]/g, ''))).size, 1);
    let previous;
    for (const path of values) {
      const coordinates = path.match(/-?\d+(?:\.\d+)?/g).map(Number);
      assert.ok(coordinates.every((coordinate, i) => coordinate >= 40 && coordinate <= (i % 2 ? 940 : 850)),
        `${surface[1]} must stay within the hand area`);
      if (previous) {
        for (let i = 0; i < coordinates.length; i += 2) {
          assert.ok(Math.hypot(coordinates[i] - previous[i], coordinates[i + 1] - previous[i + 1]) < 12,
            `${surface[1]} contour must not flip as its fingertip folds behind the knuckle`);
        }
      }
      previous = coordinates;
    }
  }
  const one = { ...recording, next_sequence: 2 };
  const open = await collect(recordingSvg(database([samples[0]], one), 'PAT-001', one));
  const indexBent = await collect(recordingSvg(database([{ ...samples[0], index_finger: 90 }], one), 'PAT-001', one));
  for (const finger of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
    const path = new RegExp(`<path id="surface-${finger}" d="([^"]+)"`);
    assert.equal(path.exec(open)[1] === path.exec(indexBent)[1], finger !== 'index');
  }
});

test('download isolates the selected patient and recording and rejects invalid identifiers', async context => {
  const server = createApp(database()).listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/recordings/';
  const download = (recordingId, patientId) => fetch(url + recordingId + '/animation.svg', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ patientId }),
  });
  const response = await download(id, 'PAT-001');
  assert.equal(response.status, 200);
  assert.ok(response.headers.get('content-type').startsWith('image/svg+xml'));
  assert.ok(response.headers.get('content-disposition').includes(`patient-PAT-001-recording-${id}-hand-animation.svg`));
  assert.ok((await response.text()).includes('<animate '));
  assert.equal((await download(id, 'PAT-OTHER')).status, 404);
  assert.equal((await download('4632fb96-6540-4365-b69a-e4672989104a', 'PAT-001')).status, 404);
  assert.equal((await download('bad', 'PAT-001')).status, 400);
  assert.equal((await download(id, 'bad id')).status, 400);
});

test('incomplete or invalid sensor rows fail before a successful SVG response', async () => {
  await assert.rejects(() => collect(recordingSvg(database(samples.slice(1)), 'PAT-001', recording)), /incomplete/);
  await assert.rejects(() => collect(recordingSvg(database([{ ...samples[0], thumb: 91 }, ...samples.slice(1)]),
    'PAT-001', recording)), /Invalid recording finger/);
});

test('empty and corrupt recordings return an error instead of an SVG download', async context => {
  for (const [rows, saved, status] of [
    [[], { ...recording, next_sequence: 1 }, 404],
    [samples.slice(1), recording, 503],
    [[{ ...samples[0], captured_at: 'invalid' }, ...samples.slice(1)], recording, 503],
    [[{ ...samples[0], thumb: 91 }, ...samples.slice(1)], recording, 503],
  ]) {
    const server = createApp(database(rows, saved)).listen(0, '127.0.0.1');
    await once(server, 'listening');
    context.after(() => new Promise(resolve => server.close(resolve)));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/recordings/${id}/animation.svg`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patientId: 'PAT-001' }),
    });
    assert.equal(response.status, status);
    assert.ok(response.headers.get('content-type').startsWith('application/json'));
    assert.equal(response.headers.get('content-disposition'), null);
    assert.ok((await response.json()).error);
  }
});

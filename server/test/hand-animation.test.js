import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import sharp from 'sharp';

import { createApp } from '../app.js';
import { animationFrames, animationTimeline, recordingSvg } from '../hand_animation.js';
import { renderHandFrame } from '../hand_mesh_renderer.js';

const id = '3632fb96-6540-4365-b69a-e4672989104a';
const recording = { recording_id: id, started_at: '2026-12-16 12:00:00.000',
  ended_at: '2026-12-16 12:00:10.000', next_sequence: 5 };
const sample = (sequence, time, bends = [0, 0, 0, 0, 0]) => ({
  sample_sequence: sequence, captured_at: '2026-12-16 12:00:' + time,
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

function embeddedWebp(svg) {
  const marker = 'href="data:image/webp;base64,';
  const start = svg.indexOf(marker);
  assert.ok(start >= 0, 'The hand animation must be embedded in the SVG');
  const content = start + marker.length;
  return Buffer.from(svg.slice(content, svg.indexOf('"', content)), 'base64');
}

test('timeline preserves recorded times, independent digits and invalid clock recovery', async () => {
  const timeline = await animationTimeline(database(), recording);
  assert.equal(timeline.duration, 2000);
  assert.deepEqual(timeline.timelines[0], [[0, 0], [100, 30], [900, 60], [2000, 90]]);
  assert.deepEqual(timeline.samples.map(item => item.time), [0, 100, 900, 2000]);
  assert.deepEqual(timeline.samples[2].bends, [60, 10, 20, 30, 40]);

  const rows = [sample(1, '00.000'), sample(2, '00.100'), sample(3, '00.200'),
    sample(4, '00.300'), sample(5, '04.000', [50, 0, 0, 0, 0]),
    sample(6, '04.000', [60, 0, 0, 0, 0]), sample(7, '03.000', [70, 0, 0, 0, 0])];
  const saved = { ...recording, next_sequence: 8 };
  const recovered = await animationTimeline(database(rows, saved), saved);
  assert.deepEqual(recovered.timelines[0], [[0, 0], [3999, 0], [4000, 50], [4001, 60], [4002, 70]]);
  assert.deepEqual(recovered.timelines[1], [[0, 0], [4002, 0]]);
});

test('each digit follows AnimatedHand easeOutCubic timing independently', () => {
  const frames = animationFrames([
    { time: 0, bends: [0, 0, 0, 0, 0] },
    { time: 100, bends: [60, 30, 0, 0, 0] },
  ], 100);
  assert.equal(frames.duration, 230);
  let time = 0, middlePose;
  for (let index = 0; index < frames.poses.length; index++) {
    if (time === 165) middlePose = frames.poses[index];
    time += frames.delays[index];
  }
  assert.deepEqual(middlePose, [52.5, 26.25, 0, 0, 0]);
  assert.equal(time, frames.duration);
});

test('SVG has the app theme, accessible metadata and a self-contained animated WebP', async () => {
  const svg = await collect(recordingSvg(database(), 'PAT-001', recording));
  assert.ok(svg.startsWith('<?xml'));
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.includes('prefers-color-scheme:light'));
  assert.ok(svg.includes('#0b0b0b') && svg.includes('#141414') && svg.includes('#f5f5f5'));
  assert.ok(svg.includes('bundled-skinned-hand-mesh'));
  assert.ok(svg.includes('&quot;recordingId&quot;:&quot;' + id));
  assert.ok(svg.includes('2130')); // final 130 ms hand transition is allowed to finish
  assert.ok(!svg.includes('<script'));
  assert.ok(!svg.includes('href="http:') && !svg.includes('href="https:'));
  const image = await sharp(embeddedWebp(svg), { animated: true }).metadata();
  assert.equal(image.format, 'webp');
  assert.equal(image.width, 450);
  assert.equal(image.pageHeight, 398);
  assert.ok(image.pages > 1, 'Changing readings should produce an animated image');
});

test('single and repeated poses stay still, while each bent digit changes the rendered mesh', async () => {
  const saved = { ...recording, next_sequence: 2 };
  const svg = await collect(recordingSvg(database([samples[0]], saved), 'PAT-001', saved));
  assert.ok(svg.includes('1 readings'));
  const image = await sharp(embeddedWebp(svg), { animated: true }).metadata();
  assert.ok(!image.pages || image.pages === 1);

  const open = await renderHandFrame([0, 0, 0, 0, 0], { width: 180, height: 160 });
  const openAlpha = open.filter((value, index) => index % 4 === 3 && value > 0).length;
  assert.ok(openAlpha > 1000);
  for (let finger = 0; finger < 5; finger++) {
    const pose = [0, 0, 0, 0, 0];
    pose[finger] = 90;
    const bent = await renderHandFrame(pose, { width: 180, height: 160 });
    assert.ok(bent.some((value, index) => value !== open[index]), 'Finger ' + finger + ' must move');
  }
});

test('long static exports stay compact and long dynamic timelines respect the frame cap', async () => {
  const rows = Array.from({ length: 1200 }, (_, index) => ({ ...samples[0], sample_sequence: index + 1,
    captured_at: new Date(Date.UTC(2026, 11, 16, 12) + index * 100).toISOString().slice(0, -1).replace('T', ' ') }));
  const saved = { ...recording, next_sequence: 1201 };
  const svg = await collect(recordingSvg(database(rows, saved), 'PAT-001', saved));
  assert.ok(svg.length < 30000);
  assert.ok(svg.includes('119.900 s'));
  assert.ok(svg.includes('1200 readings'));
  assert.ok(svg.includes('data:image/webp;base64'));

  const active = Array.from({ length: 1200 }, (_, index) => ({
    time: index * 100,
    bends: [index % 91, (index * 2) % 91, (index * 3) % 91, (index * 4) % 91, (index * 5) % 91],
  }));
  const frames = animationFrames(active, 119900);
  assert.ok(frames.frameCount <= 900);
  assert.equal(frames.duration, 120030);
  assert.equal(frames.delays.reduce((sum, delay) => sum + delay, 0), frames.duration);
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
  assert.ok(response.headers.get('content-disposition').includes('patient-PAT-001-recording-' + id));
  assert.ok((await response.text()).includes('data:image/webp;base64'));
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
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/recordings/' + id + '/animation.svg', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patientId: 'PAT-001' }),
    });
    assert.equal(response.status, status);
    assert.ok(response.headers.get('content-type').startsWith('application/json'));
    assert.equal(response.headers.get('content-disposition'), null);
    assert.ok((await response.json()).error);
  }
});

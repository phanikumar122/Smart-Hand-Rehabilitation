import { encodeHandAnimation } from './hand_mesh_renderer.js';
import { recordingReadingPages } from './recording_export.js';

const columns = ['thumb', 'index_finger', 'middle', 'ring', 'pinky'];
const fingers = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const transitionMs = 130;
const maxFrames = 900;
const addKey = (timeline, time, bend) => {
  const last = timeline.at(-1);
  if (last?.[0] === time) { last[1] = bend; return; }
  if (timeline.length > 1 && last[1] === bend && timeline.at(-2)[1] === bend) {
    last[0] = time;
  } else timeline.push([time, bend]);
};
const xml = value => String(value).replace(/[<>&"']/g, character =>
  ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[character]);

function sqlMilliseconds(value) {
  const time = Date.parse(value.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(time)) throw new Error('Invalid recording timestamp');
  return time;
}

export async function animationTimeline(pool, recording) {
  const count = recording.next_sequence - 1;
  const timelines = fingers.map(() => []);
  const samples = [];
  let firstTime, previousTime = 0, uncalibrated = 0;
  for await (const rows of recordingReadingPages(pool, recording.recording_id, count)) {
    for (const row of rows) {
      const captured = sqlMilliseconds(row.captured_at);
      firstTime ??= captured;
      const time = samples.length === 0 ? 0 : Math.max(previousTime + 1, captured - firstTime);
      const bends = columns.map(column => row[column]);
      for (let finger = 0; finger < 5; finger++) {
        const value = bends[finger];
        if (!Number.isInteger(value) || value < 0 || value > 90) {
          throw new Error('Invalid recording finger value');
        }
        const timeline = timelines[finger];
        if (samples.length && time - previousTime > 1500) addKey(timeline, time - 1, timeline.at(-1)[1]);
        addKey(timeline, time, value);
      }
      samples.push({ time, bends });
      previousTime = time;
      if (!row.calibrated) uncalibrated++;
    }
  }
  const duration = Math.max(1, previousTime);
  for (const timeline of timelines) {
    if (timeline.at(-1)[0] < duration) addKey(timeline, duration, timeline.at(-1)[1]);
  }
  return { samples, timelines, duration, sampleCount: samples.length, uncalibrated };
}

function currentValue(segment, time) {
  const progress = Math.max(0, Math.min(1, (time - segment.time) / transitionMs));
  return segment.from + (segment.target - segment.from) * (1 - (1 - progress) ** 3);
}

function animationFrames(samples, recordedDuration) {
  if (samples.length === 0) throw new Error('Recording sequence is incomplete');
  const states = columns.map((_, finger) => ({ from: samples[0].bends[finger],
    target: samples[0].bends[finger], time: 0 }));
  const transitions = states.map(state => [{ ...state }]);
  const times = new Set([0]);
  let hasMotion = false, motionEnd = 0;
  for (let index = 1; index < samples.length; index++) {
    const sample = samples[index];
    let changed = false;
    for (let finger = 0; finger < 5; finger++) {
      const state = states[finger], target = sample.bends[finger];
      if (target === state.target) continue;
      changed = hasMotion = true;
      motionEnd = Math.max(motionEnd, sample.time + transitionMs);
      const next = { from: currentValue(state, sample.time), target, time: sample.time };
      states[finger] = next;
      transitions[finger].push(next);
    }
    if (changed) {
      times.add(sample.time);
      times.add(sample.time + Math.round(transitionMs / 2));
      times.add(sample.time + transitionMs);
    }
  }
  const duration = Math.max(1, recordedDuration, motionEnd);
  if (!hasMotion) return { poses: [samples[0].bends], delays: [duration], duration, frameCount: 1 };
  times.add(Math.max(0, duration - 1));
  let frameTimes = [...times].filter(time => time >= 0 && time < duration).sort((a, b) => a - b);
  if (frameTimes.length > maxFrames) {
    frameTimes = Array.from({ length: maxFrames }, (_, i) => Math.round(i * (duration - 1) / (maxFrames - 1)));
  }
  const cursors = Array(5).fill(0);
  const poses = frameTimes.map(time => transitions.map((segments, finger) => {
    let cursor = cursors[finger];
    while (cursor + 1 < segments.length && segments[cursor + 1].time <= time) cursor++;
    cursors[finger] = cursor;
    return currentValue(segments[cursor], time);
  }));
  const delays = frameTimes.map((time, i) => Math.max(1, (frameTimes[i + 1] ?? duration) - time));
  return { poses, delays, duration, frameCount: poses.length };
}

function svgDocument({ patientId, recording, hand, image, sampleCount, duration, uncalibrated }) {
  const title = 'Left hand animation for patient ' + patientId;
  const description = 'Animated replay of ' + sampleCount + ' saved glove readings, rendered from the app’s bundled skinned hand mesh. ' +
    uncalibrated + ' readings were captured without confirmed calibration.';
  const metadata = JSON.stringify({
    patientId, recordingId: recording.recording_id, startedAt: recording.started_at,
    endedAt: recording.ended_at, sampleCount, durationMs: duration,
    playbackDurationMs: hand.duration, uncalibratedReadingCount: uncalibrated,
    handedness: 'left', fingerOrder: fingers, renderer: 'bundled-skinned-hand-mesh',
    animation: 'animated-webp', formatVersion: 2,
  });
  const dataUri = 'data:image/webp;base64,' + image.toString('base64');
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<svg xmlns="http://www.w3.org/2000/svg" ' +
    'width="600" height="760" viewBox="0 0 600 760" role="img" aria-labelledby="title description">\n' +
    '<title id="title">' + xml(title) + '</title><desc id="description">' + xml(description) + '</desc>\n' +
    '<metadata>' + xml(metadata) + '</metadata>\n' +
    '<style>text{font-family:Roboto,"Noto Sans",Arial,sans-serif}.page{fill:#0b0b0b}.card{fill:#141414;stroke:#383838}' +
    '.primary{fill:#f5f5f5}.secondary{fill:#b8b8b8}.divider{stroke:#383838}.shadow{opacity:.48}' +
    '@media(prefers-color-scheme:light){.page{fill:#f7f7f7}.card{fill:#fff;stroke:#ddd}.primary{fill:#111}' +
    '.secondary{fill:#595959}.divider{stroke:#ddd}.shadow{opacity:.15}}</style>\n' +
    '<rect class="page" width="600" height="760"/><rect class="card" x="24" y="24" width="552" height="712" rx="16"/>\n' +
    '<text class="primary" x="52" y="68" font-size="22" font-weight="600">Patient ' + xml(patientId) + '</text>' +
    '<text class="secondary" x="52" y="98" font-size="14">' + xml(recording.recording_id) + ' · Left hand</text>' +
    '<line class="divider" x1="52" y1="120" x2="548" y2="120"/>\n' +
    '<defs><radialGradient id="hand-shadow"><stop stop-color="#000"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs>' +
    '<ellipse class="shadow" cx="309" cy="514.7" rx="79.6" ry="16.7" fill="url(#hand-shadow)"/>\n' +
    '<image id="hand-animation" x="75" y="145" width="450" height="398" preserveAspectRatio="none" ' +
    'href="' + dataUri + '"/>\n' +
    '<line class="divider" x1="52" y1="578" x2="548" y2="578"/>\n' +
    '<text class="primary" x="52" y="616" font-size="15" font-weight="600">Recording summary</text>' +
    '<text class="secondary" x="52" y="647" font-size="14">' + sampleCount + ' readings · ' +
    (duration / 1000).toFixed(3) + ' s · Recorded speed</text>' +
    '<text class="secondary" x="52" y="680" font-size="13">' +
    (uncalibrated ? uncalibrated + ' readings without confirmed calibration' :
      'All readings captured with confirmed calibration') + '</text>' +
    '<text class="secondary" x="52" y="710" font-size="12">Animated hand · Open in a browser to replay</text></svg>';
}

export async function* recordingSvg(pool, patientId, recording) {
  const timeline = await animationTimeline(pool, recording);
  const animation = animationFrames(timeline.samples, timeline.duration);
  const dimensions = animation.frameCount > 140 ? { width: 300, height: 265 } :
    { width: 450, height: 398 };
  const image = await encodeHandAnimation(animation.poses, animation.delays, dimensions);
  yield svgDocument({ patientId, recording, hand: animation, image,
    sampleCount: timeline.sampleCount, duration: timeline.duration,
    uncalibrated: timeline.uncalibrated });
}

export { animationFrames };

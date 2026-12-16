import { readFileSync } from 'node:fs';
import { recordingReadingPages } from './recording_export.js';

const chains = [[1, 2, 3, 4], [6, 7, 8, 9], [11, 12, 13, 14],
  [16, 17, 18, 19], [21, 22, 23, 24]];
const fingers = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const columns = ['thumb', 'index_finger', 'middle', 'ring', 'pinky'];
const handScale = 3.8;
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((v, x, i) => v + x * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => mul(a, 1 / Math.max(0.0001, Math.hypot(...a)));
const number = v => String(Math.round(v * 10) / 10);
const point = p => p.map(number).join(' ');
const xml = value => String(value).replace(/[<>&"']/g,
  char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]);

// Use the same bundled skeleton, alignment, joint angles and left-hand camera
// as the live Flutter view. SVG uses smooth vector surfaces over that skeleton.
let rig, fingerVertices;
function loadRig() {
  if (rig) return rig;
  const bytes = readFileSync(new URL('../assets/hand/right.glb', import.meta.url));
  const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
  const rest = doc.skins[0].joints.map(i => doc.nodes[i].translation);
  const down = unit(sub(rest[0], rest[11]));
  const spread = sub(rest[21], rest[6]);
  const right = unit(sub(spread, mul(down, dot(spread, down))));
  const dorsal = cross(down, right);
  const align = value => {
    const p = sub(value, rest[0]);
    return [dot(p, right) * 1000, dot(p, down) * 1000, dot(p, dorsal) * 1000];
  };
  rig = rest.map(align);
  const binary = 28 + bytes.readUInt32LE(12);
  const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const accessor = index => {
    const entry = doc.accessors[index], view = doc.bufferViews[entry.bufferView];
    const width = { 5121: 1, 5123: 2, 5126: 4 }[entry.componentType];
    const size = components[entry.type];
    const base = binary + (view.byteOffset ?? 0) + (entry.byteOffset ?? 0);
    return Array.from({ length: entry.count }, (_, i) => Array.from({ length: size }, (_, j) => {
      const offset = base + i * (view.byteStride ?? width * size) + j * width;
      return entry.componentType === 5126 ? bytes.readFloatLE(offset) :
        entry.componentType === 5123 ? bytes.readUInt16LE(offset) : bytes.readUInt8(offset);
    }));
  };
  const attributes = doc.meshes[0].primitives[0].attributes;
  const positions = accessor(attributes.POSITION), joints = accessor(attributes.JOINTS_0);
  const weights = accessor(attributes.WEIGHTS_0);
  fingerVertices = fingers.map((_, finger) => positions.flatMap((p, i) => {
    const weight = weights[i].reduce((sum, value, j) =>
      sum + (chains[finger].includes(joints[i][j]) ? value : 0), 0);
    return weight >= 0.45 ? [{ point: align(p), joints: joints[i], weights: weights[i] }] : [];
  }));
  return rig;
}

function rotation(axis, angle) {
  const sin = Math.sin(angle / 2);
  return [...mul(axis, sin), Math.cos(angle / 2)];
}
function combine(a, b) {
  return [...add(add(mul(b.slice(0, 3), a[3]), mul(a.slice(0, 3), b[3])),
    cross(a, b)), a[3] * b[3] - dot(a.slice(0, 3), b.slice(0, 3))];
}
function rotate(q, p) {
  const twice = mul(cross(q, p), 2);
  return add(add(p, mul(twice, q[3])), cross(q, twice));
}
function project(p) {
  const x = p[0] * 0.99277 - p[2] * 0.12;
  const z = p[2] * 0.99277 + p[0] * 0.12;
  const y = p[1] * 0.99393 + z * 0.11;
  const depth = -p[1] * 0.11 + z * 0.99393;
  const perspective = 620 / (620 - depth);
  return [450 - x * perspective * handScale, 860 + y * perspective * handScale];
}

const mix = (a, b, t) => add(mul(a, 1 - t), mul(b, t));
const smooth = value => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

// Anatomical surface details keep identical commands in every pose so native
// SVG animation can interpolate their shapes without external JavaScript.
function contour(points, closed = true) {
  let d = 'M' + point(points[0]);
  const at = i => closed ? points[(i + points.length) % points.length] :
    points[Math.max(0, Math.min(points.length - 1, i))];
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
    const a = at(i), b = at(i + 1);
    d += 'C' + point(add(a, mul(sub(b, at(i - 1)), 1 / 6))) + ' ' +
      point(sub(b, mul(sub(at(i + 2), a), 1 / 6))) + ' ' + point(b);
  }
  return d + (closed ? 'Z' : '');
}

function fingerSurface(finger, chain, bones) {
  const vertices = fingerVertices[finger].map(vertex => {
    let p = [0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const joint = chain.indexOf(vertex.joints[i]);
      const bone = bones[Math.min(joint, 2)];
      p = add(p, mul(bone ? add(rotate(bone.q, vertex.point), bone.translation) :
        vertex.point, vertex.weights[i]));
    }
    return project(p);
  });
  // Extend the skin into the metacarpal surface. The mesh's dominant skin
  // weights stop above the web, so using only those vertices would leave a gap.
  const root = rig[chain[0]], baseWidth = [10, 9, 9.5, 9, 7.5][finger];
  for (const side of [-1, 0, 1]) {
    vertices.push(project(add(root, [side * baseWidth, 14, 8])));
  }
  vertices.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  // The silhouette of each digit comes from its actual skinned mesh. A convex
  // envelope keeps folded surfaces behind the visible knuckle without loops.
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const half = points => {
    const result = [];
    for (const p of points) {
      while (result.length > 1 && turn(result.at(-2), result.at(-1), p) <= 0) result.pop();
      result.push(p);
    }
    result.pop();
    return result;
  };
  const hull = [...half(vertices), ...half([...vertices].reverse())];
  // Sample fixed anatomical directions, rather than starting at the lowest
  // vertex, which changes abruptly as a curled tip passes behind its knuckle.
  const center = mul(vertices.reduce((sum, p) => add(sum, p), [0, 0]), 1 / vertices.length);
  const bone = bones[0];
  const axis = unit(sub(project(add(rotate(bone.q, rig[chain[1]]), bone.translation)), project(root)));
  const side = [-axis[1], axis[0]];
  const extent = direction => Math.sqrt(vertices.reduce((sum, p) =>
    sum + dot(sub(p, center), direction) ** 2, 0) / vertices.length);
  const along = extent(axis), across = extent(side);
  const cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];
  const samples = Array.from({ length: 40 }, (_, i) => {
    const angle = i * Math.PI * 2 / 40;
    const ray = add(mul(axis, Math.cos(angle) * along), mul(side, Math.sin(angle) * across));
    let distance = Infinity;
    for (let j = 0; j < hull.length; j++) {
      const edge = sub(hull[(j + 1) % hull.length], hull[j]);
      const offset = sub(hull[j], center), denominator = cross2(ray, edge);
      if (Math.abs(denominator) < .000001) continue;
      const t = cross2(offset, edge) / denominator;
      const u = cross2(offset, ray) / denominator;
      if (t >= 0 && u >= -.000001 && u <= 1.000001) distance = Math.min(distance, t);
    }
    if (!Number.isFinite(distance)) throw new Error('Invalid hand surface');
    return add(center, mul(ray, distance));
  });
  const mid = i => mix(samples[i], samples[(i + 1) % samples.length], .5);
  return 'M' + point(mid(0)) + samples.map((_, i) =>
    'Q' + point(samples[(i + 1) % samples.length]) + ' ' + point(mid((i + 1) % samples.length))).join('') + 'Z';
}

const poseCache = new Map();
function fingerPose(finger, bend) {
  const key = finger * 91 + bend;
  if (poseCache.has(key)) return poseCache.get(key);
  const joints = loadRig(), chain = chains[finger];
  const angles = finger === 0 ? [0.24, 0.73, 0.67] : [0.97, 1.30, 0.64];
  let q = [0, 0, 0, 1], translation = [0, 0, 0];
  const bones = [], lengths = [], axes = [];
  const flex = bend / 90;
  for (let i = 0; i < 3; i++) {
    const pivot = joints[chain[i]];
    const toward = sub(joints[chain[i + 1]], pivot);
    lengths.push(Math.hypot(...toward));
    axes.push(unit(toward));
    let local = rotation(unit([-toward[1], toward[0], 0]), flex * angles[i]);
    if (finger === 0 && i === 0) local = combine(rotation([0, 0, 1], flex * 0.75), local);
    const next = combine(q, local);
    translation = sub(add(rotate(q, pivot), translation), rotate(next, pivot));
    q = next;
    bones.push({ q, translation });
  }
  const width = [10.0, 8.6, 9.0, 8.4, 7.0][finger];
  const apply = (bone, p) => bone ? add(rotate(bone.q, p), bone.translation) : p;
  const surface = (segment, along, across = 0, depth = 0) => {
    const axis = axes[segment];
    const side = unit([-axis[1], axis[0], 0]);
    const normal = unit(cross(axis, side));
    const p = add(add(add(joints[chain[segment]], mul(axis, along * lengths[segment])),
      mul(side, across)), mul(normal, depth));
    // Blend the adjacent bone transforms around each joint, avoiding a hard seam.
    const distance = along * lengths[segment];
    const remaining = (1 - along) * lengths[segment];
    let posed = apply(bones[segment], p);
    if (distance < 5) {
      posed = mix(apply(bones[segment - 1], p), posed, smooth((distance + 5) / 10));
    } else if (segment < 2 && remaining < 5) {
      posed = mix(posed, apply(bones[segment + 1], p), smooth((5 - remaining) / 10));
    }
    return project(posed);
  };
  const d = fingerSurface(finger, chain, bones);
  const nailWidth = width * (finger === 0 ? 0.67 : 0.65);
  const tip = Math.max(...fingerVertices[finger].map(vertex =>
    dot(sub(vertex.point, joints[chain[2]]), axes[2]))) / lengths[2];
  const nailPoint = (along, across) => surface(2,
    tip - 1.25 + along * 1.15, across * nailWidth, width * 0.69);
  const nail = contour([
    nailPoint(0.13, -0.68), nailPoint(0.12, 0.68), nailPoint(0.29, 0.98),
    nailPoint(0.79, 0.90), nailPoint(0.94, 0.58), nailPoint(0.94, -0.58),
    nailPoint(0.79, -0.90), nailPoint(0.29, -0.98),
  ]);
  const lunula = contour([nailPoint(0.16, -0.60), nailPoint(0.32, 0),
    nailPoint(0.16, 0.60), nailPoint(0.13, 0)]);
  const nailEdge = contour([nailPoint(0.86, -0.80), nailPoint(0.94, 0), nailPoint(0.86, 0.80)], false);
  const nailShine = contour([nailPoint(0.30, -0.56), nailPoint(0.52, -0.61),
    nailPoint(0.77, -0.54)], false);
  const wrinkles = [1, 2].map(part => [-0.065, 0.015, 0.10].map((along, i) => {
    const span = width * (part === 1 ? 0.69 : 0.56) * (i === 1 ? 1 : 0.83);
    const p = side => point(surface(part, along + Math.abs(side) * 0.035,
      side * span, width * (part === 1 ? 0.77 : 0.67)));
    return 'M' + p(-1) + 'Q' + p(0) + ' ' + p(1);
  }).join('')).join('');
  const knuckle = contour(Array.from({ length: 8 }, (_, i) => {
    const angle = i / 8 * Math.PI * 2;
    return surface(0, Math.sin(angle) * 0.13, Math.cos(angle) * width * 0.92, width * 0.35);
  }));
  const ridge = contour([surface(0, 0.20, -width * 0.20, width * 0.75),
    surface(0, 0.46, -width * 0.23, width * 0.70),
    surface(0, 0.76, -width * 0.19, width * 0.66)], false);
  const lightStart = surface(0, 0.32, width, 0), lightEnd = surface(0, 0.32, -width, 0);
  const normal = rotate(q, [0, 0, 1]);
  const nailOpacity = smooth((normal[2] - 0.08) / 0.40).toFixed(2);
  const pose = { d, nail, lunula, nailEdge, nailShine, wrinkles, knuckle, ridge,
    lightX1: number(lightStart[0]), lightY1: number(lightStart[1]),
    lightX2: number(lightEnd[0]), lightY2: number(lightEnd[1]), nailOpacity };
  poseCache.set(key, pose);
  return pose;
}

function appendKey(timeline, time, bend) {
  const last = timeline.at(-1);
  if (last?.[0] === time) {
    last[1] = bend;
    return;
  }
  // Keep both ends of a held pose, removing only its redundant middle samples.
  if (timeline.length > 1 && last[1] === bend && timeline.at(-2)[1] === bend) {
    last[0] = time;
  } else {
    timeline.push([time, bend]);
  }
}

function sqlMilliseconds(value) {
  const time = Date.parse(value.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(time)) throw new Error('Invalid recording timestamp');
  return time;
}

export async function animationTimeline(pool, recording) {
  const count = recording.next_sequence - 1;
  const timelines = fingers.map(() => []);
  let firstTime, previousTime = 0, sampleCount = 0, uncalibrated = 0;
  for await (const rows of recordingReadingPages(pool, recording.recording_id, count)) {
    for (const row of rows) {
      const captured = sqlMilliseconds(row.captured_at);
      firstTime ??= captured;
      // Sample sequence is authoritative if the client's clock moved backward.
      const time = sampleCount === 0 ? 0 : Math.max(previousTime + 1, captured - firstTime);
      for (let finger = 0; finger < 5; finger++) {
        const value = row[columns[finger]];
        if (!Number.isInteger(value) || value < 0 || value > 90) {
          throw new Error('Invalid recording finger value');
        }
        const timeline = timelines[finger];
        // Do not invent gradual finger motion across a missing signal interval.
        if (sampleCount && time - previousTime > 1500) {
          appendKey(timeline, time - 1, timeline.at(-1)[1]);
        }
        appendKey(timeline, time, value);
      }
      previousTime = time;
      sampleCount++;
      if (!row.calibrated) uncalibrated++;
    }
  }
  const duration = Math.max(1, previousTime);
  for (const timeline of timelines) {
    if (timeline.at(-1)[0] < duration) appendKey(timeline, duration, timeline.at(-1)[1]);
  }
  return { timelines, duration, sampleCount, uncalibrated };
}

function animate(attribute, timeline, duration, poseValue) {
  if (timeline.every(key => key[1] === timeline[0][1])) return '';
  const times = timeline.map(key => (key[0] / duration).toFixed(12)
    .replace(/0+$/, '').replace(/\.$/, '')).join(';');
  const values = timeline.map(key => poseValue(key[1])).join(';');
  return `<animate attributeName="${attribute}" dur="${duration}ms" keyTimes="${times}" ` +
    `values="${values}" calcMode="linear" repeatCount="indefinite"/>`;
}

function palmSurface() {
  const p = (x, y, z = 8) => point(project([x, y, z]));
  // A broad metacarpal arch, individual finger webs, a radial thumb saddle and
  // a narrower wrist replace the oval palm. This is the back of a left hand.
  return 'M' + p(-30, -81) +
    'C' + p(-29, -91) + ' ' + p(-24, -95) + ' ' + p(-17, -91) +
    'C' + p(-12, -86) + ' ' + p(-12, -84) + ' ' + p(-8, -86) +
    'C' + p(-5, -96) + ' ' + p(2, -99) + ' ' + p(8, -92) +
    'C' + p(10, -88) + ' ' + p(10, -82) + ' ' + p(13, -82) +
    'C' + p(17, -89) + ' ' + p(23, -91) + ' ' + p(28, -84) +
    'C' + p(30, -79) + ' ' + p(30, -75) + ' ' + p(32, -75) +
    'C' + p(35, -81) + ' ' + p(41, -83) + ' ' + p(45, -76) +
    'C' + p(49, -65) + ' ' + p(47, -44) + ' ' + p(42, -32) +
    'C' + p(39, -22) + ' ' + p(31, -11) + ' ' + p(29, 1) +
    'L' + p(28, 18) + 'Q' + p(4, 23) + ' ' + p(-24, 18) +
    'C' + p(-24, 4) + ' ' + p(-25, -8) + ' ' + p(-29, -22) +
    'C' + p(-31, -32) + ' ' + p(-40, -38) + ' ' + p(-41, -48) +
    'C' + p(-43, -57) + ' ' + p(-38, -64) + ' ' + p(-32, -67) +
    'Q' + p(-31, -74) + ' ' + p(-30, -81) + 'Z';
}

function palmDetails() {
  const p = (x, y, z = 9) => point(project([x, y, z]));
  const tendons = [
    [-13, 5, -17, -35, -23, -64, -22, -84],
    [-4, 7, -5, -30, -3, -60, 1, -86],
    [6, 6, 12, -22, 17, -53, 20, -78],
    [16, 4, 29, -23, 35, -47, 38, -67],
  ].map(v => 'M' + p(v[0], v[1]) + 'C' + p(v[2], v[3]) + ' ' +
    p(v[4], v[5]) + ' ' + p(v[6], v[7])).join('');
  const wrist = 'M' + p(-21, 8) + 'Q' + p(2, 12) + ' ' + p(25, 9) +
    'M' + p(-21, 11) + 'Q' + p(2, 15) + ' ' + p(25, 12);
  return '<g clip-path="url(#palm-clip)">' +
    '<ellipse cx="386" cy="665" rx="110" ry="200" fill="url(#dorsal-light)" transform="rotate(10 386 665)"/>' +
    '<ellipse cx="565" cy="658" rx="65" ry="155" fill="url(#radial-shade)" transform="rotate(-15 565 658)"/>' +
    `<path d="${tendons}" fill="none" stroke="#fff1d8" stroke-width="6" opacity=".065"/>` +
    `<path d="${tendons}" fill="none" stroke="#9c715a" stroke-width="1.3" opacity=".08"/>` +
    `<path d="${wrist}" fill="none" stroke="#9b6e55" stroke-width="1" opacity=".27"/>` +
    '<rect width="900" height="1000" fill="url(#skin-grain)"/></g>';
}

export async function* recordingSvg(pool, patientId, recording) {
  const { timelines, duration, sampleCount, uncalibrated } = await animationTimeline(pool, recording);
  const title = 'Left hand animation for patient ' + patientId;
  const palm = palmSurface();
  yield '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1000" viewBox="0 0 900 1000" ' +
    'role="img" aria-labelledby="title description">\n' +
    `<title id="title">${xml(title)}</title>\n` +
    '<desc id="description">Left hand replay from saved finger sensor readings. ' +
    'Vector shading approximates the live hand. Animation repeats at recorded speed. ' +
    `${uncalibrated} readings were captured without confirmed calibration.</desc>\n` +
    `<metadata>${xml(JSON.stringify({ patientId, recordingId: recording.recording_id,
      startedAt: recording.started_at, endedAt: recording.ended_at,
      sampleCount, durationMs: duration, uncalibratedReadingCount: uncalibrated,
      handedness: 'left', fingerOrder: fingers, formatVersion: 1 }))}</metadata>\n` +
    '<defs>\n' +
    '<radialGradient id="palm" cx=".43" cy=".35" r=".78">' +
    '<stop stop-color="#e5b494"/><stop offset=".53" stop-color="#d7a080"/>' +
    '<stop offset=".82" stop-color="#bf886a"/><stop offset="1" stop-color="#9b644d"/>' +
    '</radialGradient>' +
    '<radialGradient id="dorsal-light"><stop stop-color="#f9ddbc" stop-opacity=".38"/>' +
    '<stop offset="1" stop-color="#f9ddbc" stop-opacity="0"/></radialGradient>' +
    '<radialGradient id="radial-shade"><stop stop-color="#925c48" stop-opacity=".22"/>' +
    '<stop offset="1" stop-color="#925c48" stop-opacity="0"/></radialGradient>' +
    '<radialGradient id="knuckle" cx=".45" cy=".3">' +
    '<stop stop-color="#f2c2a1" stop-opacity=".55"/>' +
    '<stop offset=".58" stop-color="#da9e81" stop-opacity=".28"/>' +
    '<stop offset="1" stop-color="#c88a70" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="nail" x1="0" y1=".6" x2="1" y2=".4">' +
    '<stop stop-color="#c48f7f"/><stop offset=".18" stop-color="#e4b6a5"/>' +
    '<stop offset=".48" stop-color="#f3d0bc"/><stop offset=".78" stop-color="#e6b9a7"/>' +
    '<stop offset="1" stop-color="#cb9988"/></linearGradient>' +
    '<pattern id="skin-grain" width="19" height="23" patternUnits="userSpaceOnUse">' +
    '<g fill="#744e3d" opacity=".09"><ellipse cx="3" cy="5" rx=".45" ry=".6"/>' +
    '<ellipse cx="12" cy="14" rx=".5" ry=".7"/><ellipse cx="17" cy="3" rx=".35" ry=".6"/>' +
    '<ellipse cx="5" cy="20" rx=".4" ry=".5"/></g>' +
    '<path d="M2 9l2 .4m8-5 2 .2m-5 14 1.5 .3" stroke="#fff2d8" stroke-width=".55" opacity=".14"/>' +
    '</pattern>' +
    '<filter id="hand-shadow" x="-.2" y="-.15" width="1.4" height="1.35" color-interpolation-filters="sRGB">' +
    '<feDropShadow dx="3" dy="7" stdDeviation="6" flood-color="#02090d" flood-opacity=".36"/>' +
    '</filter>' +
    `<path id="palm-surface" d="${palm}"/><clipPath id="palm-clip"><use href="#palm-surface"/></clipPath>\n`;
  // Store each animated surface once. Internal use references share it between
  // skin, texture and clipping layers without repeating the recorded timeline.
  for (let finger = 0; finger < fingers.length; finger++) {
    const timeline = timelines[finger], first = fingerPose(finger, timeline[0][1]);
    const value = property => bend => fingerPose(finger, bend)[property];
    const name = fingers[finger];
    yield `<path id="surface-${name}" d="${first.d}">` +
      animate('d', timeline, duration, value('d')) + '</path>' +
      `<path id="knuckle-${name}" d="${first.knuckle}">` +
      animate('d', timeline, duration, value('knuckle')) + '</path>' +
      `<clipPath id="clip-${name}"><use href="#surface-${name}"/></clipPath>` +
      `<linearGradient id="skin-${name}" gradientUnits="userSpaceOnUse" ` +
      `x1="${first.lightX1}" y1="${first.lightY1}" x2="${first.lightX2}" y2="${first.lightY2}">` +
      animate('x1', timeline, duration, value('lightX1')) +
      animate('y1', timeline, duration, value('lightY1')) +
      animate('x2', timeline, duration, value('lightX2')) +
      animate('y2', timeline, duration, value('lightY2')) +
      '<stop stop-color="#9e674f"/><stop offset=".16" stop-color="#cc9675"/>' +
      '<stop offset=".42" stop-color="#edbc98"/><stop offset=".67" stop-color="#dfaa86"/>' +
      '<stop offset="1" stop-color="#ac7459"/></linearGradient>\n';
  }
  yield '</defs>\n' +
    '<rect width="900" height="1000" rx="32" fill="#121b20"/>\n' +
    `<text x="48" y="55" fill="#e8eee9" font-family="sans-serif" font-size="22">Patient ${xml(patientId)}</text>` +
    `<text x="48" y="85" fill="#a8bdb5" font-family="sans-serif" font-size="15">` +
    `${xml(recording.recording_id)} · Left hand</text>\n<g filter="url(#hand-shadow)">`;
  // Dorsal view. Draw the digits before the palm so curled tips can pass behind it.
  for (const finger of [4, 3, 2, 1, 0]) {
    const timeline = timelines[finger], first = fingerPose(finger, timeline[0][1]);
    const value = property => bend => fingerPose(finger, bend)[property];
    const name = fingers[finger];
    const animatedPath = (property, attributes) => `<path ${attributes} d="${first[property]}">` +
      animate('d', timeline, duration, value(property)) + '</path>';
    yield `<g id="finger-${name}">` +
      `<use href="#surface-${name}" fill="url(#skin-${name})"/>` +
      `<use href="#surface-${name}" fill="url(#skin-grain)"/>` +
      `<g clip-path="url(#clip-${name})" stroke-linecap="round" fill="none">` +
      animatedPath('ridge', 'stroke="#ffe1b9" stroke-width="4.5" opacity=".14"') +
      animatedPath('wrinkles', 'stroke="#8b5c48" stroke-width="1" opacity=".31"') + '</g>' +
      `<g opacity="${first.nailOpacity}" stroke-linecap="round" clip-path="url(#clip-${name})">` +
      animate('opacity', timeline, duration, value('nailOpacity')) +
      animatedPath('nail', 'fill="url(#nail)" stroke="#b57e6a" stroke-width="1.1"') +
      animatedPath('lunula', 'fill="#f9e6d2" opacity=".33"') +
      animatedPath('nailEdge', 'fill="none" stroke="#fff1db" stroke-width="1.9" opacity=".85"') +
      animatedPath('nailShine', 'fill="none" stroke="#fff5e8" stroke-width="1.9" opacity=".38"') +
      '</g></g>\n';
  }
  yield '<g id="hand-dorsum"><use href="#palm-surface" fill="url(#palm)"/>' +
    palmDetails() + fingers.map(name =>
      `<use href="#knuckle-${name}" fill="url(#knuckle)"/>`).join('') + '</g></g>\n' +
    `<text x="48" y="954" fill="#a8bdb5" font-family="sans-serif" font-size="16">` +
    `${sampleCount} readings · ${(duration / 1000).toFixed(3)} s · Recorded speed</text>\n</svg>`;
}

import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const chains = [[1, 2, 3, 4], [6, 7, 8, 9], [11, 12, 13, 14],
  [16, 17, 18, 19], [21, 22, 23, 24]];
const angles = [[0.24, 0.73, 0.67], [0.97, 1.30, 0.64], [0.97, 1.30, 0.64],
  [0.97, 1.30, 0.64], [0.97, 1.30, 0.64]];
const widths = [7.8, 6.1, 6.5, 6.0, 4.8];
const add = (a, b) => a.map((value, index) => value + b[index]);
const sub = (a, b) => a.map((value, index) => value - b[index]);
const mul = (a, value) => a.map(component => component * value);
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = value => mul(value, 1 / Math.max(0.0001, Math.hypot(...value)));
const clamp = value => Math.max(0, Math.min(1, value));
const mix = (a, b, amount) => add(mul(a, 1 - amount), mul(b, amount));

function rotation(axis, radians) {
  const sin = Math.sin(radians / 2);
  return [...mul(axis, sin), Math.cos(radians / 2)];
}
function combine(a, b) {
  return [...add(add(mul(b.slice(0, 3), a[3]), mul(a.slice(0, 3), b[3])),
    cross(a, b)), a[3] * b[3] - dot(a.slice(0, 3), b.slice(0, 3))];
}
function rotate(q, point) {
  const twice = mul(cross(q, point), 2);
  return add(add(point, mul(twice, q[3])), cross(q, twice));
}
const identity = () => ({ q: [0, 0, 0, 1], translation: [0, 0, 0] });
const apply = (bone, point) => add(rotate(bone.q, point), bone.translation);
function around(bone, pivot, local) {
  const q = combine(bone.q, local);
  return { q, translation: sub(apply(bone, pivot), rotate(q, pivot)) };
}

let loaded;
async function loadMesh() {
  if (loaded) return loaded;
  loaded = (async () => {
    const bytes = readFileSync(new URL('../assets/hand/right.glb', import.meta.url));
    if (bytes.length < 28 || bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2) {
      throw new Error('Invalid bundled hand mesh');
    }
    const jsonSize = bytes.readUInt32LE(12);
    const doc = JSON.parse(bytes.subarray(20, 20 + jsonSize).toString('utf8'));
    const binary = 28 + jsonSize;
    const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
    const accessor = index => {
      const description = doc.accessors[index];
      const view = doc.bufferViews[description.bufferView];
      const width = { 5121: 1, 5123: 2, 5126: 4 }[description.componentType];
      const size = components[description.type];
      if (!width || !size) throw new Error('Unsupported bundled hand mesh attribute');
      const base = binary + (view.byteOffset ?? 0) + (description.byteOffset ?? 0);
      return Array.from({ length: description.count }, (_, i) => Array.from({ length: size }, (_, j) => {
        const offset = base + i * (view.byteStride ?? width * size) + j * width;
        return description.componentType === 5126 ? bytes.readFloatLE(offset) :
          description.componentType === 5123 ? bytes.readUInt16LE(offset) : bytes.readUInt8(offset);
      }));
    };
    const rest = doc.skins[0].joints.map(index => doc.nodes[index].translation);
    const down = unit(sub(rest[0], rest[11]));
    const spread = sub(rest[21], rest[6]);
    const right = unit(sub(spread, mul(down, dot(spread, down))));
    const dorsal = cross(down, right);
    const align = value => {
      const point = sub(value, rest[0]);
      return [dot(point, right) * 1000, dot(point, down) * 1000, dot(point, dorsal) * 1000];
    };
    const fitNormal = value => unit([dot(value, right), dot(value, down), dot(value, dorsal)]);
    const mesh = doc.meshes[0].primitives[0];
    const attributes = mesh.attributes;
    const positions = accessor(attributes.POSITION);
    const normals = accessor(attributes.NORMAL);
    const coordinates = accessor(attributes.TEXCOORD_0);
    const joints = accessor(attributes.JOINTS_0);
    const weights = accessor(attributes.WEIGHTS_0);
    const rawIndices = accessor(mesh.indices).flat();
    const fingerForBone = Array(25).fill(-1);
    chains.forEach((chain, finger) => chain.forEach(bone => { fingerForBone[bone] = finger; }));
    const vertices = positions.map((position, index) => {
      const influences = [];
      let finger = -1, largest = 0;
      for (let i = 0; i < 4; i++) {
        const weight = weights[index][i];
        if (weight <= 0) continue;
        const bone = joints[index][i];
        influences.push({ bone, weight });
        const candidate = fingerForBone[bone];
        if (candidate >= 0) {
          const total = influences.reduce((sum, influence) =>
            sum + (fingerForBone[influence.bone] === candidate ? influence.weight : 0), 0);
          if (total >= 0.5 && total > largest) { finger = candidate; largest = total; }
        }
      }
      return {
        position: align(position), normal: fitNormal(normals[index]),
        uv: [coordinates[index][0] * 4096, coordinates[index][1] * 4096],
        influences, finger, nail: 0,
      };
    });
    const nailAmount = (point, normal, finger) => {
      const chain = chains[finger], distal = jointsPosition[chain[2]];
      const length = sub(jointsPosition[chain[3]], distal);
      const forward = unit(length), sideways = unit([-forward[1], forward[0], 0]);
      const local = sub(point, distal);
      const along = dot(local, forward) / Math.hypot(...length);
      const footprint = ((along - 0.60) / 0.53) ** 4 + (dot(local, sideways) / widths[finger]) ** 4;
      const bed = clamp((1.13 - footprint) / 0.55);
      const facing = clamp((dot(normal, cross(forward, sideways)) - 0.28) / 0.35);
      return bed * facing;
    };
    const jointsPosition = rest.map(align);
    for (const vertex of vertices) {
      if (vertex.finger >= 0) vertex.nail = nailAmount(vertex.position, vertex.normal, vertex.finger);
    }
    const faces = [];
    for (let index = 0; index < rawIndices.length; index += 3) {
      const a = rawIndices[index], b = rawIndices[index + 1], c = rawIndices[index + 2];
      faces.push([a, b, c]);
    }
    const edges = new Map();
    const midpoint = (a, b) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (edges.has(key)) return edges.get(key);
      const first = vertices[a], second = vertices[b], edge = sub(second.position, first.position);
      const position = add(mul(add(first.position, second.position), 0.5), mul(sub(
        mul(second.normal, dot(edge, second.normal)), mul(first.normal, dot(edge, first.normal))), 0.125));
      const influenceWeights = new Map();
      for (const vertex of [first, second]) for (const influence of vertex.influences) {
        influenceWeights.set(influence.bone, (influenceWeights.get(influence.bone) ?? 0) + influence.weight * 0.5);
      }
      const finger = first.finger >= 0 ? first.finger : second.finger;
      const vertex = { position, normal: unit(add(first.normal, second.normal)),
        uv: mul(add(first.uv, second.uv), 0.5),
        influences: [...influenceWeights].map(([bone, weight]) => ({ bone, weight })), finger, nail: 0 };
      if (finger >= 0) vertex.nail = nailAmount(position, vertex.normal, finger);
      const index = vertices.length;
      vertices.push(vertex); edges.set(key, index); return index;
    };
    const refined = [];
    for (const [a, b, c] of faces) {
      const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
      refined.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    const textureFile = readFileSync(new URL('../assets/hand/skin_detail_4k.png', import.meta.url));
    const textureImage = sharp(textureFile).ensureAlpha().raw();
    const { data: texture, info } = await textureImage.toBuffer({ resolveWithObject: true });
    if (info.width !== 4096 || info.height !== 4096 || info.channels !== 4) {
      throw new Error('Invalid bundled hand texture');
    }
    const perspective = point => mul(point.slice(0, 2), 620 / (620 - point[2]));
    const view = point => {
      const x = point[0] * 0.99277 - point[2] * 0.12;
      const z = point[2] * 0.99277 + point[0] * 0.12;
      return [-x, point[1] * 0.99393 + z * 0.11, -point[1] * 0.11 + z * 0.99393];
    };
    const projected = vertices.map(vertex => perspective(view(vertex.position)));
    const bounds = [0, 1].map(axis => [Math.min(...projected.map(point => point[axis])),
      Math.max(...projected.map(point => point[axis]))]);
    const wristEnd = Math.max(...vertices.map(vertex => vertex.position[1]));
    return { vertices, faces: refined, texture, textureWidth: info.width, textureHeight: info.height,
      joints: jointsPosition,
      center: [(bounds[0][0] + bounds[0][1]) / 2, (bounds[1][0] + bounds[1][1]) / 2],
      restWidth: bounds[0][1] - bounds[0][0], restHeight: bounds[1][1] - bounds[1][0], wristEnd };
  })();
  return loaded;
}

const poseCache = chains.map(() => new Map());
function fingerBones(mesh, finger, bend) {
  const quantized = Math.round(clamp(bend / 90) * 360) / 4;
  const cache = poseCache[finger];
  if (cache.has(quantized)) return cache.get(quantized);
  const flex = quantized / 90, chain = chains[finger];
  let pose = identity();
  const bones = [];
  for (let joint = 0; joint < 3; joint++) {
    const pivot = mesh.joints[chain[joint]];
    const toward = sub(mesh.joints[chain[joint + 1]], pivot);
    let local = rotation(unit([-toward[1], toward[0], 0]), flex * angles[finger][joint]);
    if (finger === 0 && joint === 0) {
      local = combine(rotation([0, 0, 1], flex * 0.75), local);
    }
    pose = around(pose, pivot, local);
    bones.push(pose);
  }
  bones.push(pose);
  cache.set(quantized, bones);
  return bones;
}

const light = [-0.39, -0.46, 0.795];
const halfway = [-0.205, -0.242, 0.948];
function shade(normal, vertex) {
  const lambert = clamp(dot(normal, light));
  const amount = 0.24 + lambert * 0.76;
  const material = [0x9c, 0x89, 0x80].map(channel => channel + (0xff - channel) * amount);
  const sheen = Math.pow(clamp(dot(normal, halfway)), 19);
  const highlight = (0.10 + vertex.nail * 0.12) * sheen;
  const fade = clamp((vertex.wristEnd - vertex.position[1]) / 11);
  return [...material.map(channel => channel + (255 - channel) * highlight), fade * 255];
}

function screenScene(mesh, bends, width, height) {
  const scale = Math.min(width / (mesh.restWidth + 44), height / (mesh.restHeight + 31));
  const origin = [width / 2, height / 2];
  const bones = Array.from({ length: 25 }, identity);
  for (let finger = 0; finger < chains.length; finger++) {
    const posed = fingerBones(mesh, finger, bends[finger]);
    chains[finger].forEach((bone, joint) => { bones[bone] = posed[joint]; });
  }
  const vertices = mesh.vertices.map(vertex => {
    let point = [0, 0, 0], normal = [0, 0, 0];
    for (const influence of vertex.influences) {
      const bone = bones[influence.bone];
      point = add(point, mul(apply(bone, vertex.position), influence.weight));
      normal = add(normal, mul(rotate(bone.q, vertex.normal), influence.weight));
    }
    const viewed = (() => {
      const x = point[0] * 0.99277 - point[2] * 0.12;
      const z = point[2] * 0.99277 + point[0] * 0.12;
      return [-x, point[1] * 0.99393 + z * 0.11, -point[1] * 0.11 + z * 0.99393];
    })();
    const perspective = 620 / (620 - viewed[2]);
    const projected = [origin[0] + (viewed[0] * perspective - mesh.center[0]) * scale,
      origin[1] + (viewed[1] * perspective - mesh.center[1]) * scale];
    const viewedNormal = (() => {
      const source = unit(normal);
      const x = source[0] * 0.99277 - source[2] * 0.12;
      const z = source[2] * 0.99277 + source[0] * 0.12;
      return [-x, source[1] * 0.99393 + z * 0.11, -source[1] * 0.11 + z * 0.99393];
    })();
    return { point: projected, depth: viewed[2], normal: viewedNormal, uv: vertex.uv,
      color: shade(viewedNormal, { ...vertex, wristEnd: mesh.wristEnd }) };
  });
  const faces = [];
  for (const face of mesh.faces) {
    const a = vertices[face[0]].point, b = vertices[face[1]].point, c = vertices[face[2]].point;
    const side = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (side > 0.001) faces.push(face);
  }
  faces.sort((a, b) => vertices[a[0]].depth + vertices[a[1]].depth + vertices[a[2]].depth -
    vertices[b[0]].depth - vertices[b[1]].depth - vertices[b[2]].depth);
  return { vertices, faces };
}

function rasterize(mesh, bends, width, height) {
  const scene = screenScene(mesh, bends, width, height);
  const pixels = Buffer.alloc(width * height * 4);
  for (const face of scene.faces) {
    const first = scene.vertices[face[0]], second = scene.vertices[face[1]], third = scene.vertices[face[2]];
    const a = first.point, b = second.point, c = third.point;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (area <= 0.001) continue;
    const inverseArea = 1 / area;
    const minX = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5));
    const maxX = Math.min(width - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
    const minY = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5));
    const maxY = Math.min(height - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    if (maxX < minX || maxY < minY) continue;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) * inverseArea;
        const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) * inverseArea;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const u = first.uv[0] * w0 + second.uv[0] * w1 + third.uv[0] * w2 - 0.5;
        const v = first.uv[1] * w0 + second.uv[1] * w1 + third.uv[1] * w2 - 0.5;
        const tx = Math.max(0, Math.min(mesh.textureWidth - 1, u));
        const ty = Math.max(0, Math.min(mesh.textureHeight - 1, v));
        const tx0 = Math.floor(tx), ty0 = Math.floor(ty);
        const tx1 = Math.min(mesh.textureWidth - 1, tx0 + 1);
        const ty1 = Math.min(mesh.textureHeight - 1, ty0 + 1);
        const fx = tx - tx0, fy = ty - ty0;
        const top = (ty0 * mesh.textureWidth + tx0) * 4;
        const topRight = (ty0 * mesh.textureWidth + tx1) * 4;
        const bottom = (ty1 * mesh.textureWidth + tx0) * 4;
        const bottomRight = (ty1 * mesh.textureWidth + tx1) * 4;
        const redTop = mesh.texture[top] * (1 - fx) + mesh.texture[topRight] * fx;
        const redBottom = mesh.texture[bottom] * (1 - fx) + mesh.texture[bottomRight] * fx;
        const greenTop = mesh.texture[top + 1] * (1 - fx) + mesh.texture[topRight + 1] * fx;
        const greenBottom = mesh.texture[bottom + 1] * (1 - fx) + mesh.texture[bottomRight + 1] * fx;
        const blueTop = mesh.texture[top + 2] * (1 - fx) + mesh.texture[topRight + 2] * fx;
        const blueBottom = mesh.texture[bottom + 2] * (1 - fx) + mesh.texture[bottomRight + 2] * fx;
        const alphaTop = mesh.texture[top + 3] * (1 - fx) + mesh.texture[topRight + 3] * fx;
        const alphaBottom = mesh.texture[bottom + 3] * (1 - fx) + mesh.texture[bottomRight + 3] * fx;
        const textureRed = redTop * (1 - fy) + redBottom * fy;
        const textureGreen = greenTop * (1 - fy) + greenBottom * fy;
        const textureBlue = blueTop * (1 - fy) + blueBottom * fy;
        const textureAlpha = alphaTop * (1 - fy) + alphaBottom * fy;
        const colorRed = first.color[0] * w0 + second.color[0] * w1 + third.color[0] * w2;
        const colorGreen = first.color[1] * w0 + second.color[1] * w1 + third.color[1] * w2;
        const colorBlue = first.color[2] * w0 + second.color[2] * w1 + third.color[2] * w2;
        const alpha = textureAlpha / 255 *
          (first.color[3] * w0 + second.color[3] * w1 + third.color[3] * w2) / 255;
        if (alpha <= 0) continue;
        const offset = (y * width + x) * 4;
        const remaining = 1 - alpha;
        const outAlpha = alpha * 255 + pixels[offset + 3] * remaining;
        pixels[offset] = Math.min(255, Math.round(textureRed * colorRed / 255 * alpha + pixels[offset] * remaining));
        pixels[offset + 1] = Math.min(255, Math.round(textureGreen * colorGreen / 255 * alpha + pixels[offset + 1] * remaining));
        pixels[offset + 2] = Math.min(255, Math.round(textureBlue * colorBlue / 255 * alpha + pixels[offset + 2] * remaining));
        pixels[offset + 3] = Math.min(255, Math.round(outAlpha));
      }
    }
  }
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const alpha = pixels[offset + 3];
    if (alpha > 0 && alpha < 255) {
      pixels[offset] = Math.min(255, Math.round(pixels[offset] * 255 / alpha));
      pixels[offset + 1] = Math.min(255, Math.round(pixels[offset + 1] * 255 / alpha));
      pixels[offset + 2] = Math.min(255, Math.round(pixels[offset + 2] * 255 / alpha));
    }
  }
  return pixels;
}

export async function renderHandFrame(bends, { width = 450, height = 398 } = {}) {
  if (!Array.isArray(bends) || bends.length !== 5 || bends.some(value =>
    typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 90)) {
    throw new Error('Invalid hand animation pose');
  }
  return rasterize(await loadMesh(), bends, width, height);
}

export async function encodeHandAnimation(poses, delays, { width = 450, height = 398 } = {}) {
  if (poses.length === 0 || poses.length !== delays.length) throw new Error('Invalid hand animation frames');
  const mesh = await loadMesh();
  const stack = Buffer.allocUnsafe(width * height * 4 * poses.length);
  for (let frame = 0; frame < poses.length; frame++) {
    rasterize(mesh, poses[frame], width, height).copy(stack, frame * width * height * 4);
  }
  const webpDelays = poses.length === 1 ? [1000] :
    delays.map(value => Math.min(65535, Math.max(1, Math.round(value))));
  return sharp(stack, { raw: { width, height: height * poses.length, channels: 4, pageHeight: height } })
    .webp({ quality: 70, effort: 4, loop: 0, delay: webpDelays })
    .toBuffer();
}

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import meshUrl from '../../assets/hand/right.glb?url';
import textureUrl from '../../assets/hand/skin_detail_4k.png?url';

const chains = [[1, 2, 3, 4], [6, 7, 8, 9], [11, 12, 13, 14], [16, 17, 18, 19], [21, 22, 23, 24]];
const angles = [[0.24, 0.73, 0.67], ...Array(4).fill([0.97, 1.30, 0.64])];
const v = values => new THREE.Vector3(...values);

async function handGeometry(signal) {
  const response = await fetch(meshUrl, { signal });
  if (!response.ok) throw new Error('Hand mesh unavailable');
  const buffer = await response.arrayBuffer(), view = new DataView(buffer);
  const jsonSize = view.getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonSize)));
  const binary = 28 + jsonSize;
  const accessor = index => {
    const attr = doc.accessors[index], source = doc.bufferViews[attr.bufferView];
    const count = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[attr.type];
    const bytes = { 5121: 1, 5123: 2, 5126: 4 }[attr.componentType];
    return Array.from({ length: attr.count }, (_, i) => Array.from({ length: count }, (_, j) => {
      const at = binary + (source.byteOffset || 0) + (attr.byteOffset || 0) + i * (source.byteStride || bytes * count) + j * bytes;
      return bytes === 4 ? view.getFloat32(at, true) : bytes === 2 ? view.getUint16(at, true) : view.getUint8(at);
    }));
  };
  const rest = doc.skins[0].joints.map(index => v(doc.nodes[index].translation));
  const down = rest[0].clone().sub(rest[11]).normalize();
  const spread = rest[21].clone().sub(rest[6]);
  const right = spread.clone().addScaledVector(down, -spread.dot(down)).normalize();
  const dorsal = down.clone().cross(right);
  const align = (point, normal = false) => {
    const p = v(point); if (!normal) p.sub(rest[0]);
    return new THREE.Vector3(p.dot(right), p.dot(down), p.dot(dorsal)).multiplyScalar(normal ? 1 : 1000);
  };
  const primitive = doc.meshes[0].primitives[0], attrs = primitive.attributes;
  const positions = accessor(attrs.POSITION).map(p => align(p));
  const normals = accessor(attrs.NORMAL).map(p => align(p, true));
  const weights = accessor(attrs.WEIGHTS_0), joints = accessor(attrs.JOINTS_0);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions.flatMap(p => p.toArray()), 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals.flatMap(p => p.toArray()), 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(accessor(attrs.TEXCOORD_0).flat(), 2));
  geometry.setIndex(accessor(primitive.indices).flat());
  return { geometry, positions, normals, weights, joints, pivots: rest.map(p => align(p.toArray())) };
}

export default function HandView({ data, selected, onSelect, t }) {
  const host = useRef(null), latest = useRef({ data, selected, onSelect });
  latest.current = { data, selected, onSelect };
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = host.current, abort = new AbortController();
    let renderer, mesh, texture, frame, resize, disposed = false;
    const cleanups = [];
    async function setup() {
      try {
        renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.setClearColor(0, 0); element.appendChild(renderer.domElement);
        renderer.domElement.setAttribute('aria-hidden', 'true');
        const source = await handGeometry(abort.signal);
        if (disposed) { source.geometry.dispose(); return; }
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(28, 1, 1, 2000);
        texture = new THREE.TextureLoader().load(textureUrl);
        texture.flipY = false; texture.colorSpace = THREE.SRGBColorSpace;
        const material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.68, metalness: 0, side: THREE.DoubleSide });
        mesh = new THREE.Mesh(source.geometry, material); mesh.frustumCulled = false; scene.add(mesh);
        scene.add(new THREE.HemisphereLight(0xfff4e9, 0x655b50, 2.3));
        const key = new THREE.DirectionalLight(0xfff6ed, 2.4); key.position.set(-130, 200, 400); scene.add(key);
        const fill = new THREE.DirectionalLight(0xc6ded5, 0.7); fill.position.set(160, 40, 120); scene.add(fill);
        const display = p => {
          const x = p.x * 0.99277 - p.z * 0.12, z = p.z * 0.99277 + p.x * 0.12;
          return p.set(-x, -(p.y * 0.99393 + z * 0.11), p.y * -0.11 + z * 0.99393);
        };
        const box = new THREE.Box3().setFromPoints(source.positions.map(p => display(p.clone())));
        const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
        camera.position.set(center.x, center.y, 620); camera.lookAt(center.x, center.y, 0);
        resize = new ResizeObserver(() => {
          const { width, height } = element.getBoundingClientRect();
          if (!width || !height) return;
          renderer.setSize(width, height); camera.aspect = width / height;
          camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(size.y + 30, (size.x + 44) / camera.aspect) / 1240));
          camera.updateProjectionMatrix();
        }); resize.observe(element);
        const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
        const select = event => {
          const rect = element.getBoundingClientRect();
          pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
          ray.setFromCamera(pointer, camera);
          const hit = ray.intersectObject(mesh)[0];
          if (!hit) return;
          const index = hit.face.a; let best = -1, amount = 0;
          chains.forEach((chain, finger) => {
            const weight = source.weights[index].reduce((sum, w, j) => sum + (chain.includes(source.joints[index][j]) ? w : 0), 0);
            if (weight > amount) { best = finger; amount = weight; }
          });
          if (best >= 0) latest.current.onSelect(best);
        };
        element.addEventListener('click', select); cleanups.push(() => element.removeEventListener('click', select));
        const bends = [0, 0, 0, 0, 0], reduced = matchMedia('(prefers-reduced-motion: reduce)');
        let last = performance.now();
        const draw = now => {
          if (disposed) return;
          const dt = Math.min(now - last, 100); last = now;
          const target = latest.current.data?.fingers || [0, 0, 0, 0, 0];
          const poses = Array.from({ length: source.pivots.length }, () => ({ q: new THREE.Quaternion(), translation: new THREE.Vector3() }));
          chains.forEach((chain, finger) => {
            bends[finger] += (target[finger] - bends[finger]) * (reduced.matches ? 1 : 1 - Math.exp(-dt / 65));
            let q = new THREE.Quaternion(), translation = new THREE.Vector3();
            for (let joint = 0; joint < 3; joint++) {
              const pivot = source.pivots[chain[joint]];
              const toward = source.pivots[chain[joint + 1]].clone().sub(pivot);
              const axis = new THREE.Vector3(-toward.y, toward.x, 0).normalize();
              let rotation = new THREE.Quaternion().setFromAxisAngle(axis, bends[finger] / 90 * angles[finger][joint]);
              if (!finger && !joint) rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), bends[finger] / 90 * 0.75));
              const next = q.clone().multiply(rotation);
              translation = pivot.clone().applyQuaternion(q).add(translation).sub(pivot.clone().applyQuaternion(next));
              q = next; poses[chain[joint]] = { q, translation };
            }
            poses[chain[3]] = { q, translation };
          });
          const position = source.geometry.attributes.position, normal = source.geometry.attributes.normal;
          const p = new THREE.Vector3(), n = new THREE.Vector3(), temp = new THREE.Vector3();
          source.positions.forEach((rest, i) => {
            p.set(0, 0, 0); n.set(0, 0, 0);
            source.weights[i].forEach((weight, j) => {
              if (!weight) return; const pose = poses[source.joints[i][j]];
              p.addScaledVector(temp.copy(rest).applyQuaternion(pose.q).add(pose.translation), weight);
              n.addScaledVector(temp.copy(source.normals[i]).applyQuaternion(pose.q), weight);
            });
            display(p); display(n); n.normalize();
            position.setXYZ(i, p.x, p.y, p.z); normal.setXYZ(i, n.x, n.y, n.z);
          });
          position.needsUpdate = true; normal.needsUpdate = true;
          renderer.render(scene, camera); frame = requestAnimationFrame(draw);
        }; frame = requestAnimationFrame(draw);
      } catch (reason) { if (!disposed && reason.name !== 'AbortError') setFailed(true); }
    }
    void setup();
    return () => {
      disposed = true; abort.abort(); cancelAnimationFrame(frame); resize?.disconnect(); cleanups.forEach(fn => fn());
      mesh?.geometry.dispose(); mesh?.material.dispose(); texture?.dispose(); renderer?.dispose();
      renderer?.domElement.remove();
    };
  }, []);
  return <div className={`hand-stage ${data ? 'has-signal' : ''}`} role="img" aria-label={t(data ? 'handLiveHint' : 'handNoSignal')}>
    <div className="hand-orbit orbit-one" /><div className="hand-orbit orbit-two" />
    <div className="hand-canvas" ref={host} />
    {failed && <p className="hand-fallback">{t('handUnavailable')}</p>}
    <span className="hand-axis">L / 01</span><span className="hand-caption">{t('leftHand')} <span>· {data ? t('liveSignal') : t('noSignal')}</span></span>
  </div>;
}

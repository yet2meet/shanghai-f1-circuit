import * as THREE from 'three';
import { V, canvasTex, floodlit, makePath, std } from '../engine/util.js';

const mix = THREE.MathUtils.lerp;

// Spatial index of line segments. Interpolation preserves the shared height
// and width at way junctions and can distinguish the two decks by elevation.
export function indexPath(points, closed = false, padding = 32) {
  const cell = 32, cells = new Map();
  const key = (i, j) => i + 65536 * j;
  const at = (n) => Math.floor(n / cell);
  for (let i = 0; i < points.length - Number(!closed); i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (!a || !b) continue;
    const dx = b.x - a.x, dz = b.z - a.z;
    const length2 = dx * dx + dz * dz;
    if (!length2) continue;
    const segment = { i, a, b, dx, dz, length2, length: Math.sqrt(length2) };
    for (let j = at(Math.min(a.z, b.z) - padding); j <= at(Math.max(a.z, b.z) + padding); j++) {
      for (let k = at(Math.min(a.x, b.x) - padding); k <= at(Math.max(a.x, b.x) + padding); k++) {
        const id = key(k, j);
        if (!cells.has(id)) cells.set(id, []);
        cells.get(id).push(segment);
      }
    }
  }
  return (x, z, y, omit = () => false) => {
    let best = Infinity, hit;
    for (const s of cells.get(key(at(x), at(z))) ?? []) {
      if (omit(s.i)) continue;
      const t = THREE.MathUtils.clamp(((x - s.a.x) * s.dx + (z - s.a.z) * s.dz) / s.length2, 0, 1);
      const rx = x - (s.a.x + t * s.dx), rz = z - (s.a.z + t * s.dz), height = mix(s.a.y, s.b.y, t);
      const d = rx * rx + rz * rz + (y === undefined ? 0 : (y - height) ** 2);
      if (d < best) {
        best = d;
        hit = { i: s.i, t, height, d: Math.hypot(rx, rz), side: (rx * s.dz - rz * s.dx) / s.length };
      }
    }
    return hit;
  };
}

export function contains(p, x, n) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [ax, an] = p[i], [bx, bn] = p[j];
    if ((an > n) !== (bn > n) && x < ((bx - ax) * (n - an)) / (bn - an) + ax) inside = !inside;
  }
  return inside;
}

export function bounds(p) {
  return p.reduce(
    ([x0, n0, x1, n1], [x, n]) => [Math.min(x, x0), Math.min(n, n0), Math.max(x, x1), Math.max(n, n1)],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
}

export function polygonIndex(items) {
  const cell = 64, bins = new Map(), key = (i, j) => i + 65536 * j;
  for (const item of items) {
    const [x0, n0, x1, n1] = bounds(item.p);
    for (let j = Math.floor(n0 / cell); j <= Math.floor(n1 / cell); j++) {
      for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) {
        const k = key(i, j);
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k).push(item);
      }
    }
  }
  return (x, n) => (bins.get(key(Math.floor(x / cell), Math.floor(n / cell))) ?? []).find((item) => contains(item.p, x, n));
}

export function sampleLine(points, step) {
  const samples = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, an] = points[i], [bx, bn] = points[i + 1];
    const count = Math.ceil(Math.hypot(bx - ax, bn - an) / step);
    for (let j = 0; j < count; j++) {
      const x = mix(ax, bx, j / count), n = mix(an, bn, j / count);
      samples.push(V(x, n));
    }
  }
  const [x, n] = points.at(-1);
  samples.push(V(x, n));
  return samples;
}

export function buildPitPath(points, step = 1.7) {
  return makePath(sampleLine(points, step));
}

let startCheckerTex = null;
let gridSlotTex = null;
let controlCheckerTex = null;

function trackBasis(track, k, lateral, y) {
  const N = track.N;
  const P = track.pts[k], nor = track.nor[k], tan = track.tan[k];
  const previous = track.pts[(k + N - 1) % N], next = track.pts[(k + 1) % N];
  const slope = next.clone().sub(previous).normalize();
  const normal = slope.y ? slope.clone().cross(nor).normalize() : new THREE.Vector3(0, 1, 0);
  if (normal.y < 0) normal.negate();
  return new THREE.Matrix4()
    .makeBasis(nor, normal, slope.y ? slope : tan)
    .setPosition(P.x + nor.x * lateral, P.y + y, P.z + nor.z * lateral);
}

/** 统一生成赛道起终点黑白格控制线（兼容平面与山地高程赛道）。 */
export function buildControlLine(scene, track, index, name = 'control-line') {
  controlCheckerTex ??= canvasTex(128, 16, (g, w, h) => {
    for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) {
      g.fillStyle = (x + y) % 2 ? '#e9e7dd' : '#252726';
      g.fillRect((x * w) / 16, (y * h) / 2, w / 16, h / 2);
    }
  });
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(track.widthAt(index) * 2 - 0.86, 0.76).rotateX(-Math.PI / 2),
    std('#ffffff', { map: controlCheckerTex, depthWrite: false }, 0.8),
  );
  line.name = name;
  line.applyMatrix4(trackBasis(track, index, 0, 0.214));
  line.renderOrder = -0.95;
  scene.add(line);
  return line;
}

/** 统一生成 F1 起终点线与 22 车位发车格（共用缓存纹理，避免多赛道重复生成）。 */
export function buildStartGrid(scene, track, turns, frac = 0.28, { startTurn = 19, slots: slotCount = 22, startIndex } = {}) {
  const N = track.N, mPer = track.total / N, hw = track.hw;
  const idx = (n) => { const [, x, y] = turns.find((t) => t[0] === n); return track.nearest(x, -y); };
  const iL = startIndex ?? (() => {
    const a = idx(startTurn), b = idx(1);
    return (a + Math.round(((b - a + N) % N) * frac)) % N;
  })();

  startCheckerTex ??= (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 32;
    const g = c.getContext('2d');
    for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) {
      g.fillStyle = (i + j) % 2 ? '#111' : '#f5f5f5';
      g.fillRect((i * 128) / 16, (j * 32) / 4, 128 / 16, 32 / 4);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  })();
  gridSlotTex ??= (() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 160;
    const g = c.getContext('2d');
    g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.strokeRect(5, 5, 54, 150);
    g.fillStyle = '#ffffff'; g.fillRect(5, 160 * 0.82, 54, 6);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  })();

  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(2 * (track.widthAt?.(iL) ?? hw) - 0.9, 1.2).rotateX(-Math.PI / 2),
    floodlit(new THREE.MeshStandardMaterial({ map: startCheckerTex, roughness: 0.6, transparent: true, depthWrite: false }), 0.9),
  );
  line.applyMatrix4(trackBasis(track, iL, 0, 0.215));
  line.renderOrder = -0.9;
  scene.add(line);

  const slots = [];
  for (let k = 0; k < slotCount; k++) {
    const at = (iL - Math.round((8 + 8 * k) / mPer) + N) % N;
    if (Math.abs(track.curv[at]) > 0.004) continue;
    slots.push(trackBasis(track, at, (k % 2 === 0 ? 1 : -1) * 2.6, 0.212));
  }
  const gm = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(2.4, 6).rotateX(-Math.PI / 2),
    floodlit(new THREE.MeshStandardMaterial({ map: gridSlotTex, roughness: 0.6, transparent: true, depthWrite: false }), 0.9),
    slots.length,
  );
  slots.forEach((m, i) => gm.setMatrixAt(i, m));
  gm.renderOrder = -0.9;
  gm.frustumCulled = false;
  scene.add(gm);
  return { index: iL, slots: slots.length };
}

/** 统一生成小地图起跑红线 SVG 片段。 */
export function startLineSvg(track, index, pad = 1) {
  const p = track.pts[index], nor = track.nor[index], w = track.widthAt(index) + pad;
  return `<line class="mm-start" x1="${p.x - nor.x * w}" y1="${p.z - nor.z * w}" x2="${p.x + nor.x * w}" y2="${p.z + nor.z * w}"/>`;
}

/** 根据看台边界收缩左侧砂石缓冲区与护墙，防止贴近赛道的看台穿模。 */
export function fitRunoffToStands(track, polygons, { wallGap = 3.0, margin = 0.8, maxReach = 32, wrap = true } = {}) {
  const cross = (a, b) => a.x * b.z - a.z * b.x;
  const limits = [];
  for (const poly of polygons) {
    if (!poly?.length) continue;
    const points = poly.map(([x, n]) => V(x, n));
    track.pts.forEach((point, i) => {
      const normal = track.nor[i];
      for (let j = 0; j < points.length; j++) {
        const delta = points[j].clone().sub(point);
        const edge = points[(j + 1) % points.length].clone().sub(points[j]);
        const angle = cross(normal, edge);
        if (Math.abs(angle) < 1e-8) continue;
        const u = cross(delta, normal) / angle;
        const reach = cross(delta, edge) / angle;
        if (u < 0 || u > 1 || reach <= 0 || reach > maxReach) continue;
        limits.push({ distance: track.dist[i], width: reach - track.widthAt(i) - wallGap - margin });
      }
    });
  }
  track.gwL.forEach((width, i) => {
    for (const limit of limits) {
      const d = Math.abs(track.dist[i] - limit.distance);
      const dist = wrap ? Math.min(d, track.total - d) : d;
      width = Math.min(width, Math.max(0, limit.width + 0.28 * dist));
    }
    track.gwL[i] = width;
  });
}

/** 取消跨路幅 UV 对颜色的影响，统一走世界坐标细节纹理。 */
export function plainAsphalt(color = '#383c3d') {
  return (material) => {
    material.map?.dispose();
    material.map = null;
    material.color.set(color);
  };
}

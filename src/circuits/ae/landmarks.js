import * as THREE from 'three';
import { lampMat, night, std, V } from '../../engine/util.js';
import { footprint, meshBatch, sign } from '../../kits/mesh-kit.js';

export const HOTEL_BRIDGE = { west: [319, 27], east: [374, 25], bottom: 10.4 };

const WING_HEIGHTS = [43, 46];

function glassQuads(batch, material, uvs, positions) {
  if (!positions.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  batch.add(material, geometry);
}

function appendQuad(points, uvs, a, b, c, d) {
  points.push(...a, ...b, ...c, ...a, ...c, ...d);
  uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
}

function addHotelWings(batch, map, mats) {
  const { stone, pearl, bead, window, pool } = mats;
  for (const [i, ring] of map.hotel.entries()) {
    const top = WING_HEIGHTS[i];
    const center = ring.reduce(([x, n], p) => [x + p[0] / ring.length, n + p[1] / ring.length], [0, 0]);
    const outline = (x, n, shift = 0) => ring.map(([a, b]) =>
      [center[0] + (a - center[0]) * x, center[1] + (b - center[1]) * n + shift]);
    const grade = i ? -3.4 : -0.04;
    batch.add(stone, footprint(outline(1.043, 1.046), grade, 1.18 - grade));
    const floorY = [1.18, 5.2, ...Array.from({ length: 11 }, (_, f) => 5.2 + (f + 1) * (top - 5.2) / 11)];
    for (let floor = 0; floor < floorY.length - 1; floor++) {
      const bottom = floorY[floor], high = floorY[floor + 1];
      const step = (Math.max(0, floor - 1) / 10) ** 1.25;
      const longSide = 1.018 - 0.21 * step;
      const shortSide = 1.012 - 0.38 * step;
      const fx = i ? shortSide : longSide, fn = i ? 1.018 - 0.30 * step : shortSide;
      const shift = i ? 14.5 * step : 0;
      const layer = outline(fx, fn, shift);
      const rim = outline(fx + 0.022, fn + 0.032, shift);
      batch.add(pearl, footprint(rim, high - 0.45, 0.45));
      if (floor === 0) batch.add(pearl, footprint(rim, bottom, 0.29));
      const panes = [[], [], []], uvs = [[], [], []];
      for (let j = 0; j < layer.length; j++) {
        const a = V(...layer[j]), b = V(...layer[(j + 1) % layer.length]);
        const count = Math.ceil(a.distanceTo(b) / (floor ? 2.7 : 2.15));
        for (let bay = 0; bay < count; bay++) {
          const start = a.clone().lerp(b, bay / count).setY(bottom + 0.028);
          const end = a.clone().lerp(b, (bay + 1) / count).setY(bottom + 0.028);
          const style = (j * 7 + bay + floor * 11) % 9;
          const k = style === 0 ? 2 : style === 2 || style === 6 ? 1 : 0;
          appendQuad(panes[k], uvs[k], start, end, end.clone().setY(high - 0.43), start.clone().setY(high - 0.43));
          batch.beam(bead, start, start.clone().setY(high - 0.42), floor ? 0.064 : 0.10);
        }
      }
      for (let k = 0; k < panes.length; k++) glassQuads(batch, window[k], uvs[k], panes[k]);
    }
    batch.add(stone, footprint(outline(i ? 0.63 : 0.77, i ? 0.714 : 0.63, i ? 14.5 : 0), top, 0.16));
    const [x, n] = i ? [379, 53] : [257, 13];
    batch.box(pearl, x, top + 0.23, -n, i ? 7.4 : 19.8, 0.25, i ? 19.3 : 7.8);
    batch.box(pool, x, top + 0.37, -n, i ? 5.9 : 18.2, 0.04, i ? 17.9 : 6.5);
    for (let j = -3; j <= 3; j++) {
      const cx = x + (i ? 5.1 : j * 2.6), z = -n + (i ? j * 2.6 : 5.1);
      batch.box(pearl, cx, top + 0.32, z, i ? 1.8 : 0.62, 0.24, i ? 0.62 : 1.8);
    }
  }

  // Porte-cochère at the waterside base of the long wing.
  const canopyProfile = new THREE.CatmullRomCurve3([
    V(228, -1), V(244, -11), V(251, -19), V(267, -21), V(278, -17), V(270, -10), V(247, -4),
  ], true, 'centripetal');
  const canopy = canopyProfile.getPoints(42).slice(0, -1).map(p => [p.x, -p.z]);
  batch.add(pearl, footprint(canopy, 5.15, 0.59));
  const soffit = canopy.map(([x, n]) => [256 + (x - 256) * 0.95, -12 + (n + 12) * 0.88]);
  batch.add(stone, footprint(soffit, 5.02, 0.18));
  for (const [x, n] of [[242, -10.5], [250, -14], [264, -17], [273, -15]]) {
    batch.add(pearl, new THREE.CylinderGeometry(0.20, 0.24, 5.10, 12).translate(x, 2.55, -n));
  }
  for (let x = 242; x <= 268; x += 4.4) batch.box(mats.lamp, x, 4.99, 13.1, 1.32, 0.08, 0.18);
}

function addHotelLink(group, mats) {
  const { west, east, bottom } = HOTEL_BRIDGE;
  const a = V(...west), b = V(...east);
  const bridge = new THREE.Group();
  bridge.name = 'ae-hotel-link';
  bridge.position.copy(a).lerp(b, 0.5);
  bridge.rotation.y = Math.atan2(a.z - b.z, b.x - a.x);
  const batch = meshBatch(bridge);
  const length = a.distanceTo(b);
  const section = (s, band) => {
    const angle = band * Math.PI / 16;
    const bulge = 0.78 + 0.22 * Math.sin(Math.PI * s) ** 0.55;
    const height = 2.75 * bulge;
    return new THREE.Vector3(length * (s - 0.5), bottom + height * (1 + Math.sin(angle)), 5.95 * bulge * Math.cos(angle));
  };
  const count = 26;
  const skin = [[], []], texcoords = [[], []];
  for (let i = 0; i < count; i++) for (let j = 0; j < 32; j++) {
    const glass = Math.abs(Math.sin((j + 0.5) * Math.PI / 16)) < 0.57 && i >= 2 && i < count - 2;
    const k = Number(glass);
    const [p, q, r, s] = [section(i / count, j), section((i + 1) / count, j),
      section((i + 1) / count, j + 1), section(i / count, j + 1)];
    appendQuad(skin[k], texcoords[k], p, q, r, s);
    if (glass) batch.beam(mats.bead, p, s, 0.072);
    if (j === 3 || j === 13 || j === 19 || j === 29) batch.beam(mats.pearl, p, q, 0.095);
  }
  glassQuads(batch, mats.pearl, texcoords[0], skin[0]);
  glassQuads(batch, mats.window[0], texcoords[1], skin[1]);
  for (const z of [-2.4, 2.4]) for (let x = -length / 2 + 4; x < length / 2 - 3; x += 3.0) {
    batch.box(mats.lamp, x, bottom + 0.38, z, 1.32, 0.06, 0.085);
  }
  const w = sign('W  ABU DHABI', 8.5, 1.15, '#314658');
  w.position.set(0, bottom + 2.64, 5.98);
  bridge.add(w);
  batch.flush();
  group.add(bridge);
}

function addHotelShell(group, track, mats) {
  const shell = new THREE.Group();
  shell.name = 'ae-hotel-grid-shell';
  const batch = meshBatch(shell, { castShadow: false });
  const axis = new THREE.CatmullRomCurve3([
    V(191, 7, 35), V(208, 14, 47), V(241, 17, 52), V(277, 18, 53), V(312, 22, 47),
    V(344, 28, 35), V(371, 36, 48), V(380, 55, 54), V(376, 81, 53), V(370, 104, 40),
  ], false, 'centripetal');
  const coats = Array.from({ length: 14 }, () => ({
    material: std('#d0e0ed', { emissive: '#6676ff', emissiveIntensity: 0, roughness: 0.31, metalness: 0.33,
      side: THREE.DoubleSide, transparent: true, opacity: 0.77, depthWrite: false }, 0.23),
    points: [], uvs: [],
  }));
  const station = (u, v) => {
    const p = axis.getPointAt(u);
    const dir = axis.getTangentAt(u);
    const cross = new THREE.Vector3(dir.z, 0, -dir.x).normalize();
    const ends = Math.min(1, 1.6 * Math.sin(u * Math.PI)) ** 0.55;
    const bridgeWaist = Math.exp(-((p.x - 344) ** 2 / 410 + (p.z + 27) ** 2 / 260));
    const width = (1.2 + 22.1 * ends) * (1 - 0.54 * bridgeWaist);
    const angle = v * Math.PI;
    const skirt = 17 + 6 * ends - 14 * bridgeWaist;
    p.y -= (skirt + 3.0 * Math.cos(angle) * Math.cos(u * Math.PI * 2)) * (1 - Math.sin(angle)) ** 1.32;
    return p.addScaledVector(cross, Math.cos(angle) * width);
  };
  const count = 156, bands = 68;
  const samples = Array.from({ length: count + 1 }, (_, i) =>
    Array.from({ length: bands + 1 }, (_, j) => station(i / count, j / bands)));
  const wire = [];
  for (let i = 1; i < count; i++) for (let j = 1; j < bands; j++) {
    if ((i + j) % 2 !== 0) continue;
    const [a, b, c, d] = [samples[i - 1][j], samples[i][j - 1], samples[i + 1][j], samples[i][j + 1]];
    const midpoint = samples[i][j];
    const corners = [a, b, c, d].map((point, k) => {
      const p = point.clone().lerp(midpoint, 0.11);
      const swivel = (k - 1.5) * ((i * 17 + j * 5) % 7 - 3) * 0.009;
      return p.setY(p.y + swivel);
    });
    const colorIndex = Math.floor(i / count * coats.length + (j - bands / 2) * 0.013);
    const band = coats[THREE.MathUtils.clamp(colorIndex, 0, coats.length - 1)];
    appendQuad(band.points, band.uvs, ...corners);
    wire.push(...a, ...b, ...b, ...c, ...c, ...d, ...d, ...a);
    if (i % 8 === 0 && j % 6 === 0) {
      batch.beam(mats.pearl, a, c, 0.102);
      batch.beam(mats.pearl, b, d, 0.102);
      batch.box(mats.lamp, midpoint.x, midpoint.y - 0.085, midpoint.z, 0.145, 0.12, 0.145);
    }
  }
  const support = meshBatch(group);
  for (const j of [0, bands]) {
    for (let i = 1; i <= count; i++) support.beam(mats.pearl, samples[i - 1][j], samples[i][j], 0.27);
    for (const i of [18, 39, 60, 118, 137]) {
      const a = samples[i - 4][j], b = samples[i + 4][j];
      const base = a.clone().lerp(b, 0.5);
      const station = track.nearest(base.x, base.z);
      const normal = track.nor[station];
      const offset = base.clone().sub(track.pts[station]).dot(normal);
      if (track.distTo(base.x, base.z, 2) < 28) {
        const margin = track.widthAt(station) + 4.3 + (offset > 0 ? track.gwL[station] : track.gwR[station]);
        if (Math.abs(offset) < margin) base.addScaledVector(normal, Math.sign(offset || 1) * (margin - Math.abs(offset)));
      }
      base.y = base.x > 360 ? -3.4 : 0.0;
      support.beam(mats.pearl, base, a, 0.49);
      support.beam(mats.pearl, base, b, 0.49);
      support.add(mats.stone, new THREE.CylinderGeometry(0.54, 0.84, 0.46, 12).translate(base.x, base.y + 0.22, base.z));
    }
  }
  support.flush();
  for (const { material, uvs, points } of coats) glassQuads(batch, material, uvs, points);
  const lattice = new THREE.BufferGeometry();
  lattice.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
  const wireMat = new THREE.LineBasicMaterial({ color: '#b7cbd8', transparent: true, opacity: 0.81 });
  shell.add(new THREE.LineSegments(lattice, wireMat));
  batch.flush();
  group.add(shell);
  const dayWire = new THREE.Color('#b7cbd8'), nightWire = new THREE.Color('#7b9de0');
  let phase = 0;
  return dt => {
    phase += dt * 0.42;
    wireMat.color.lerpColors(dayWire, nightWire, night.value);
    for (let i = 0; i < coats.length; i++) {
      const band = i / coats.length;
      const { material } = coats[i];
      const pulse = 0.5 + 0.5 * Math.sin(phase * 2.1 - band * 8.5);
      material.emissive.setHSL(0.55 + 0.24 * (0.5 + 0.5 * Math.sin(phase + band * 5.2)), 0.87, 0.39);
      material.emissiveIntensity = night.value * (0.29 + 1.14 * pulse);
    }
  };
}

function addHotel(scene, map, track) {
  const group = new THREE.Group();
  group.name = 'ae-w-hotel';
  const batch = meshBatch(group);
  const mats = {
    stone: std('#c5c8c7', { roughness: 0.59, side: THREE.DoubleSide }, 0.34),
    pearl: std('#e0e6e8', { metalness: 0.25, roughness: 0.34, side: THREE.DoubleSide }, 0.41),
    bead: std('#60778c', { metalness: 0.36, roughness: 0.27 }, 0.33),
    window: [['#55798f', '#b7d7ff', 0.21], ['#748b96', '#ffd3a9', 0.44], ['#3d6178', '#96c0ee', 0.14]]
      .map(([color, emission, glow]) => lampMat(color, emission, glow, { side: THREE.DoubleSide, metalness: 0.42 })),
    lamp: lampMat('#efefdc', '#fff2d2', 1.08),
    pool: lampMat('#3b9aac', '#63d2eb', 0.54, { roughness: 0.17 }),
  };
  addHotelWings(batch, map, mats);
  addHotelLink(group, mats);
  const update = addHotelShell(group, track, mats);
  batch.flush();
  scene.add(group);
  return update;
}
function addShamsTower(scene, [x, n]) {
  const group = new THREE.Group();
  group.name = 'ae-shams-tower';
  group.position.copy(V(x, n));
  const mass = meshBatch(group);
  const pale = std('#f2efe6', { roughness: 0.5 }, 0.44);
  const infill = ['#d5d5cc', '#c2c7c5', '#e7e6dc'].map(color => std(color, { side: THREE.DoubleSide }, 0.31));
  const trim = std('#303d48', { metalness: 0.32 }, 0.34);
  const glass = [lampMat('#30465a', '#b2cffc', 0.21, { side: THREE.DoubleSide }),
    lampMat('#4c6475', '#f2c990', 0.33, { side: THREE.DoubleSide })];
  const fixtures = lampMat('#f9f6e7', '#e9dcba', 1.75);
  const sides = 30;
  const ringPoint = (r, y, i) => new THREE.Vector3(r * Math.cos(i * 2 * Math.PI / sides), y, r * Math.sin(i * 2 * Math.PI / sides));
  const drum = (mat, y0, y1, r0, r1 = r0) =>
    mass.add(mat, new THREE.CylinderGeometry(r1, r0, y1 - y0, sides).translate(0, (y0 + y1) / 2, 0));
  const facet = (mat, ...points) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(p => [...p]), 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
    geo.computeVertexNormals();
    mass.add(mat, geo);
  };
  drum(trim, -0.04, 0.25, 13.4);
  drum(pale, 0.25, 3.45, 11.0, 8.9);
  const ribs = [[3.3, 8.9], [8.6, 7.2], [14.3, 6.5], [20.3, 6.4], [26.1, 6.8], [32.3, 8.0],
    [38.4, 10.4], [42.4, 13.6], [45.1, 15.3]];
  for (let row = 0; row < ribs.length - 1; row++) {
    const [y0, r0] = ribs[row], [y1, r1] = ribs[row + 1];
    for (let i = 0; i < sides; i++) {
      const a = ringPoint(r0, y0, i + (row % 2) * 0.5), b = ringPoint(r0, y0, i + 1 + (row % 2) * 0.5);
      const c = ringPoint(r1, y1, i + 1 + ((row + 1) % 2) * 0.5), d = ringPoint(r1, y1, i + ((row + 1) % 2) * 0.5);
      const [first, second] = row % 2 ? [a, c] : [b, d];
      if (row % 2) {
        facet(infill[(i + row) % 3], a, b, c);
        facet(infill[(i + row + 1) % 3], a, c, d);
      } else {
        facet(infill[(i + row) % 3], a, b, d);
        facet(infill[(i + row + 1) % 3], b, c, d);
      }
      mass.beam(pale, a, b, 0.19);
      mass.beam(pale, a, d, 0.18);
      mass.beam(pale, first, second, 0.18);
    }
  }
  drum(trim, 44.95, 46.6, 15.4, 15.9);
  for (const [y0, y1, r0, r1] of [[46.6, 50.0, 15.9, 16.35], [50.38, 53.28, 16.35, 15.8]]) {
    for (let i = 0; i < sides; i++) {
      const a = ringPoint(r0, y0, i), b = ringPoint(r0, y0, i + 1);
      const c = ringPoint(r1, y1, i + 1), d = ringPoint(r1, y1, i);
      const mat = glass[i % 5 === 0 ? 1 : 0];
      facet(mat, a, b, c);
      facet(mat, a, c, d);
      mass.beam(trim, a, d, 0.15);
      mass.beam(trim, a.clone().lerp(b, 0.5), d.clone().lerp(c, 0.5), 0.09);
    }
  }
  drum(trim, 50.0, 50.38, 16.40);
  drum(trim, 53.2, 54.05, 15.95, 15.55);
  drum(pale, 54.03, 54.50, 15.55, 14.8);
  drum(trim, 54.49, 55.32, 11.3, 10.6);
  mass.box(trim, 2.1, 1.53, 10.25, 6.0, 2.6, 1.33);
  for (let i = 0; i < 4; i++) mass.box(glass[i % 2], -0.08 + i * 1.44, 1.39, 10.97, 1.32, 2.24, 0.12);
  mass.box(pale, 2.1, 3.1, 10.8, 7.7, 0.28, 3.0);
  mass.box(fixtures, 2.1, 2.94, 11.0, 5.8, 0.06, 0.16);
  for (let i = 0; i < sides; i += 3) {
    const p = ringPoint(12.5, 0.30, i);
    mass.box(fixtures, p.x, p.y, p.z, 0.33, 0.12, 0.29);
  }
  drum(pale, 55.3, 60, 0.085, 0.04);
  for (const [color, fx, fy, w, h] of [
    ['#c92b38', 0.46, 58.8, 0.88, 1.65], ['#1d814c', 2.13, 59.35, 2.46, 0.55],
    ['#f4eee5', 2.13, 58.8, 2.46, 0.55], ['#232b31', 2.13, 58.25, 2.46, 0.55],
  ]) mass.box(std(color, {}, 0.33), fx, fy, 0, w, h, 0.034);
  const signboard = sign('SHAMS TOWER', 6.35, 0.63, '#303d48');
  signboard.position.set(2.1, 3.08, 12.32);
  group.add(signboard);
  mass.flush();
  scene.add(group);
}

export function buildYasLandmarks(scene, map, track) {
  const update = addHotel(scene, map, track);
  addShamsTower(scene, map.tower);
  return { update, camBuildings: map.hotel.map((p, i) => ({ p: p.flat(), h: WING_HEIGHTS[i], m: 0 })),
    landmarks: [
      { name: 'W 酒店网壳', nameEn: 'W Abu Dhabi Grid Shell', at: [342.4, 26, 39], targetY: 3.1, view: [0, -0.2, 51] },
      { name: '亚斯游艇码头', nameEn: 'Yas Marina', at: [469, -76, 6], targetY: 1, view: [130, 102, -145] },
      { name: '太阳塔', nameEn: 'Shams Tower', at: [...map.tower, 59], targetY: 29,
        view: [62, 11, 96], labelOffset: -43 },
    ],
  };
}

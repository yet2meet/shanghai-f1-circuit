import * as THREE from 'three';
import { ensureCCW } from './geo-kit.js';
import { contains } from './circuit-kit.js';
import { canvasTex, lampMat, std, V } from '../engine/util.js';
import { footprint, meshBatch, sign } from './mesh-kit.js';

/** Extruded building prism with per-meter wall UVs, outward normals, and optional flat roof cap. */
export function buildBuildingVolume(poly, yBot, yTop, tileU = 10.4, tileV = 9.6, cap = true, uShift = 0) {
  if (yTop - yBot < 0.08) return null;
  const ccw = ensureCCW(poly);
  const pos = [];
  const uvs = [];
  const idx = [];
  let uAcc = uShift * tileU;

  for (let i = 0; i < ccw.length; i++) {
    const [ax, an] = ccw[i];
    const [bx, bn] = ccw[(i + 1) % ccw.length];
    const len = Math.hypot(bx - ax, bn - an);
    if (len < 1e-4) continue;
    const u0 = uAcc / tileU;
    uAcc += len;
    const u1 = uAcc / tileU;
    const v1 = Math.max(0.18, (yTop - yBot) / tileV);
    const base = pos.length / 3;
    pos.push(
      ax, yBot, -an,
      bx, yBot, -bn,
      bx, yTop, -bn,
      ax, yTop, -an,
    );
    uvs.push(u0, 0, u1, 0, u1, v1, u0, v1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  if (cap) {
    const contour = ccw.map(([x, n]) => new THREE.Vector2(x, n));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    if (tris.length) {
      const roofBase = pos.length / 3;
      for (const [x, n] of ccw) {
        pos.push(x, yTop, -n);
        uvs.push(x / tileU, n / tileU);
      }
      for (const [a, b, c] of tris) idx.push(roofBase + a, roofBase + b, roofBase + c);
    }
  }

  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const centroid = (pts) => pts.reduce((a, p) => a.addScaledVector(p, 1 / pts.length), new THREE.Vector3());

/** 共用场馆建筑体量生成（墙体、门窗、女儿墙、天棚与门牌标志）。 */
export function buildFootprints(scene, buildings, heightAt, {
  name = 'venue-buildings',
  features = {},
  entranceId = null,
  entranceTitle = '',
  canopyIds = null,
  detailed = false,
  separateIds = new Set(),
} = {}) {
  const root = new THREE.Group();
  root.name = name;
  scene.add(root);
  const sharedBatch = meshBatch(root);
  const concrete = std('#d1d2ce', {}, 0.19);
  const walls = {
    hall: std('#abb1b4', {}, 0.19), hotel: std('#ddd4c6', {}, 0.18), office: concrete, tower: concrete,
    shop: std('#bbbcb4', {}, 0.20),
  };
  const roof = std('#7e858c', { metalness: 0.18, roughness: 0.57 }, 0.15);
  const coping = std('#e1e2df', { roughness: 0.58 }, 0.24);
  const frame = std('#535f67', { metalness: 0.28, roughness: 0.48 }, 0.24);
  const windowMat = std('#6c8797', { roughness: 0.21, metalness: 0.34, envMapIntensity: 1.2 }, 0.23);
  const warmGlass = detailed ? lampMat('#6f8d9f', '#ffd6ac', 0.27) : windowMat;
  const blueGlass = detailed ? lampMat('#45677c', '#b9d9ff', 0.18) : windowMat;
  const serviceDoor = detailed ? std('#596b71', {}, 0.24) : windowMat;
  const joint = std('#b0b3b4', {}, 0.2);
  const doorMap = canvasTex(32, 96, (g, w, h) => {
    g.fillStyle = '#6b757b'; g.fillRect(0, 0, w, h);
    for (let i = 3; i < h; i += 4) { g.fillStyle = '#91989b'; g.fillRect(0, i, w, 1); }
  });
  const shutter = std('#ffffff', { map: doorMap, metalness: 0.18 }, 0.22);
  const models = [];
  for (const b of buildings) {
    const separate = separateIds.has(b.id);
    const building = separate ? new THREE.Group() : root;
    if (separate) {
      building.name = `${name}-${b.id}`;
      root.add(building);
    }
    const batch = separate ? meshBatch(building) : sharedBatch;
    const points = b.p.map((p) => V(...p)), center = centroid(points);
    const floor = heightAt(center.x, center.z), elevations = points.map((p) => heightAt(p.x, p.z));
    const low = Math.min(...elevations) - 0.18;
    const use = features[b.id] ?? { type: b.kind === 'house' ? 'hotel' : b.name ? 'shop' : 'office' };
    const service = detailed && (use.type === 'hall' || ['garage', 'industrial', 'service', 'warehouse', 'shed'].includes(b.kind));
    const glazed = detailed && Boolean(use.glazed);
    const entrance = entranceId != null && b.id === entranceId;
    const height = use.type === 'tower' ? Math.max(b.h, 7.2) : b.h;
    const top = Math.max(low + 1.1, floor + height);
    const canopy = Boolean(b.roof || entrance || canopyIds?.has(b.id));
    const eaves = canopy ? (entrance ? floor + 4.2 : Math.max(floor + 2.6, top - 0.4)) : top;
    const edges = points.map((a, i) => {
      const next = points[(i + 1) % points.length], delta = next.clone().sub(a);
      const length = delta.length(), axis = delta.normalize();
      const out = new THREE.Vector3(-axis.z, 0, axis.x);
      if (out.dot(a.clone().lerp(next, 0.5).sub(center)) < 0) out.negate();
      return { a, axis, out, length };
    });
    const front = edges.reduce((a, e) => (e.length > a.length ? e : a));
    const boxOn = (edge, material, u, y, w, h, d, offset = 0) => {
      const p = edge.a.clone().addScaledVector(edge.axis, u).addScaledVector(edge.out, offset);
      batch.add(material, new THREE.BoxGeometry(w, h, d)
        .rotateY(Math.atan2(-edge.axis.z, edge.axis.x)).translate(p.x, y, p.z));
    };
    if (!canopy) batch.add(walls[use.type], footprint(b.p, low, top - low - 0.22));
    batch.add(entrance ? coping : roof, footprint(b.p, eaves - 0.22, entrance ? 0.65 : detailed ? 0.22 : 0.25));

    for (const edge of edges) {
      if (edge.length < 2.8) continue;
      boxOn(edge, coping, edge.length / 2, eaves - 0.16, edge.length + 0.22, 0.25, 0.20, 0.07);
      if (canopy) {
        const count = Math.max(1, Math.floor(edge.length / 6));
        for (let j = 0; j < count; j++) {
          const u = (j + 0.5) * edge.length / count;
          const at = edge.a.clone().addScaledVector(edge.axis, u);
          const base = heightAt(at.x, at.z) - 0.12;
          const h = Math.max(0.25, eaves - base);
          boxOn(edge, frame, u, base + h / 2, entrance ? 0.36 : 0.22, h, entrance ? 0.36 : 0.22);
        }
        continue;
      }
      boxOn(edge, joint, edge.length * 0.5, Math.min(top - 0.4, floor + 0.45), edge.length, 0.38, 0.14, 0.07);
      if (detailed) {
        boxOn(edge, joint, edge.length / 2, top + 0.22, edge.length, 0.44, 0.22, -0.11);
        boxOn(edge, coping, edge.length / 2, top + 0.45, edge.length + 0.08, 0.09, 0.31, -0.11);
      }
      const levels = Math.max(1, (detailed && b.levels) || Math.round(height / (service ? 4.8 : 3.4)));
      const levelHeight = height / levels;
      const panels = Math.max(1, Math.floor(edge.length / (glazed ? 2.7 : service ? 5.8 : use.type === 'hotel' ? 3.8 : 4.3)));
      const width = edge.length / panels;
      if (detailed && !service) for (let level = 1; level < levels; level++) {
        boxOn(edge, coping, edge.length / 2, floor + level * levelHeight, edge.length, 0.17, glazed ? 0.30 : 0.22, 0.10);
      }
      for (let j = 0; j < panels; j++) {
        const u = (j + 0.5) * width;
        const entry = edge === front && (j === Math.floor(panels / 2) || (service && j % 3 === 1));
        const glass = detailed ? (j % 4 === 1 ? blueGlass : warmGlass) : windowMat;
        for (let level = 0; level < levels; level++) {
          if (!level && entry) {
            const doorWidth = Math.min(width * 0.76, 3.25), doorH = Math.min(levelHeight * 0.76, 2.72);
            const p = edge.a.clone().addScaledVector(edge.axis, u);
            const threshold = Math.max(low, heightAt(p.x, p.z) - 0.03);
            if (threshold + doorH > top - 0.35) continue;
            boxOn(edge, frame, u, threshold + doorH / 2, doorWidth + 0.16, doorH + 0.13, 0.15, 0.084);
            boxOn(edge, service || use.type === 'hall' ? shutter : glass, u, threshold + doorH / 2, doorWidth, doorH, 0.06, 0.165);
            const awning = detailed && !service ? Math.min(2.2, doorWidth * 0.76) : 0.84;
            boxOn(edge, coping, u, threshold + doorH + 0.19, doorWidth + 0.42, 0.16, awning, awning * 0.43);
            if (detailed) {
              boxOn(edge, joint, u, threshold + 0.06, doorWidth + 0.52, 0.13, 0.95, 0.43);
              if (!service) boxOn(edge, frame, u, threshold + doorH / 2, 0.085, doorH, 0.085, 0.192);
            }
            continue;
          }
          if (service && !level && j % 2 === 0) {
            boxOn(edge, serviceDoor, u, floor + Math.min(1.12, levelHeight * 0.28), Math.min(1.15, width * 0.48), Math.min(2.2, levelHeight * 0.54), 0.12, 0.08);
          }
          const y = floor + (level + (service ? 0.76 : 0.55)) * levelHeight;
          const h = Math.min(glazed ? 2.85 : service ? 0.85 : 1.6, levelHeight * (glazed ? 0.83 : 0.58));
          const pane = Math.min(width * (glazed || use.type === 'tower' ? 0.94 : 0.67), 5.2);
          boxOn(edge, frame, u, y, pane + 0.12, h + 0.12, 0.109, 0.08);
          boxOn(edge, glass, u, y, pane, h, 0.056, 0.146);
          if (pane > 2.2) boxOn(edge, frame, u, y, 0.060, h, 0.055, 0.181);
          boxOn(edge, coping, u, y - h / 2 - 0.06, pane + 0.22, 0.09, 0.22, 0.104);
        }
      }
    }
    const title = entrance ? entranceTitle : use.name;
    if (title) {
      const p = front.a.clone().addScaledVector(front.axis, front.length / 2).addScaledVector(front.out, entrance ? 0.23 : 0.21);
      const width = Math.min(front.length - 0.7, entrance ? 14 : title.length * 0.55);
      const board = sign(title, width, entrance ? 1.0 : 0.82, '#36434b');
      board.position.copy(p).setY(entrance ? eaves : top - 0.65);
      board.rotation.y = Math.atan2(front.out.x, front.out.z);
      building.add(board);
    }
    if (detailed && !canopy && !separate && (height >= 10 || use.roofEquipment)) {
      const test = (x, z, w, d) => [-w / 2, w / 2].every(dx =>
        [-d / 2, d / 2].every(dz => contains(b.p, x + dx, -(z + dz))));
      const onRoof = center.clone().lerp(front.a, 0.22);
      for (const dx of [-2.7, 2.7]) {
        const x = onRoof.x + dx, { z } = onRoof;
        if (!test(x, z, 4.3, 2.65)) continue;
        batch.box(joint, x, top + 0.46, z, 4.1, 0.92, 2.5);
        batch.box(coping, x, top + 0.96, z, 4.3, 0.09, 2.65);
        for (let slat = -4; slat <= 4; slat++) {
          batch.box(frame, x + slat * 0.36, top + 0.54, z + 1.254, 0.23, 0.43, 0.024);
        }
      }
    }
    if (separate) batch.flush();
    models.push({ h: canopy ? eaves + 0.45 : top, m: canopy ? eaves - 0.22 : 0, p: b.p.flat() });
  }
  sharedBatch.flush();
  return models;
}

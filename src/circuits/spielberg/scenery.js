// 2026 F1 Austrian Grand Prix (Red Bull Ring, Spielberg) terrain-integrated scenery:
// Austrian-flag T1/T9/T10 asphalt runoffs, 15 OSM gravel traps, 4 underpass tunnels with ramp portals,
// Driving Center dynamic tracks, waters, helipad, Landhotel Schönberghof, 475 slope-grounded buildings,
// Gates A–F portals, and shadow-free InstancedMesh Styrian conifer/mixed woodland.
import * as THREE from 'three';
import clipping from 'polygon-clipping';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { asGround } from '../../osm.js';
import { drawFacadeGrid } from '../../facade-shader.js';
import { groundDetail } from '../../textures.js';
import { canvasTex, floodlit, lampMat, nightEmissives, ribbon, rng, std, V } from '../../util.js';
import { meshBatch, sign } from '../../mesh-kit.js';
import { bounds, contains, indexPath, polygonIndex, sampleLine } from '../../circuit-kit.js';
import { groundAt } from './terrain.js';
import standLayout from './stand-layout.json';

export const ACTIVE_GATES = [
  { id: 'A', name: 'Gate A · Main Entrance (Start-Ziel / Paddock)', nameZh: 'A 号门 · 主入口（Start-Ziel / 围场）', p: [209.33, -366.82], zone: 'yellow', stands: ['SZ', 'PAD'] },
  { id: 'B', name: 'Gate B · Start-Ziel / Steiermark', nameZh: 'B 号门 · Start-Ziel / Steiermark', p: [-80.06, -394.17], zone: 'blue', stands: ['SZ', 'ST', 'RB'] },
  { id: 'C', name: 'Gate C · Red Bull Grandstand', nameZh: 'C 号门 · Red Bull 看台', p: [-361.05, -318.76], zone: 'blue', stands: ['RB'] },
  { id: 'D', name: 'Gate D · T3 / Schönberg / Green Zone', nameZh: 'D 号门 · T3 / Schönberg / 绿区', p: [-609.04, 489.10], zone: 'green', stands: ['T3', 'SB', 'GA'] },
  { id: 'E', name: 'Gate E · Nord / Mitte / T8 / Green Zone', nameZh: 'E 号门 · Nord / Mitte / T8 / 绿区', p: [221.10, 427.02], zone: 'yellow', stands: ['SB', 'GA', 'NO', 'MI', 'T8'] },
  { id: 'F', name: 'Gate F · T9 / T10', nameZh: 'F 号门 · T9 / T10', p: [669.40, -41.43], zone: 'yellow', stands: ['T9', 'T10'] },
];

const CIRCUIT_TUNNEL_IDS = new Set([118320673, 118196515, 380480377, 380480405]);

const GATE_COLORS = {
  yellow: '#d4a228',
  blue: '#2f6db0',
  green: '#3a8764',
};

const smoothstep = (a, b, x) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a || 1), 0, 1);
  return t * t * (3 - 2 * t);
};

function toPairs(p) {
  if (!p?.length) return [];
  if (typeof p[0] === 'number') {
    const out = [];
    for (let i = 0; i + 1 < p.length; i += 2) out.push([p[i], p[i + 1]]);
    return out;
  }
  return p;
}

function distToSegSq(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  const rx = px - (ax + dx * t);
  const rz = pz - (az + dz * t);
  return rx * rx + rz * rz;
}

function getOsmGroup(scene) {
  let osm = scene.getObjectByName('osm');
  if (!osm) {
    osm = new THREE.Group();
    osm.name = 'osm';
    scene.add(osm);
  }
  return osm;
}

/**
 * Triangulate an [x, n] polygon onto terrain.js's exact grid diagonal (u + v <= 1)
 * using polygon-clipping along boundary cells so flat surfaces hug hills cleanly.
 */
function terrainPolyGeo(ring, yOffset = 0.08, baseStep = 4) {
  if (!ring || ring.length < 3) return null;
  const [x0, n0, x1, n1] = bounds(ring);
  const spanArea = Math.max(1, (x1 - x0) * (n1 - n0));
  const step = Math.max(baseStep, Math.ceil(Math.sqrt(spanArea / 1400)));
  const gxN = Math.max(1, Math.ceil((x1 - x0) / step));
  const gnN = Math.max(1, Math.ceil((n1 - n0) / step));

  const closedRing = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring
    : [...ring, ring[0]];
  const polyClip = [[closedRing]];

  const pos = [];
  const uvs = [];
  const idx = [];
  const pushV = (x, n) => {
    const z = -n;
    const i = pos.length / 3;
    pos.push(x, groundAt(x, z) + yOffset, z);
    uvs.push(x * 0.08, n * 0.08);
    return i;
  };

  for (let ix = 0; ix < gxN; ix++) {
    const ax = x0 + ix * step;
    const bx = Math.min(x1, ax + step);
    if (bx - ax < 0.05) continue;
    for (let in_ = 0; in_ < gnN; in_++) {
      const an = n0 + in_ * step;
      const bn = Math.min(n1, an + step);
      if (bn - an < 0.05) continue;

      const c00 = contains(ring, ax, an);
      const c10 = contains(ring, bx, an);
      const c11 = contains(ring, bx, bn);
      const c01 = contains(ring, ax, bn);

      if (c00 && c10 && c11 && c01) {
        // Interior cell: match terrain.js diagonal (u + v <= 1)
        const i00 = pushV(ax, an);
        const i10 = pushV(bx, an);
        const i11 = pushV(bx, bn);
        const i01 = pushV(ax, bn);
        idx.push(i00, i10, i01, i10, i11, i01);
        continue;
      }

      // Check bounding/center possibility or clip boundary cell
      let clipped;
      try {
        const cellClip = [[[[ax, an], [bx, an], [bx, bn], [ax, bn], [ax, an]]]];
        clipped = clipping.intersection(polyClip, cellClip);
      } catch {
        continue;
      }
      if (!clipped?.length) continue;

      for (const multi of clipped) {
        const outer = multi[0];
        if (!outer || outer.length < 4) continue;
        const contour = outer.slice(0, -1).map(([px, pn]) => new THREE.Vector2(px, pn));
        const holes = multi.slice(1).map((h) => h.slice(0, -1).map(([px, pn]) => new THREE.Vector2(px, pn)));
        const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
        const ptsAll = [...contour];
        for (const h of holes) ptsAll.push(...h);
        const base = pos.length / 3;
        for (const pt of ptsAll) {
          pushV(pt.x, pt.y);
        }
        for (const [a, b, c] of tris) {
          idx.push(base + a, base + b, base + c);
        }
      }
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

/**
 * Austrian flag red-white-red painted asphalt runoffs at Turn 1 (Niki Lauda),
 * Turn 9 (Jochen Rindt), and Turn 10 (Red Bull Mobile).
 */
function buildAustrianFlagRunoffs(osmGroup, track) {
  const flagTex = canvasTex(512, 512, (c, w, h) => {
    const h3 = h / 3;
    c.fillStyle = '#cf1e26';
    c.fillRect(0, 0, w, h3);
    c.fillStyle = '#eceef0';
    c.fillRect(0, h3, w, h3);
    c.fillStyle = '#cf1e26';
    c.fillRect(0, h3 * 2, w, h - h3 * 2);

    // Subtle FIA edge stripe along track edge (bottom v=1)
    c.fillStyle = 'rgba(255,255,255,0.72)';
    c.fillRect(0, h - 8, w, 6);

    // Subtle asphalt grain
    const r = rng(1970);
    for (let i = 0; i < 2400; i++) {
      c.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.04)';
      c.fillRect(r() * w, r() * h, 2, 2);
    }
  });
  flagTex.wrapS = THREE.RepeatWrapping;
  flagTex.wrapT = THREE.ClampToEdgeWrapping;

  const mat = groundDetail(
    floodlit(new THREE.MeshStandardMaterial({
      map: flagTex,
      roughness: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }), 0.42),
    'asphalt',
    { size: 4, k: 0.35, mk: 0.08 },
  );

  // Collect index intervals matching T1, T9, and T10 exterior curves
  const spans = [];
  const addContiguous = (name, maxW, pred) => {
    const idxs = [];
    for (let i = 0; i < track.N; i++) {
      const p = track.pts[i];
      if (pred(p.x, -p.z)) idxs.push(i);
    }
    if (idxs.length >= 6) spans.push({ name, idxs, maxW });
  };

  // T1 Niki Lauda Kurve braking -> apex -> exit
  addContiguous('T1-flag-runoff', 11.5, (x, n) => x >= -190 && x <= -55 && n <= -265);
  // T9 Jochen Rindt Kurve entry -> apex
  addContiguous('T9-flag-runoff', 11.5, (x, n) => x >= 475 && n >= -26 && n <= 92);
  // T10 Red Bull Mobile apex -> exit onto main straight
  addContiguous('T10-flag-runoff', 12.2, (x, n) => x >= 522 && n <= -32 && n >= -190);

  const geos = [];
  for (const sp of spans) {
    // Handle monotonic sub-ranges cleanly via ordered contiguous segment
    const from = sp.idxs[0];
    const to = sp.idxs[sp.idxs.length - 1];
    if (to - from > sp.idxs.length * 1.5) continue; // skip wrap ambiguity if any
    const len = to - from || 1;
    const widthFn = (i) => {
      const u = THREE.MathUtils.clamp((i - from) / len, 0, 1);
      return 1.2 + (sp.maxW - 1.2) * Math.pow(Math.sin(Math.PI * u), 0.55);
    };
    const g = ribbon(track.path, {
      from,
      to,
      uv: 18,
      offB: (i) => track.widthAt(i) + 0.45,
      offA: (i) => track.widthAt(i) + 0.45 + widthFn(i),
      y: 0.15,
      heightAt: (x, z, i) => Math.max(track.pts[i].y, groundAt(x, z)),
    });
    geos.push(g);
  }

  if (geos.length) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = 'spielberg-austrian-flag-runoffs';
    osmGroup.add(asGround(mesh, -1.32));
  }
}

function buildWatersAndParking(osmGroup, map) {
  const waterGeos = [];
  for (const w of map.waters || []) {
    const g = terrainPolyGeo(w.p, 0.08, 4);
    if (g) waterGeos.push(g);
  }
  for (const a of map.areas || []) {
    if (a.kind !== 'water') continue;
    const g = terrainPolyGeo(a.p, 0.08, 4);
    if (g) waterGeos.push(g);
  }
  if (waterGeos.length) {
    const merged = mergeGeometries(waterGeos, false);
    waterGeos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(
      merged,
      floodlit(std('#2d5c6c', { roughness: 0.22, metalness: 0.34, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 0.18),
    );
    mesh.name = 'spielberg-waters';
    osmGroup.add(asGround(mesh, -5.0));
  }

  const parkGeos = [];
  for (const a of map.areas || []) {
    if (a.kind !== 'parking') continue;
    const g = terrainPolyGeo(a.p, 0.11, 6);
    if (g) parkGeos.push(g);
  }
  if (parkGeos.length) {
    const merged = mergeGeometries(parkGeos, false);
    parkGeos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(
      merged,
      groundDetail(floodlit(std('#565b62', { roughness: 0.94, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 0.22), 'asphalt', { size: 4, k: 0.45, mk: 0.14 }),
    );
    mesh.name = 'spielberg-parking';
    osmGroup.add(asGround(mesh, -3.2));
  }
}

/**
 * Analyze the 4 circuit underpasses so portals sit symmetrically just outside
 * the track embankment, approach roads ramp down -3.6 m, and underground road
 * sections under the track are cleanly omitted.
 */
function analyzeTunnels(map, trackIndex) {
  const tunnels = [];
  for (const road of map.roads || []) {
    if (!road.tunnel || !CIRCUIT_TUNNEL_IDS.has(road.id)) continue;
    const pts = sampleLine(road.p, 2.0);
    let bestCross = pts[Math.floor(pts.length / 2)];
    let bestD = Infinity;
    for (const pt of pts) {
      const hit = trackIndex(pt.x, pt.z);
      if (hit && hit.d < bestD) {
        bestD = hit.d;
        bestCross = pt;
      }
    }

    const start = V(road.p[0][0], road.p[0][1]);
    const end = V(road.p[road.p.length - 1][0], road.p[road.p.length - 1][1]);
    const dir = new THREE.Vector3().subVectors(end, start).setY(0).normalize();
    const len = start.distanceTo(end);
    const crossT = new THREE.Vector3().subVectors(bestCross, start).dot(dir);

    // Ensure portals sit >= 18m from track centerline (handling long tunnel way 118196515 cleanly)
    const maxA = crossT - 18.5;
    const minB = crossT + 18.5;
    const tA = Math.min(Math.max(0, maxA), Math.max(0, crossT - 26));
    const tB = Math.max(Math.min(len, minB), Math.min(len, crossT + 26));
    const portalA = start.clone().addScaledVector(dir, tA);
    const portalB = start.clone().addScaledVector(dir, tB);

    tunnels.push({
      id: road.id,
      width: road.w || 5.0,
      cross: bestCross,
      dir,
      portalA,
      portalB,
      portals: [
        { pos: portalA, outDir: dir.clone().negate(), width: road.w || 5.0 },
        { pos: portalB, outDir: dir.clone(), width: road.w || 5.0 },
      ],
    });
  }
  return tunnels;
}

function tunnelRampOffset(x, z, tunnels) {
  let drop = 0;
  for (const t of tunnels) {
    for (const p of t.portals) {
      const dx = x - p.pos.x;
      const dz = z - p.pos.z;
      const along = dx * p.outDir.x + dz * p.outDir.z;
      const perp = Math.abs(dx * -p.outDir.z + dz * p.outDir.x);
      if (perp > p.width + 6) continue;
      if (along >= -4 && along <= 30) {
        const k = 1 - smoothstep(0, 30, Math.max(0, along));
        drop = Math.min(drop, -3.65 * k);
      }
    }
    // Deep under-embankment region between portalA and portalB
    const vAB = new THREE.Vector3().subVectors(t.portalB, t.portalA);
    const span = vAB.length() || 1;
    const proj = ((x - t.portalA.x) * vAB.x + (z - t.portalA.z) * vAB.z) / span;
    const perp = Math.abs((x - t.portalA.x) * -t.dir.z + (z - t.portalA.z) * t.dir.x);
    if (proj > 0.5 && proj < span - 0.5 && perp < t.width + 5) {
      drop = Math.min(drop, -3.65);
    }
  }
  return drop;
}

function insideTunnelCore(x, z, tunnels) {
  for (const t of tunnels) {
    const vAB = new THREE.Vector3().subVectors(t.portalB, t.portalA);
    const span = vAB.length() || 1;
    const proj = ((x - t.portalA.x) * vAB.x + (z - t.portalA.z) * vAB.z) / span;
    const perp = Math.abs((x - t.portalA.x) * -t.dir.z + (z - t.portalA.z) * t.dir.x);
    if (proj > 1.2 && proj < span - 1.2 && perp < t.width + 4.5) return true;
  }
  return false;
}

function terrainDiskGeo(cx, cz, radius, yAt, sides = 8) {
  const pos = [cx, yAt(cx, cz), cz];
  const uv = [0.5, 0.5];
  const idx = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const x = cx + Math.cos(a) * radius;
    const z = cz + Math.sin(a) * radius;
    pos.push(x, yAt(x, z), z);
    uv.push(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
    idx.push(0, i + 1, ((i + 1) % sides) + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function buildSegmentedRibbon(pts, width, yAt, skipAt, opts = {}) {
  const N = pts.length;
  if (N < 2) return null;
  const { offset = 0, dashed = false, endpointDiskRadius = 0, endpointClear = null } = opts;
  const geos = [];
  let start = 0;

  const flushRun = (a, b) => {
    if (b - a < 1) return;
    const sub = pts.slice(a, b + 1);
    const path = {
      pts: sub,
      tan: [],
      nor: [],
      dist: [],
      total: 0,
      closed: false,
      N: sub.length,
    };
    let d = 0;
    for (let i = 0; i < sub.length; i++) {
      const p0 = sub[Math.max(0, i - 1)];
      const p1 = sub[Math.min(sub.length - 1, i + 1)];
      const t = new THREE.Vector3().subVectors(p1, p0).setY(0);
      if (t.lengthSq() < 1e-6) t.set(1, 0, 0);
      else t.normalize();
      path.tan.push(t);
      path.nor.push(new THREE.Vector3(t.z, 0, -t.x));
      if (i > 0) d += sub[i].distanceTo(sub[i - 1]);
      path.dist.push(d);
    }
    path.total = d;
    if (dashed && path.total < 14) return;
    const half = width * 0.5;
    const skip = dashed
      ? (i) => Math.min(path.dist[i], path.total - path.dist[i]) < 4.0 || (path.dist[i] % 10) > 5.0
      : undefined;
    const g = ribbon(path, {
      offA: offset + half,
      offB: offset - half,
      uv: 8,
      y: 0,
      heightAt: (x, z) => yAt(x, z),
      skip,
    });
    if (g.index?.count) geos.push(g);
    else g.dispose();

    if (endpointDiskRadius > 0) {
      for (const endPt of [sub[0], sub[sub.length - 1]]) {
        if (endpointClear && endpointClear(endPt.x, endPt.z)) continue;
        geos.push(terrainDiskGeo(endPt.x, endPt.z, endpointDiskRadius, yAt));
      }
    }
  };

  for (let i = 0; i <= N; i++) {
    const skipped = i === N || skipAt(pts[i].x, pts[i].z);
    if (skipped) {
      if (i - 1 > start) flushRun(start, i - 1);
      start = i + 1;
    }
  }
  if (!geos.length) return null;
  const out = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
  if (geos.length > 1) geos.forEach((g) => g.dispose());
  return out;
}

function buildTunnelPortals(sceneryGroup, tunnels) {
  const concreteMat = floodlit(std('#6b7078', { roughness: 0.88 }), 0.2);
  const darkVoidMat = std('#090b0f', { roughness: 0.96, side: THREE.DoubleSide }, 0.02);
  const stripeMat = floodlit(std('#d8a820', { roughness: 0.7 }), 0.3);
  const lampBarMat = lampMat('#6d4c24', '#ffae52', 1.8);

  const batch = meshBatch(sceneryGroup, { castShadow: true, receiveShadow: true });

  for (const t of tunnels) {
    for (const portal of t.portals) {
      const px = portal.pos.x;
      const pz = portal.pos.z;
      const surfY = groundAt(px, pz);
      const deckY = surfY - 3.65;
      const yaw = Math.atan2(portal.outDir.x, portal.outDir.z);
      const clearW = t.width + 1.4;
      const clearH = 3.2;
      const wallThick = 1.1;
      const pierW = 1.1;
      const totalH = Math.max(4.4, surfY - deckY + 0.8);

      const xform = (geo, lx, ly, lz) => {
        const m = new THREE.Matrix4()
          .makeTranslation(px, deckY, pz)
          .multiply(new THREE.Matrix4().makeRotationY(yaw))
          .multiply(new THREE.Matrix4().makeTranslation(lx, ly, lz));
        return geo.applyMatrix4(m);
      };

      // Left & right headwall piers
      for (const sx of [-1, 1]) {
        batch.add(
          concreteMat,
          xform(new THREE.BoxGeometry(pierW, totalH, wallThick), sx * (clearW * 0.5 + pierW * 0.5), totalH * 0.5 - 0.3, 0),
        );
      }
      // Top concrete lintel & parapet beam
      const topH = Math.max(0.95, totalH - clearH);
      batch.add(
        concreteMat,
        xform(new THREE.BoxGeometry(clearW + pierW * 2, topH, wallThick), 0, clearH + topH * 0.5, 0),
      );
      // Recessed tunnel ceiling / dark void interior extending 5.5m inside embankment
      batch.add(
        darkVoidMat,
        xform(new THREE.BoxGeometry(clearW - 0.1, clearH, 5.5), 0, clearH * 0.5, -2.75),
      );
      // Clearance warning fascia & tunnel portal night beacon strip
      batch.add(
        stripeMat,
        xform(new THREE.BoxGeometry(clearW + 0.4, 0.22, 0.14), 0, clearH - 0.05, wallThick * 0.5 + 0.05),
      );
      batch.add(
        lampBarMat,
        xform(new THREE.BoxGeometry(clearW * 0.68, 0.12, 0.12), 0, clearH - 0.28, wallThick * 0.5 + 0.04),
      );

      // Sloped retaining wing walls flanking 24m depressed approach ramp
      const rx = -portal.outDir.z;
      const rz = portal.outDir.x;
      const segs = 4;
      const rampLen = 24;
      for (const sx of [-1, 1]) {
        const lat = sx * (clearW * 0.5 + 0.45);
        for (let k = 0; k < segs; k++) {
          const d0 = (k / segs) * rampLen;
          const d1 = ((k + 1) / segs) * rampLen;
          const dm = (d0 + d1) * 0.5;
          const wx = px + portal.outDir.x * dm + rx * lat;
          const wz = pz + portal.outDir.z * dm + rz * lat;
          const rampFloor = groundAt(wx, wz) - 3.65 * (1 - smoothstep(0, 30, dm)) - 0.2;
          const wingTop = groundAt(wx, wz) + 0.32;
          const h = Math.max(0.45, wingTop - rampFloor);
          const m = new THREE.Matrix4()
            .makeTranslation(wx, rampFloor + h * 0.5, wz)
            .multiply(new THREE.Matrix4().makeRotationY(yaw));
          batch.add(concreteMat, new THREE.BoxGeometry(0.48, h, rampLen / segs + 0.25).applyMatrix4(m));
        }
      }
    }
  }
  batch.flush();
}

function buildRoadsAndDrivingCenter(osmGroup, sceneryGroup, map, track, trackIndex, pitIndex) {
  const tunnels = analyzeTunnels(map, trackIndex);
  buildTunnelPortals(sceneryGroup, tunnels);

  const trackClearAt = (x, z) => {
    const th = trackIndex(x, z);
    if (th && th.d < track.widthAt(th.i % track.N) + 1.9) return true;
    const ph = pitIndex(x, z);
    if (ph && ph.d < 5.4) return true;
    return insideTunnelCore(x, z, tunnels);
  };

  // Driving Center 19 dynamic handling tracks
  const dcGeos = [];
  const dcEdgeGeos = [];
  for (const dc of map.drivingCenter || []) {
    const pts = sampleLine(dc.p, 2.4);
    if (dc.closed && pts.length > 2) pts.push(pts[0].clone());
    const w = dc.w || 7.0;
    const g = buildSegmentedRibbon(
      pts,
      w,
      (x, z) => groundAt(x, z) + 0.20,
      (x, z) => trackClearAt(x, z),
    );
    if (g) dcGeos.push(g);
    for (const side of [-1, 1]) {
      const edgeG = buildSegmentedRibbon(
        pts,
        0.20,
        (x, z) => groundAt(x, z) + 0.26,
        (x, z) => trackClearAt(x, z),
        { offset: side * (w * 0.5 - 0.22) },
      );
      if (edgeG) dcEdgeGeos.push(edgeG);
    }
  }
  if (dcGeos.length) {
    const merged = mergeGeometries(dcGeos, false);
    dcGeos.forEach((g) => g.dispose());
    const mat = groundDetail(
      floodlit(std('#535962', { roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 0.32),
      'asphalt',
      { size: 3, k: 0.52, mk: 0.12 },
    );
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = 'spielberg-driving-center';
    osmGroup.add(asGround(mesh, -3.6));
  }
  if (dcEdgeGeos.length) {
    const merged = mergeGeometries(dcEdgeGeos, false);
    dcEdgeGeos.forEach((g) => g.dispose());
    const mat = floodlit(std('#eef0f2', { roughness: 0.82, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), 0.36);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = 'spielberg-driving-center-edges';
    osmGroup.add(asGround(mesh, -3.4));
  }

  // Roads grouped by surface/style
  const buckets = {
    majorAsphalt: [],
    minorAsphalt: [],
    gravelRoad: [],
    footpath: [],
    markings: [],
  };

  for (const r of map.roads || []) {
    const pts = sampleLine(r.p, 2.2);
    const surf = (r.surface || '').toLowerCase();
    const isMajor = r.kind === 'secondary' || r.kind === 'tertiary';
    const isFoot = r.kind === 'footway' || r.kind === 'path' || r.kind === 'cycleway';
    const isGravel = surf === 'gravel' || surf === 'fine_gravel' || surf === 'compacted' || surf === 'unpaved' || surf === 'ground' || surf === 'grass' || surf === 'pebblestone' || r.kind === 'track';
    const minW = isMajor ? 7.0 : isFoot ? 2.6 : 4.4;
    const w = Math.max(minW, r.w || minW);
    const yOff = isFoot || (isGravel && !r.tunnel) ? 0.19 : 0.22;
    const yAt = (x, z) => groundAt(x, z) + yOff + tunnelRampOffset(x, z, tunnels);

    const g = buildSegmentedRibbon(
      pts,
      w,
      yAt,
      (x, z) => trackClearAt(x, z),
      { endpointDiskRadius: w * 0.48, endpointClear: (x, z) => trackClearAt(x, z) },
    );
    if (!g) continue;
    const isPaved = !isFoot && (!isGravel || Boolean(r.tunnel));
    if (isFoot) buckets.footpath.push(g);
    else if (isGravel && !r.tunnel) buckets.gravelRoad.push(g);
    else if (isMajor) buckets.majorAsphalt.push(g);
    else buckets.minorAsphalt.push(g);

    if (isPaved && w >= 5.2) {
      const yMark = (x, z) => yAt(x, z) + 0.03;
      for (const side of [-1, 1]) {
        const edgeG = buildSegmentedRibbon(
          pts,
          0.16,
          yMark,
          (x, z) => trackClearAt(x, z),
          { offset: side * (w * 0.5 - 0.24) },
        );
        if (edgeG) buckets.markings.push(edgeG);
      }
      if (isMajor || w >= 6.5) {
        const dashG = buildSegmentedRibbon(
          pts,
          0.16,
          yMark,
          (x, z) => trackClearAt(x, z),
          { dashed: true },
        );
        if (dashG) buckets.markings.push(dashG);
      }
    }
  }

  const roadDefs = [
    ['majorAsphalt', 'spielberg-roads-major', '#888e96', 'asphalt', -2.3],
    ['minorAsphalt', 'spielberg-roads-minor', '#9fa5ad', 'asphalt', -2.4],
    ['gravelRoad', 'spielberg-roads-gravel', '#beb8a8', 'gravel', -2.65],
    ['footpath', 'spielberg-roads-paths', '#cfd2d6', 'gravel', -2.75],
  ];
  for (const [key, name, col, detailKind, order] of roadDefs) {
    const geos = buckets[key];
    if (!geos.length) continue;
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    const mat = groundDetail(
      floodlit(std(col, { roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 0.26),
      detailKind,
      { size: 3.5, k: 0.32, mk: 0.08 },
    );
    const m = new THREE.Mesh(merged, mat);
    m.name = name;
    osmGroup.add(asGround(m, order));
  }
  if (buckets.markings.length) {
    const merged = mergeGeometries(buckets.markings, false);
    buckets.markings.forEach((g) => g.dispose());
    const mat = floodlit(std('#eef0f2', { roughness: 0.82, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 0.38);
    const m = new THREE.Mesh(merged, mat);
    m.name = 'spielberg-road-markings';
    osmGroup.add(asGround(m, -2.15));
  }
}

function buildHelipad(osmGroup, sceneryGroup, map) {
  const hp = map.helipad;
  if (!hp?.p?.length) return;
  const poly = hp.p;
  let gMin = Infinity;
  let sx = 0;
  let sn = 0;
  for (const [x, n] of poly) {
    gMin = Math.min(gMin, groundAt(x, -n));
    sx += x;
    sn += n;
  }
  const cx = hp.center?.[0] ?? sx / poly.length;
  const cn = hp.center?.[1] ?? sn / poly.length;
  const cz = -cn;
  const padY = Math.max(groundAt(cx, cz), hp.y ?? groundAt(cx, cz)) + 0.24;

  // Levelled concrete slab & skirt
  const shape = new THREE.Shape(poly.map(([x, n]) => new THREE.Vector2(x, n)));
  const slabH = padY - (gMin - 0.85);
  const plinthGeo = new THREE.ExtrudeGeometry(shape, { depth: slabH, bevelEnabled: false });
  plinthGeo.rotateX(-Math.PI / 2);
  plinthGeo.translate(0, gMin - 0.85, 0);
  const plinth = new THREE.Mesh(plinthGeo, floodlit(std('#595e66', { roughness: 0.88 }), 0.2));
  plinth.name = 'spielberg-helipad-plinth';
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  sceneryGroup.add(plinth);

  // Marked tarmac deck with yellow rim & white H circle
  const [x0, n0, x1, n1] = bounds(poly);
  const span = Math.max(x1 - x0, n1 - n0) * 0.72;
  const deckTex = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#383c43';
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#e4b829';
    c.lineWidth = 10;
    c.beginPath();
    c.arc(w / 2, h / 2, w * 0.4, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = '#f2f3f5';
    c.fillRect(w * 0.34, h * 0.28, w * 0.08, h * 0.44);
    c.fillRect(w * 0.58, h * 0.28, w * 0.08, h * 0.44);
    c.fillRect(w * 0.34, h * 0.46, w * 0.32, h * 0.08);
  });
  const deckMat = floodlit(new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.86 }), 0.32);
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(span, span), deckMat);
  deck.rotation.x = -Math.PI / 2;
  deck.position.set(cx, padY + 0.03, cz);
  deck.name = 'spielberg-helipad-deck';
  deck.receiveShadow = true;
  osmGroup.add(asGround(deck, -2.0));

  // Corner amber perimeter marker beacons
  const beaconMat = lampMat('#6e4c1d', '#ffae38', 2.0);
  const bBatch = meshBatch(sceneryGroup, { castShadow: false, receiveShadow: false });
  for (const [px, pn] of poly) {
    bBatch.box(beaconMat, px, padY + 0.14, -pn, 0.35, 0.22, 0.35);
  }
  bBatch.flush();
}

function ensureCCW(poly) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    area += ax * bn - bx * an;
  }
  return area < 0 ? [...poly].reverse() : poly;
}

function polyAreaAbs(poly) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    area += ax * bn - bx * an;
  }
  return Math.abs(area) * 0.5;
}

/** Tight Oriented Bounding Box aligned to the polygon's longest edge. */
function computeOBB(poly) {
  let maxL2 = 0;
  let ux = 1;
  let un = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[(i + 1) % poly.length];
    const dx = bx - ax;
    const dn = bn - an;
    const l2 = dx * dx + dn * dn;
    if (l2 > maxL2) {
      maxL2 = l2;
      const len = Math.sqrt(l2) || 1;
      ux = dx / len;
      un = dn / len;
    }
  }
  const vx = -un;
  const vn = ux;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, n] of poly) {
    const u = x * ux + n * un;
    const v = x * vx + n * vn;
    if (u < u0) u0 = u; if (u > u1) u1 = u;
    if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  const uc = (u0 + u1) * 0.5;
  const vc = (v0 + v1) * 0.5;
  return {
    ux, un, vx, vn,
    len: u1 - u0,
    span: v1 - v0,
    cx: uc * ux + vc * vx,
    cn: uc * un + vc * vn,
  };
}

/** Scale BoxGeometry UVs so roof tile textures map cleanly in meters. */
function scaleBoxUVs(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  return geo;
}

/** OBB-aligned pitched gable roof with closed gables, eaves fascia, ridge cap, chimney & optional dormer. */
function addOBBGableRoof(batch, roofMat, gableMat, trimMat, chimneyMat, chimneyCapMat, obb, roofY, ridgeH, opts = {}) {
  const len = obb.len + 0.95;
  const span = obb.span + 0.95;
  const half = span * 0.5;
  const slopeLen = Math.hypot(half, ridgeH);
  const slopeAng = Math.atan2(ridgeH, half);
  const yaw = Math.atan2(obb.un, obb.ux);
  const mBase = new THREE.Matrix4()
    .makeTranslation(obb.cx, roofY, -obb.cn)
    .multiply(new THREE.Matrix4().makeRotationY(yaw));

  for (const side of [-1, 1]) {
    const plane = scaleBoxUVs(new THREE.BoxGeometry(len, 0.16, slopeLen), len / 2.6, slopeLen / 2.6);
    const m = mBase.clone()
      .multiply(new THREE.Matrix4().makeTranslation(0, ridgeH * 0.5, -side * half * 0.5))
      .multiply(new THREE.Matrix4().makeRotationX(side * slopeAng));
    batch.add(roofMat, plane.applyMatrix4(m));

    // Eave fascia trim strip along each roof slope edge
    const fascia = new THREE.BoxGeometry(len + 0.06, 0.22, 0.12)
      .translate(0, -0.05, -side * (half - 0.04));
    batch.add(trimMat, fascia.applyMatrix4(mBase));
  }

  // Ridge cap beam along peak
  batch.add(trimMat, new THREE.BoxGeometry(len + 0.12, 0.22, 0.34)
    .translate(0, ridgeH + 0.06, 0)
    .applyMatrix4(mBase));

  // Closed triangular gable end walls (strict outward winding)
  const xh = obb.len * 0.5;
  const zh = obb.span * 0.5;
  const gPos = [
    // +X gable
    xh, -0.05, zh,
    xh, -0.05, -zh,
    xh, ridgeH + 0.02, 0,
    // -X gable
    -xh, -0.05, -zh,
    -xh, -0.05, zh,
    -xh, ridgeH + 0.02, 0,
  ];
  const gUvs = [
    0, 0, zh / 4.2, 0, zh / 8.4, (ridgeH + 0.07) / 6,
    0, 0, zh / 4.2, 0, zh / 8.4, (ridgeH + 0.07) / 6,
  ];
  const gableGeo = new THREE.BufferGeometry();
  gableGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
  gableGeo.setAttribute('uv', new THREE.Float32BufferAttribute(gUvs, 2));
  gableGeo.computeVertexNormals();
  batch.add(gableMat, gableGeo.applyMatrix4(mBase));

  // Bargeboard trim along both gable rakes
  const rakeLen = Math.hypot(zh + 0.45, ridgeH);
  const rakeAng = Math.atan2(ridgeH, zh + 0.45);
  for (const xSide of [-1, 1]) {
    for (const zSide of [-1, 1]) {
      const barge = new THREE.BoxGeometry(0.18, 0.22, rakeLen);
      const bm = mBase.clone()
        .multiply(new THREE.Matrix4().makeTranslation(xSide * (len * 0.5 - 0.08), ridgeH * 0.5, -zSide * (half * 0.5)))
        .multiply(new THREE.Matrix4().makeRotationX(zSide * rakeAng));
      batch.add(trimMat, barge.applyMatrix4(bm));
    }
  }

  // Chimney stack + cap
  if (opts.chimney) {
    const chH = ridgeH * 0.55 + 1.0;
    const chX = obb.len * 0.22;
    const chZ = -obb.span * 0.16;
    batch.add(chimneyMat, new THREE.BoxGeometry(0.68, chH, 0.68)
      .translate(chX, ridgeH * 0.42 + chH * 0.5, chZ)
      .applyMatrix4(mBase));
    batch.add(chimneyCapMat, new THREE.BoxGeometry(0.84, 0.14, 0.84)
      .translate(chX, ridgeH * 0.42 + chH + 0.06, chZ)
      .applyMatrix4(mBase));
  }

  // Optional protruding roof dormer (老虎窗)
  if (opts.dormer && obb.len >= 9.5 && obb.span >= 6.2) {
    const dSide = opts.dormerSide ?? 1;
    const dOffZ = dSide * (half * 0.46);
    const dY = ridgeH * 0.44;
    batch.add(gableMat, new THREE.BoxGeometry(2.1, 1.25, 1.85)
      .translate(0, dY + 0.48, dOffZ)
      .applyMatrix4(mBase));
    batch.add(roofMat, scaleBoxUVs(new THREE.BoxGeometry(2.45, 0.16, 2.25), 1, 1)
      .translate(0, dY + 1.15, dOffZ)
      .applyMatrix4(mBase));
  }
}

/** Footprint-matched sloped hipped roof with overhanging eave fascia and optional chimney. */
function addFootprintHippedRoof(batch, roofMat, trimMat, chimneyMat, chimneyCapMat, poly, roofY, ridgeH, opts = {}) {
  const ccw = ensureCCW(poly);
  const n = ccw.length;
  let cx = 0, cn = 0;
  for (const [x, nn] of ccw) {
    cx += x;
    cn += nn;
  }
  cx /= n;
  cn /= n;

  const [x0, n0, x1, n1] = bounds(ccw);
  const inset = Math.min(3.2, Math.min(x1 - x0, n1 - n0) * 0.25);
  const eavePts = ccw.map(([x, nn]) => {
    const d = Math.hypot(x - cx, nn - cn) || 1;
    return [x + (x - cx) / d * 0.55, nn + (nn - cn) / d * 0.55];
  });
  const topPts = ccw.map(([x, nn]) => {
    const d = Math.hypot(x - cx, nn - cn) || 1;
    const f = Math.max(0.22, 1 - inset / d);
    return [cx + (x - cx) * f, cn + (nn - cn) * f];
  });

  const pos = [];
  const uvs = [];
  const idx = [];
  const trimPos = [];
  const trimUvs = [];
  const trimIdx = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ax, an] = eavePts[i];
    const [bx, bn] = eavePts[j];
    const [cxT, cnT] = topPts[j];
    const [dxT, dnT] = topPts[i];
    const edgeLen = Math.hypot(bx - ax, bn - an);
    const slopeLen = Math.hypot((cxT + dxT - ax - bx) * 0.5, (cnT + dnT - an - bn) * 0.5, ridgeH);
    const base = pos.length / 3;
    pos.push(
      ax, roofY - 0.08, -an,
      bx, roofY - 0.08, -bn,
      cxT, roofY + ridgeH, -cnT,
      dxT, roofY + ridgeH, -dnT,
    );
    uvs.push(0, 0, edgeLen / 2.6, 0, edgeLen / 2.6, slopeLen / 2.6, 0, slopeLen / 2.6);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);

    // Eave fascia skirt
    const tBase = trimPos.length / 3;
    trimPos.push(
      ax, roofY - 0.26, -an,
      bx, roofY - 0.26, -bn,
      bx, roofY - 0.04, -bn,
      ax, roofY - 0.04, -an,
    );
    trimUvs.push(0, 0, edgeLen / 2, 0, edgeLen / 2, 1, 0, 1);
    trimIdx.push(tBase, tBase + 1, tBase + 2, tBase, tBase + 2, tBase + 3);
  }
  const contour = topPts.map(([x, nn]) => new THREE.Vector2(x, nn));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const topBase = pos.length / 3;
  for (const [x, nn] of topPts) {
    pos.push(x, roofY + ridgeH, -nn);
    uvs.push(x / 2.6, nn / 2.6);
  }
  for (const [a, b, c] of tris) idx.push(topBase + a, topBase + b, topBase + c);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  batch.add(roofMat, g);

  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.Float32BufferAttribute(trimPos, 3));
  tg.setAttribute('uv', new THREE.Float32BufferAttribute(trimUvs, 2));
  tg.setIndex(trimIdx);
  tg.computeVertexNormals();
  batch.add(trimMat, tg);

  if (opts.chimney) {
    const chH = 1.35;
    batch.add(chimneyMat, new THREE.BoxGeometry(0.7, chH, 0.7).translate(cx + 0.8, roofY + ridgeH + chH * 0.35, -cn + 0.6));
    batch.add(chimneyCapMat, new THREE.BoxGeometry(0.86, 0.14, 0.86).translate(cx + 0.8, roofY + ridgeH + chH * 0.85 + 0.06, -cn + 0.6));
  }
}

/** Add a flat roof slab with coping parapet around non-pitched building footprints. */
function addFlatRoofCap(batch, roofMat, trimMat, poly, roofY) {
  const ccw = ensureCCW(poly);
  const contour = ccw.map(([x, n]) => new THREE.Vector2(x, n));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const pos = [], uvs = [], idx = [];
  for (const [x, n] of ccw) {
    pos.push(x, roofY, -n);
    uvs.push(x / 4, n / 4);
  }
  for (const [a, b, c] of tris) idx.push(a, b, c);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  batch.add(roofMat, g);

  for (let i = 0; i < ccw.length; i++) {
    const [ax, an] = ccw[i];
    const [bx, bn] = ccw[(i + 1) % ccw.length];
    const len = Math.hypot(bx - ax, bn - an);
    if (len < 0.8) continue;
    const yaw = Math.atan2(bn - an, bx - ax);
    const coping = new THREE.BoxGeometry(len + 0.16, 0.28, 0.26)
      .rotateY(yaw)
      .translate((ax + bx) * 0.5, roofY + 0.08, -(an + bn) * 0.5);
    batch.add(trimMat, coping);
  }
}

/** Protruding Styrian alpine wooden balcony with balustrade and planter box. */
function addAlpineBalcony(batch, trimMat, flowerBoxMat, obb, balconyY, side = 1) {
  const w = Math.min(obb.len * 0.64, 7.6);
  const d = 1.05;
  const yaw = Math.atan2(obb.un, obb.ux);
  const zOut = -side * (obb.span * 0.5 + d * 0.5 - 0.04);
  const mBase = new THREE.Matrix4()
    .makeTranslation(obb.cx, balconyY, -obb.cn)
    .multiply(new THREE.Matrix4().makeRotationY(yaw));

  // Deck + outer railing + side wing rails + handrail cap + flower planter
  batch.add(trimMat, new THREE.BoxGeometry(w, 0.14, d).translate(0, 0, zOut).applyMatrix4(mBase));
  batch.add(trimMat, new THREE.BoxGeometry(w, 0.88, 0.11).translate(0, 0.48, zOut - side * (d * 0.5 - 0.055)).applyMatrix4(mBase));
  batch.add(trimMat, new THREE.BoxGeometry(w + 0.1, 0.1, 0.18).translate(0, 0.94, zOut - side * (d * 0.5 - 0.055)).applyMatrix4(mBase));
  for (const xSide of [-1, 1]) {
    batch.add(trimMat, new THREE.BoxGeometry(0.11, 0.88, d).translate(xSide * (w * 0.5 - 0.055), 0.48, zOut).applyMatrix4(mBase));
    batch.add(trimMat, new THREE.BoxGeometry(0.16, 0.28, d * 0.85).translate(xSide * (w * 0.32), -0.18, zOut).applyMatrix4(mBase));
  }
  batch.add(flowerBoxMat, new THREE.BoxGeometry(w * 0.68, 0.22, 0.24)
    .translate(0, 0.96, zOut - side * (d * 0.5 + 0.06))
    .applyMatrix4(mBase));
}

/** Extruded building prism with per-meter wall UVs and outward normals. */
function buildBuildingVolume(poly, yBot, yTop, tileU = 8.4, tileV = 6.0, cap = true) {
  const ccw = ensureCCW(poly);
  const pos = [];
  const uvs = [];
  const idx = [];
  let uAcc = 0;

  for (let i = 0; i < ccw.length; i++) {
    const [ax, an] = ccw[i];
    const [bx, bn] = ccw[(i + 1) % ccw.length];
    const len = Math.hypot(bx - ax, bn - an);
    if (len < 1e-4) continue;
    const u0 = uAcc / tileU;
    uAcc += len;
    const u1 = uAcc / tileU;
    const v1 = Math.max(0.25, (yTop - yBot) / tileV);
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
    const roofBase = pos.length / 3;
    for (const [x, n] of ccw) {
      pos.push(x, yTop, -n);
      uvs.push(x / tileU, n / tileU);
    }
    for (const [a, b, c] of tris) idx.push(roofBase + a, roofBase + b, roofBase + c);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function buildHotelAndBuildings(sceneryGroup, map, track, trackIndex, pitIndex) {
  const camBuildings = [];

  const makeTileRoofMat = (baseHex, darkHex, lightHex, mode = 'clay', seed = 101) => {
    const tex = canvasTex(256, 256, (c, w, h) => {
      c.fillStyle = baseHex;
      c.fillRect(0, 0, w, h);
      const r = rng(seed);
      if (mode === 'seam') {
        const cols = 12, cw = w / cols;
        for (let i = 0; i < cols; i++) {
          c.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)';
          c.fillRect(i * cw, 0, cw, h);
          c.fillStyle = darkHex;
          c.fillRect(i * cw, 0, 2, h);
          c.fillStyle = lightHex;
          c.fillRect(i * cw + 2, 0, 1, h);
        }
      } else {
        const rows = 14, cols = 12, rh = h / rows, cw = w / cols;
        for (let row = 0; row < rows; row++) {
          const off = (row % 2) * (cw * 0.5);
          for (let col = -1; col <= cols; col++) {
            const x = col * cw + off;
            const y = row * rh;
            c.fillStyle = r() < 0.35 ? darkHex : r() < 0.7 ? baseHex : lightHex;
            c.globalAlpha = 0.32;
            c.fillRect(x + 1, y + 1, cw - 2, rh - 2);
            c.globalAlpha = 1;
            c.fillStyle = 'rgba(0,0,0,0.22)';
            c.fillRect(x, y + rh - 2, cw, 2);
            c.fillStyle = 'rgba(0,0,0,0.12)';
            c.fillRect(x, y, 1.5, rh);
          }
        }
      }
    }, [1, 1]);
    return floodlit(new THREE.MeshStandardMaterial({
      map: tex,
      roughness: mode === 'seam' ? 0.74 : 0.83,
      metalness: mode === 'seam' ? 0.14 : 0.02,
    }), 0.18);
  };

  const makeAlpineFacadeMat = ({
    wall, upperTimber = null, trim = '#f0ece3', shutter = '#3c5943',
    glass = '#405a70', door = '#4f3723', seed = 1, cols = 3, rows = 2, litProb = 0.58,
  }) => {
    const r = rng(seed);
    const litMask = Array.from({ length: rows * cols }, () => r() < litProb);
    if (!litMask.some(Boolean)) litMask[0] = true;

    const drawSet = (c, w, h, emissiveOnly) => {
      if (emissiveOnly) {
        c.fillStyle = '#000000';
        c.fillRect(0, 0, w, h);
      } else {
        c.fillStyle = wall;
        c.fillRect(0, 0, w, h);
        for (let i = 0; i < 1600; i++) {
          c.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.028)' : 'rgba(255,255,255,0.035)';
          c.fillRect(r() * w, r() * h, 2, 2);
        }
        if (upperTimber) {
          c.fillStyle = upperTimber;
          c.fillRect(0, 0, w, h * 0.5);
          for (let y = 0; y < h * 0.5; y += 12) {
            c.fillStyle = 'rgba(0,0,0,0.16)';
            c.fillRect(0, y, w, 2);
            c.fillStyle = 'rgba(255,255,255,0.06)';
            c.fillRect(0, y + 2, w, 1);
          }
          c.fillStyle = '#4f3824';
          c.fillRect(0, h * 0.49, w, 8);
        }
        // Subtle stone skirting at base
        c.fillStyle = 'rgba(70,68,62,0.22)';
        c.fillRect(0, h - 14, w, 14);
      }

      const cw = w / cols, ch = h / rows;
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const bx = col * cw, by = row * ch;
          const isEntry = row === rows - 1 && col === Math.floor(cols / 2);
          const lit = litMask[row * cols + col];
          if (isEntry) {
            const dw = cw * 0.38, dh = ch * 0.68;
            const dx = bx + (cw - dw) * 0.5, dy = by + ch - dh - 2;
            if (emissiveOnly) {
              if (lit) {
                c.fillStyle = '#ffcb7a';
                c.fillRect(dx + 6, dy + 6, dw - 12, dh * 0.22);
              }
            } else {
              c.fillStyle = trim;
              c.fillRect(dx - 4, dy - 4, dw + 8, dh + 4);
              c.fillStyle = door;
              c.fillRect(dx, dy, dw, dh);
              c.fillStyle = lit ? '#8fb0c7' : glass;
              c.fillRect(dx + 6, dy + 6, dw - 12, dh * 0.22);
              c.fillStyle = '#a9a295';
              c.fillRect(dx - 6, dy + dh - 2, dw + 12, 4);
            }
            continue;
          }
          const ww = cw * 0.42, wh = ch * 0.48;
          const wx = bx + (cw - ww) * 0.5, wy = by + ch * 0.24;
          if (emissiveOnly) {
            if (lit) {
              const g = c.createLinearGradient(0, wy, 0, wy + wh);
              g.addColorStop(0, '#ffd48c');
              g.addColorStop(1, '#ffb85c');
              c.fillStyle = g;
              c.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);
              c.fillStyle = '#2a1d10';
              c.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
              c.fillRect(wx, wy + wh * 0.48 - 2, ww, 4);
            }
            continue;
          }
          // Paired wooden shutters
          if (shutter) {
            const sw = ww * 0.32;
            c.fillStyle = shutter;
            c.fillRect(wx - sw - 3, wy - 2, sw, wh + 4);
            c.fillRect(wx + ww + 3, wy - 2, sw, wh + 4);
            c.fillStyle = 'rgba(0,0,0,0.22)';
            for (let sy = wy + 4; sy < wy + wh; sy += 8) {
              c.fillRect(wx - sw - 1, sy, sw - 4, 2);
              c.fillRect(wx + ww + 5, sy, sw - 4, 2);
            }
          }
          // Window frame + recessed glass + mullions + sill
          c.fillStyle = trim;
          c.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
          const gg = c.createLinearGradient(0, wy, 0, wy + wh);
          gg.addColorStop(0, '#2c4154');
          gg.addColorStop(1, glass);
          c.fillStyle = gg;
          c.fillRect(wx, wy, ww, wh);
          c.fillStyle = trim;
          c.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
          c.fillRect(wx, wy + wh * 0.48 - 2, ww, 4);
          c.fillStyle = '#c8c1b4';
          c.fillRect(wx - 6, wy + wh + 3, ww + 12, 5);
        }
      }
    };

    const mapTex = canvasTex(512, 512, (c, w, h) => drawSet(c, w, h, false), [1, 1]);
    const litTex = canvasTex(512, 512, (c, w, h) => drawSet(c, w, h, true), [1, 1]);
    const mat = floodlit(new THREE.MeshStandardMaterial({
      map: mapTex,
      emissive: '#ffffff',
      emissiveMap: litTex,
      emissiveIntensity: 0,
      roughness: 0.82,
    }), 0.18);
    nightEmissives.push({ m: mat, max: 1.35 });
    return mat;
  };

  // Shared materials
  const plinthMat = floodlit(std('#76736c', { roughness: 0.92 }), 0.14);
  const terracottaRoofMat = makeTileRoofMat('#964935', '#6b3122', '#ad5d45', 'clay', 201);
  const brownTileRoofMat = makeTileRoofMat('#674333', '#492d21', '#7d5340', 'clay', 202);
  const slateRoofMat = makeTileRoofMat('#47505c', '#313842', '#5b6675', 'seam', 203);
  const eaveTrimMat = floodlit(std('#4c3726', { roughness: 0.85 }), 0.16);
  const chimneyMat = floodlit(std('#d5cdbd', { roughness: 0.9 }), 0.16);
  const chimneyCapMat = floodlit(std('#394048', { roughness: 0.72 }), 0.14);
  const flowerBoxMat = floodlit(std('#9c3538', { roughness: 0.88 }), 0.16);

  const gableTimberTex = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#855d3b';
    c.fillRect(0, 0, w, h);
    const r = rng(305);
    for (let x = 0; x < w; x += 12) {
      c.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.04)';
      c.fillRect(x, 0, 12, h);
      c.fillStyle = 'rgba(35,22,12,0.34)';
      c.fillRect(x, 0, 2, h);
    }
  }, [1, 1]);
  const gableTimberMat = floodlit(new THREE.MeshStandardMaterial({ map: gableTimberTex, roughness: 0.86 }), 0.18);

  const gablePlasterMat = floodlit(std('#e9e2d2', { roughness: 0.86 }), 0.18);

  const houseMats = [
    makeAlpineFacadeMat({ wall: '#eee7d8', shutter: '#3c5a44', glass: '#47657d', seed: 11 }),
    makeAlpineFacadeMat({ wall: '#e8d6b2', shutter: '#68472e', glass: '#466178', seed: 22 }),
    makeAlpineFacadeMat({ wall: '#ece5d7', upperTimber: '#8b5f38', shutter: '#553a24', glass: '#446078', seed: 33 }),
    makeAlpineFacadeMat({ wall: '#dce1d5', shutter: '#6b4730', glass: '#47657d', seed: 44 }),
  ];

  // Timber barn / cowshed / stable facade
  const barnTex = canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = '#87603c';
    c.fillRect(0, 0, w, h);
    const r = rng(55);
    for (let x = 0; x < w; x += 14) {
      c.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.05)';
      c.fillRect(x, 0, 14, h);
      c.fillStyle = 'rgba(30,18,10,0.32)';
      c.fillRect(x, 0, 2, h);
    }
    // Cross-braced wooden barn double door
    const dw = 156, dh = 200, dx = (w - dw) * 0.5, dy = h - dh - 8;
    c.fillStyle = '#5c3e25';
    c.fillRect(dx, dy, dw, dh);
    c.strokeStyle = '#3d2817';
    c.lineWidth = 6;
    c.strokeRect(dx, dy, dw, dh);
    c.beginPath();
    c.moveTo(dx + dw * 0.5, dy); c.lineTo(dx + dw * 0.5, dy + dh);
    c.moveTo(dx, dy); c.lineTo(dx + dw * 0.5, dy + dh);
    c.moveTo(dx + dw * 0.5, dy + dh); c.lineTo(dx + dw, dy);
    c.stroke();
    // Upper hay-loft shutter vents
    for (const vx of [w * 0.2, w * 0.72]) {
      c.fillStyle = '#3a2717';
      c.fillRect(vx, 68, 52, 68);
      c.fillStyle = '#6f4e32';
      c.fillRect(vx + 5, 73, 42, 58);
    }
  }, [1, 1]);
  const barnMat = floodlit(new THREE.MeshStandardMaterial({ map: barnTex, roughness: 0.87 }), 0.18);

  // Garage / utility shed facade with ribbed steel roller doors
  const garageTex = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#c8cdd2';
    c.fillRect(0, 0, w, h);
    for (const bx of [22, 138]) {
      c.fillStyle = '#8b939b';
      c.fillRect(bx, 64, 96, 184);
      for (let y = 72; y < 246; y += 10) {
        c.fillStyle = 'rgba(0,0,0,0.18)';
        c.fillRect(bx, y, 96, 2);
      }
      c.fillStyle = '#475c6e';
      c.fillRect(bx + 10, 26, 76, 24);
    }
  }, [1, 1]);
  const garageMat = floodlit(new THREE.MeshStandardMaterial({ map: garageTex, roughness: 0.82 }), 0.18);

  // Hotel facade canvas texture + warm night emissive map
  const drawHotelSet = (c, w, h, emissiveOnly) => {
    if (emissiveOnly) {
      c.fillStyle = '#000000';
      c.fillRect(0, 0, w, h);
      const r = rng(777);
      const cw = w / 4, ch = h / 4;
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
          if (r() < 0.72) {
            c.fillStyle = r() < 0.5 ? '#ffd48a' : '#ffe6b3';
            c.fillRect(col * cw + cw * 0.14, row * ch + ch * 0.18, cw * 0.72, ch * 0.64);
          }
        }
      }
    } else {
      drawFacadeGrid(c, w, h, '#efe7d8', '#735133', '#49667d', '#cfc4b2', 4, 4);
    }
  };
  const hotelTex = canvasTex(512, 512, (c, w, h) => drawHotelSet(c, w, h, false), [1, 1]);
  const hotelLitTex = canvasTex(512, 512, (c, w, h) => drawHotelSet(c, w, h, true), [1, 1]);
  const hotelMat = floodlit(new THREE.MeshStandardMaterial({
    map: hotelTex, emissive: '#ffffff', emissiveMap: hotelLitTex, emissiveIntensity: 0, roughness: 0.76,
  }), 0.25);
  nightEmissives.push({ m: hotelMat, max: 1.45 });

  const drawCommSet = (c, w, h, emissiveOnly) => {
    if (emissiveOnly) {
      c.fillStyle = '#000000';
      c.fillRect(0, 0, w, h);
      const r = rng(888);
      const cw = w / 3, ch = h / 5;
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 3; col++) {
          if (r() < 0.62) {
            c.fillStyle = '#ffd996';
            c.fillRect(col * cw + cw * 0.14, row * ch + ch * 0.18, cw * 0.72, ch * 0.64);
          }
        }
      }
    } else {
      drawFacadeGrid(c, w, h, '#d7dce2', '#959ca6', '#547086', '#afb6bf', 3, 5);
    }
  };
  const commercialTex = canvasTex(512, 512, (c, w, h) => drawCommSet(c, w, h, false), [1, 1]);
  const commercialLitTex = canvasTex(512, 512, (c, w, h) => drawCommSet(c, w, h, true), [1, 1]);
  const commercialMat = floodlit(new THREE.MeshStandardMaterial({
    map: commercialTex, emissive: '#ffffff', emissiveMap: commercialLitTex, emissiveIntensity: 0, roughness: 0.74,
  }), 0.22);
  nightEmissives.push({ m: commercialMat, max: 1.2 });

  const batch = meshBatch(sceneryGroup, { castShadow: true, receiveShadow: true });

  // 1. Landhotel Schönberghof (155581853) above T3–T4 north ridge
  let hotelBox = null;
  if (map.hotel?.p?.length >= 3) {
    const hp = map.hotel.p;
    hotelBox = bounds(hp);
    let gMin = Infinity;
    let gMax = -Infinity;
    for (const [x, n] of hp) {
      const gy = groundAt(x, -n);
      if (gy < gMin) gMin = gy;
      if (gy > gMax) gMax = gy;
    }
    const cx = (hotelBox[0] + hotelBox[2]) * 0.5;
    const cn = (hotelBox[1] + hotelBox[3]) * 0.5;
    const gCen = groundAt(cx, -cn);
    gMin = Math.min(gMin, gCen);
    gMax = Math.max(gMax, gCen);

    const floorY = gMin - 0.85;
    const terraceY = gMax + 0.55;
    const eaveY = terraceY + 7.6;
    batch.add(plinthMat, buildBuildingVolume(hp, floorY, terraceY, 10, 6));
    batch.add(hotelMat, buildBuildingVolume(hp, terraceY - 0.08, eaveY, 12, 8.2, false));
    addFootprintHippedRoof(batch, terracottaRoofMat, eaveTrimMat, chimneyMat, chimneyCapMat, hp, eaveY, 2.8, { chimney: true });

    // South-facing alpine wooden balcony overlooking T3–T4
    const hObb = computeOBB(hp);
    addAlpineBalcony(batch, eaveTrimMat, flowerBoxMat, { ...hObb, len: Math.min(hObb.len * 0.72, 22) }, terraceY + 3.7, 1);

    // Mount signboard flush on south-facing main wing near trackside elevation
    const signMesh = sign('LANDHOTEL SCHÖNBERGHOF', 16, 2.2, '#232830');
    signMesh.position.set(cx - 10, eaveY - 0.35, -hotelBox[1] + 0.45);
    sceneryGroup.add(signMesh);

    camBuildings.push({ p: hp.flat(), m: 0, h: eaveY + 3.0 });
  }

  // Overlap guards against Pit Building, Stands, Helipad, and Bull sculpture
  const pitBox = map.pitBuilding?.p ? bounds(map.pitBuilding.p) : null;
  const seatStandBoxes = standLayout.filter((s) => s.type !== 'grass').map((s) => bounds(s.polygon));
  const grassStandPolys = standLayout.filter((s) => s.type === 'grass').map((s) => s.polygon);
  const hpBox = map.helipad?.p ? bounds(map.helipad.p) : null;
  const bull = map.landmarks?.bull;

  const overlapsBox = (b, box, pad = 2) => {
    if (!box) return false;
    return b[0] <= box[2] + pad && b[2] >= box[0] - pad && b[1] <= box[3] + pad && b[3] >= box[1] - pad;
  };

  let buildingCount = 0;
  for (const b of map.buildings || []) {
    const p = toPairs(b.p);
    if (p.length < 3) continue;
    const bb = bounds(p);
    const cx = (bb[0] + bb[2]) * 0.5;
    const cn = (bb[1] + bb[3]) * 0.5;
    const cz = -cn;

    if (overlapsBox(bb, pitBox, 4) || overlapsBox(bb, hotelBox, 4) || overlapsBox(bb, hpBox, 2)) continue;
    if (seatStandBoxes.some((sb) => overlapsBox(bb, sb, 1.5))) continue;
    if (grassStandPolys.some((sp) => contains(sp, cx, cn))) continue;
    if (bull && Math.hypot(cx - bull[0], cn - bull[1]) < 12) continue;
    const th = trackIndex(cx, cz);
    if (th && th.d < track.hw + 7) continue;
    const ph = pitIndex(cx, cz);
    if (ph && ph.d < 8) continue;

    let gMin = groundAt(cx, cz);
    let gMax = gMin;
    for (const [px, pn] of p) {
      const gy = groundAt(px, -pn);
      if (gy < gMin) gMin = gy;
      if (gy > gMax) gMax = gy;
    }

    const baseBottom = gMin - 0.7;
    const plinthTop = gMax + 0.3;
    const hVal = Math.max(3.2, b.h || 5.2);
    const eaveY = Math.max(baseBottom + 1.8, plinthTop + hVal);

    batch.add(plinthMat, buildBuildingVolume(p, baseBottom, plinthTop, 10, 6));

    const br = rng((b.id || buildingCount + 1) * 2654435761);
    const roofPick = br();
    const variantIdx = Math.floor(br() * houseMats.length);
    const addChimney = br() < 0.72;
    const addDormer = br() < 0.34;
    const addBalcony = br() < 0.48 || (th && th.d < 360);

    const kind = b.kind || 'yes';
    const obb = computeOBB(p);
    const area = polyAreaAbs(p);
    const obbArea = Math.max(1, obb.len * obb.span);
    const nearRect = area / obbArea >= 0.78 && Math.min(obb.len, obb.span) >= 3.0;

    let wallMat = houseMats[variantIdx];
    let roofMat = roofPick < 0.62 ? terracottaRoofMat : roofPick < 0.86 ? brownTileRoofMat : slateRoofMat;
    let gableMat = variantIdx === 2 ? gableTimberMat : gablePlasterMat;
    let pitched = true;
    let tileU = 8.4, tileV = 6.0;
    let ridgeScale = 0.24;

    if (kind === 'cowshed' || kind === 'farm' || kind === 'stable' || kind === 'hut') {
      wallMat = barnMat;
      gableMat = gableTimberMat;
      roofMat = roofPick < 0.55 ? terracottaRoofMat : brownTileRoofMat;
      tileU = 9.0;
      tileV = 5.6;
    } else if (kind === 'commercial' || kind === 'public' || kind === 'apartments') {
      wallMat = commercialMat;
      gableMat = gablePlasterMat;
      roofMat = slateRoofMat;
      pitched = (bb[2] - bb[0]) * (bb[3] - bb[1]) < 900;
      tileU = 12;
      tileV = 8.5;
    } else if (kind === 'garage' || kind === 'shed' || kind === 'transformer_tower' || kind === 'roof') {
      wallMat = garageMat;
      gableMat = gableTimberMat;
      roofMat = slateRoofMat;
      pitched = kind === 'shed';
      tileU = 7.2;
      tileV = 3.8;
    } else if (kind === 'chapel') {
      wallMat = houseMats[0];
      gableMat = gablePlasterMat;
      roofMat = terracottaRoofMat;
      ridgeScale = 0.42;
    }

    const ridge = pitched ? Math.min(3.5, Math.max(1.15, Math.min(obb.len, obb.span) * ridgeScale)) : 0;
    const hasPitched = pitched && ridge > 0.5;
    batch.add(wallMat, buildBuildingVolume(p, plinthTop - 0.06, eaveY, tileU, tileV, false));

    if (hasPitched) {
      const isResidential = kind === 'yes' || kind === 'house' || kind === 'detached' || kind === 'apartments';
      if (nearRect) {
        addOBBGableRoof(batch, roofMat, gableMat, eaveTrimMat, chimneyMat, chimneyCapMat, obb, eaveY, ridge, {
          chimney: isResidential && addChimney,
          dormer: isResidential && addDormer,
          dormerSide: br() < 0.5 ? 1 : -1,
        });
        if (isResidential && addBalcony && obb.len >= 8.2 && hVal >= 4.5) {
          addAlpineBalcony(batch, eaveTrimMat, flowerBoxMat, obb, plinthTop + hVal * 0.52, br() < 0.5 ? 1 : -1);
        }
      } else {
        addFootprintHippedRoof(batch, roofMat, eaveTrimMat, chimneyMat, chimneyCapMat, p, eaveY, ridge, {
          chimney: isResidential && addChimney,
        });
      }
      if (kind === 'chapel') {
        batch.add(gablePlasterMat, new THREE.BoxGeometry(0.95, 2.2, 0.95).translate(cx, eaveY + ridge + 0.9, cz));
        batch.add(slateRoofMat, new THREE.ConeGeometry(0.78, 2.1, 4).rotateY(Math.PI * 0.25).translate(cx, eaveY + ridge + 3.0, cz));
      }
    } else {
      addFlatRoofCap(batch, slateRoofMat, eaveTrimMat, p, eaveY);
    }

    camBuildings.push({ p: p.flat(), m: 0, h: eaveY + ridge });
    buildingCount++;
  }

  batch.flush();
  return { camBuildings, buildingCount };
}

function buildGates(sceneryGroup, map) {
  const steelMat = floodlit(std('#2d333b', { roughness: 0.45, metalness: 0.65 }), 0.22);
  const roads = map.roads || [];

  for (const gate of ACTIVE_GATES) {
    const [gx, gn] = gate.p;
    const gz = -gn;
    const gy = groundAt(gx, gz);

    // Orient portal arch perpendicular to nearest access road tangent
    let bestD2 = Infinity;
    let yaw = 0;
    for (const r of roads) {
      for (let i = 0; i < r.p.length - 1; i++) {
        const [ax, an] = r.p[i];
        const [bx, bn] = r.p[i + 1];
        const d2 = distToSegSq(gx, gz, ax, -an, bx, -bn);
        if (d2 < bestD2) {
          bestD2 = d2;
          yaw = Math.atan2(bx - ax, -(bn - an));
        }
      }
    }

    const grp = new THREE.Group();
    grp.name = `spielberg-gate-${gate.id}`;
    grp.position.set(gx, gy, gz);
    grp.rotation.y = yaw;

    const span = 9.4;
    const postH = 6.0;
    const accent = GATE_COLORS[gate.zone] || '#d4a228';
    const accentMat = floodlit(std(accent, { roughness: 0.5 }), 0.4);
    const glowStrip = lampMat(accent, accent, 1.5);

    const b = meshBatch(grp, { castShadow: true, receiveShadow: true });
    b.box(steelMat, -span * 0.5, postH * 0.5 - 0.5, 0, 0.45, postH + 0.5, 0.45);
    b.box(steelMat, span * 0.5, postH * 0.5 - 0.5, 0, 0.45, postH + 0.5, 0.45);
    b.box(accentMat, 0, postH + 0.35, 0, span + 1.0, 1.55, 0.55);
    b.box(glowStrip, 0, postH - 0.48, 0.29, span * 0.92, 0.14, 0.06);
    b.box(glowStrip, 0, postH - 0.48, -0.29, span * 0.92, 0.14, 0.06);
    b.flush();

    const label = `GATE ${gate.id} · ${gate.stands.join(' / ')}`;
    const frontSign = sign(label, span * 0.88, 1.28, '#1a2029');
    frontSign.position.set(0, postH + 0.36, 0.31);
    const backSign = sign(label, span * 0.88, 1.28, '#1a2029');
    backSign.position.set(0, postH + 0.36, -0.31);
    backSign.rotation.y = Math.PI;
    grp.add(frontSign, backSign);

    sceneryGroup.add(grp);
  }
}

/**
 * Conifer/mixed Styrian woodland scattered across map.areas ('forest'),
 * avoiding track, runoffs, roads, buildings, parking, waters, gates, bull,
 * and grandstand sightlines. Strictly castShadow = false on all tree layers.
 */
function buildForestTrees(sceneryGroup, map, track, trackIndex, pitIndex) {
  const forestPolys = (map.areas || []).filter((a) => a.kind === 'forest');
  if (!forestPolys.length) return { totalTrees: 0 };

  const roadIndex = indexPath(
    (map.roads || []).flatMap((r) => sampleLine(r.p, 6)),
    false,
    24,
  );
  // Build fast segment list for roads and driving center
  const roadSegs = [];
  for (const r of map.roads || []) {
    const hw = (r.w || 4) * 0.5 + 4.8;
    for (let i = 0; i < r.p.length - 1; i++) {
      roadSegs.push([r.p[i][0], -r.p[i][1], r.p[i + 1][0], -r.p[i + 1][1], hw]);
    }
  }
  const dcSegs = [];
  for (const d of map.drivingCenter || []) {
    const hw = (d.w || 7) * 0.5 + 8.5;
    for (let i = 0; i < d.p.length - 1; i++) {
      dcSegs.push([d.p[i][0], -d.p[i][1], d.p[i + 1][0], -d.p[i + 1][1], hw]);
    }
  }

  // Stand polygons + trackside sightline cones so views from stands are never blocked
  const blockedPolys = [];
  for (const g of map.gravel || []) blockedPolys.push({ p: g.p });
  for (const w of map.waters || []) blockedPolys.push({ p: w.p });
  for (const a of map.areas || []) {
    if (a.kind === 'parking' || a.kind === 'water') blockedPolys.push({ p: a.p });
  }
  for (const b of map.buildings || []) {
    const bp = toPairs(b.p);
    if (bp.length >= 3) blockedPolys.push({ p: bp });
  }
  if (map.pitBuilding?.p) blockedPolys.push({ p: map.pitBuilding.p });
  if (map.hotel?.p) blockedPolys.push({ p: map.hotel.p });
  if (map.helipad?.p) blockedPolys.push({ p: map.helipad.p });
  for (const s of standLayout) blockedPolys.push({ p: s.polygon });

  const blockedIndex = polygonIndex(blockedPolys);

  // Sightline corridors from every stand toward its target track sector
  const sightCorridors = standLayout.map((s) => {
    const xs = s.polygon.map((p) => p[0]);
    const ns = s.polygon.map((p) => p[1]);
    const sx = (Math.min(...xs) + Math.max(...xs)) * 0.5;
    const sz = -(Math.min(...ns) + Math.max(...ns)) * 0.5;
    const tx = s.target[0];
    const tz = -s.target[1];
    return [sx, sz, tx, tz, 24];
  });

  // Grid hash for fast segment queries (32m buckets)
  const segGrid = new Map();
  const sCell = 32;
  const sKey = (ix, iz) => `${ix}|${iz}`;
  for (const seg of [...roadSegs, ...dcSegs, ...sightCorridors]) {
    const pad = seg[4];
    const x0 = Math.floor((Math.min(seg[0], seg[2]) - pad) / sCell);
    const x1 = Math.floor((Math.max(seg[0], seg[2]) + pad) / sCell);
    const z0 = Math.floor((Math.min(seg[1], seg[3]) - pad) / sCell);
    const z1 = Math.floor((Math.max(seg[1], seg[3]) + pad) / sCell);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const k = sKey(ix, iz);
        if (!segGrid.has(k)) segGrid.set(k, []);
        segGrid.get(k).push(seg);
      }
    }
  }

  const nearSeg = (x, z) => {
    const arr = segGrid.get(sKey(Math.floor(x / sCell), Math.floor(z / sCell)));
    if (!arr) return false;
    for (const seg of arr) {
      if (distToSegSq(x, z, seg[0], seg[1], seg[2], seg[3]) < seg[4] * seg[4]) return true;
    }
    return false;
  };

  const bull = map.landmarks?.bull;
  const gatesWorld = ACTIVE_GATES.map((g) => [g.p[0], -g.p[1]]);
  const forestIdx = polygonIndex(forestPolys);

  const r = rng(20260628);
  const placements = [];
  const step = 14.5;
  const X_MIN = -1320;
  const X_MAX = 1320;
  const N_MIN = -960;
  const N_MAX = 1200;

  for (let gx = X_MIN; gx <= X_MAX; gx += step) {
    for (let gn = N_MIN; gn <= N_MAX; gn += step) {
      const px = gx + (r() - 0.5) * (step * 0.78);
      const pn = gn + (r() - 0.5) * (step * 0.78);
      if (!forestIdx(px, pn)) continue;

      const pz = -pn;
      const th = trackIndex(px, pz);
      const dTrack = th ? th.d : track.distTo(px, pz, 4);
      if (dTrack < track.hw + 14.5) continue;

      // Keep dense near circuit/hills, gradually thin in distant peripheral margins
      const keepProb = dTrack < 360 ? 0.92 : dTrack < 720 ? 0.55 : 0.24;
      if (r() > keepProb) continue;

      const ph = pitIndex(px, pz);
      if (ph && ph.d < 18) continue;
      if (bull && Math.hypot(px - bull[0], pn - bull[1]) < 18) continue;
      if (gatesWorld.some(([ax, az]) => Math.hypot(px - ax, pz - az) < 10)) continue;
      if (blockedIndex(px, pn)) continue;
      if (nearSeg(px, pz)) continue;

      // Also check 3m clearance around perimeter of blocked areas by simple jitter test
      if (
        blockedIndex(px + 3.5, pn) ||
        blockedIndex(px - 3.5, pn) ||
        blockedIndex(px, pn + 3.5) ||
        blockedIndex(px, pn - 3.5)
      ) {
        continue;
      }

      const py = groundAt(px, pz) - 0.3;
      const scale = 0.75 + r() * 0.72;
      const yaw = r() * Math.PI * 2;
      const broadleaf = r() < 0.22;
      placements.push({ px, py, pz, scale, yaw, broadleaf, tint: r() });
      if (placements.length >= 6200) break;
    }
    if (placements.length >= 6200) break;
  }

  const count = placements.length;
  if (!count) return { totalTrees: 0 };

  const spruceList = placements.filter((p) => !p.broadleaf);
  const broadList = placements.filter((p) => p.broadleaf);

  // Geometries: shared trunk, layered Styrian spruce crown, rounded alpine beech/larch crown
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.34, 4.4, 6).translate(0, 2.2, 0);
  const spruceGeo = mergeGeometries([
    new THREE.ConeGeometry(2.3, 4.4, 7).translate(0, 4.6, 0),
    new THREE.ConeGeometry(1.85, 4.0, 7).translate(0, 7.1, 0),
    new THREE.ConeGeometry(1.25, 3.4, 7).translate(0, 9.4, 0),
  ]);
  const broadGeo = mergeGeometries([
    new THREE.DodecahedronGeometry(2.35, 1).scale(1.05, 0.85, 1.05).translate(0, 6.2, 0),
    new THREE.DodecahedronGeometry(1.65, 1).translate(0.55, 7.8, -0.35),
  ]);

  const trunkMat = floodlit(std('#59412e', { roughness: 0.96 }), 0.14);
  const canopyMat = floodlit(std('#ffffff', { roughness: 0.9 }), 0.22);

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  trunks.name = 'spielberg-tree-trunks';
  trunks.castShadow = false;
  trunks.receiveShadow = false;

  const spruceCanopy = new THREE.InstancedMesh(spruceGeo, canopyMat, Math.max(1, spruceList.length));
  spruceCanopy.name = 'spielberg-tree-spruce';
  spruceCanopy.castShadow = false;
  spruceCanopy.receiveShadow = true;

  const broadleafCanopy = new THREE.InstancedMesh(broadGeo, canopyMat, Math.max(1, broadList.length));
  broadleafCanopy.name = 'spielberg-tree-broadleaf';
  broadleafCanopy.castShadow = false;
  broadleafCanopy.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  placements.forEach((t, i) => {
    dummy.position.set(t.px, t.py, t.pz);
    dummy.rotation.set(0, t.yaw, 0);
    dummy.scale.setScalar(t.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
  });

  const sprucePalette = ['#204328', '#274d2c', '#2e5832', '#1d3b23', '#355f35'];
  spruceList.forEach((t, i) => {
    dummy.position.set(t.px, t.py, t.pz);
    dummy.rotation.set(0, t.yaw, 0);
    dummy.scale.set(t.scale, t.scale * (0.95 + t.tint * 0.2), t.scale);
    dummy.updateMatrix();
    spruceCanopy.setMatrixAt(i, dummy.matrix);
    cTmp.set(sprucePalette[(t.tint * sprucePalette.length) | 0]).convertSRGBToLinear();
    spruceCanopy.setColorAt(i, cTmp);
  });

  const broadPalette = ['#426b36', '#50793c', '#61803f', '#3c6134'];
  broadList.forEach((t, i) => {
    dummy.position.set(t.px, t.py, t.pz);
    dummy.rotation.set(0, t.yaw, 0);
    dummy.scale.setScalar(t.scale);
    dummy.updateMatrix();
    broadleafCanopy.setMatrixAt(i, dummy.matrix);
    cTmp.set(broadPalette[(t.tint * broadPalette.length) | 0]).convertSRGBToLinear();
    broadleafCanopy.setColorAt(i, cTmp);
  });

  trunks.instanceMatrix.needsUpdate = true;
  if (spruceList.length) {
    spruceCanopy.instanceMatrix.needsUpdate = true;
    if (spruceCanopy.instanceColor) spruceCanopy.instanceColor.needsUpdate = true;
    sceneryGroup.add(spruceCanopy);
  }
  if (broadList.length) {
    broadleafCanopy.instanceMatrix.needsUpdate = true;
    if (broadleafCanopy.instanceColor) broadleafCanopy.instanceColor.needsUpdate = true;
    sceneryGroup.add(broadleafCanopy);
  }
  sceneryGroup.add(trunks);

  // Also ensure unused roadIndex ref warning is avoided cleanly
  void roadIndex;

  return {
    totalTrees: count,
    spruceCount: spruceList.length,
    broadleafCount: broadList.length,
  };
}

export function buildScenery(scene, track, map) {
  const osmGroup = getOsmGroup(scene);
  const sceneryGroup = new THREE.Group();
  sceneryGroup.name = 'spielberg-scenery';
  scene.add(sceneryGroup);

  const trackIndex = indexPath(track.pts, true, 32);
  const pitPts = (map.pit || []).map(([x, n]) => V(x, n));
  const pitIndex = indexPath(pitPts, false, 28);

  buildAustrianFlagRunoffs(osmGroup, track);
  buildWatersAndParking(osmGroup, map);
  buildRoadsAndDrivingCenter(osmGroup, sceneryGroup, map, track, trackIndex, pitIndex);
  buildHelipad(osmGroup, sceneryGroup, map);
  const { camBuildings, buildingCount } = buildHotelAndBuildings(sceneryGroup, map, track, trackIndex, pitIndex);
  buildGates(sceneryGroup, map);
  const forestStats = buildForestTrees(sceneryGroup, map, track, trackIndex, pitIndex);

  return {
    camBuildings,
    gates: ACTIVE_GATES,
    stats: {
      buildingCount,
      gravelCount: (map.gravel || []).length,
      waterCount: (map.waters || []).length,
      tunnelCount: CIRCUIT_TUNNEL_IDS.size,
      ...forestStats,
    },
  };
}

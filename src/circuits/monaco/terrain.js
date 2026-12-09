import * as THREE from 'three';
import { asGround } from '../../osm.js';
import { groundDetail } from '../../textures.js';
import { std } from '../../util.js';
import terrainData from './terrain-data.json';
import farData from './far-terrain-data.json';
import mapData from './map-data.json';

const { xmin, nmin, step, w, h, scale, elev } = terrainData;
const heights = new Float32Array(elev.length);
for (let i = 0; i < elev.length; i++) heights[i] = elev[i] / scale;

const SEA_FLOOR = -1.6;
const farHeights = new Float32Array(farData.elev.length);
for (let i = 0; i < farData.elev.length; i++) {
  farHeights[i] = farData.elev[i] <= 0 ? SEA_FLOOR : farData.elev[i] / farData.scale;
}

const cubic = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (
  p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0))
);

function containsPoly(poly, x, n) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, an] = poly[i];
    const [bx, bn] = poly[j];
    if ((an > n) !== (bn > n) && x < ((bx - ax) * (n - an)) / (bn - an) + ax) inside = !inside;
  }
  return inside;
}

function distPointToPolyEdge(px, pn, poly) {
  let minD2 = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, an] = poly[j];
    const [bx, bn] = poly[i];
    const dx = bx - ax;
    const dn = bn - an;
    const l2 = dx * dx + dn * dn || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pn - an) * dn) / l2));
    const rx = px - (ax + dx * t);
    const rn = pn - (an + dn * t);
    const d2 = rx * rx + rn * rn;
    if (d2 < minD2) minD2 = d2;
  }
  return Math.sqrt(minD2);
}

const TERRACE_PADS = [
  { poly: [[-238, -470], [-204, -470], [-204, -478.2], [-238, -478.2]], y: 2.95, margin: 2.5, blend: 5.5 },
  { poly: [[-316.5, 64.5], [-291.5, 68.5], [-292.8, 75.8], [-317.5, 72.0]], y: 4.95, margin: 2.5, blend: 5.0 },
  { poly: [[-182.0, 54.5], [-143.0, 60.0], [-144.5, 67.5], [-183.0, 62.0]], y: 2.85, margin: 2.5, blend: 4.5 },
  { poly: [[-346.4, -195.8], [-353.2, -132.6], [-360.8, -133.2], [-354.0, -196.8]], y: 3.20, margin: 2.0, blend: 4.0 },
  { poly: [[124.3, 323.5], [139.8, 371.0], [132.8, 376.2], [115.8, 322.0]], y: 45.20, margin: 2.0, blend: 4.0 },
];

function applyStandTerraces() {
  for (const pad of TERRACE_PADS) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let n0 = Infinity;
    let n1 = -Infinity;
    for (const [px, pn] of pad.poly) {
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (pn < n0) n0 = pn;
      if (pn > n1) n1 = pn;
    }
    const reach = pad.margin + pad.blend;
    const i0 = Math.max(0, Math.floor((x0 - reach - xmin) / step));
    const i1 = Math.min(w - 1, Math.ceil((x1 + reach - xmin) / step));
    const j0 = Math.max(0, Math.floor((n0 - reach - nmin) / step));
    const j1 = Math.min(h - 1, Math.ceil((n1 + reach - nmin) / step));
    for (let j = j0; j <= j1; j++) {
      const gn = nmin + j * step;
      for (let i = i0; i <= i1; i++) {
        const idx = j * w + i;
        if (heights[idx] <= pad.y) continue;
        const gx = xmin + i * step;
        const d = containsPoly(pad.poly, gx, gn) ? 0 : distPointToPolyEdge(gx, gn, pad.poly);
        if (d < reach) {
          const wFade = 1 - THREE.MathUtils.smoothstep(d, pad.margin, reach);
          heights[idx] = THREE.MathUtils.lerp(heights[idx], pad.y, wFade);
        }
      }
    }
  }
}

applyStandTerraces();

const seaPoly = mapData.seaPoly || [];

function farDemAt(x, n) {
  if (seaPoly.length >= 3 && containsPoly(seaPoly, x, n)) return SEA_FLOOR;
  const fx = THREE.MathUtils.clamp((x - farData.xmin) / farData.step, 0, farData.w - 1.0001);
  const fn = THREE.MathUtils.clamp((n - farData.nmin) / farData.step, 0, farData.h - 1.0001);
  const i = Math.floor(fx);
  const j = Math.floor(fn);
  const tx = fx - i;
  const tn = fn - j;
  const get = (ii, jj) => farHeights[
    THREE.MathUtils.clamp(jj, 0, farData.h - 1) * farData.w + THREE.MathUtils.clamp(ii, 0, farData.w - 1)
  ];
  const h00 = get(i, j);
  const h10 = get(i + 1, j);
  const h01 = get(i, j + 1);
  const h11 = get(i + 1, j + 1);
  if (h00 <= SEA_FLOOR + 0.05 && h10 <= SEA_FLOOR + 0.05 && h01 <= SEA_FLOOR + 0.05 && h11 <= SEA_FLOOR + 0.05) {
    return SEA_FLOOR;
  }
  const cols = [-1, 0, 1, 2].map((dj) => cubic(get(i - 1, j + dj), get(i, j + dj), get(i + 1, j + dj), get(i + 2, j + dj), tx));
  const raw = cubic(cols[0], cols[1], cols[2], cols[3], tn);
  const lo = Math.min(h00, h10, h01, h11);
  const hi = Math.max(h00, h10, h01, h11);
  return THREE.MathUtils.clamp(raw, lo, hi);
}

// Mediterranean Riviera coastal limestone + light-green hillside + urban stone palette
const SEABED_TINT = new THREE.Color('#19465c');
const SHORE_TINT = new THREE.Color('#7f837a');
const QUAY_TINT = new THREE.Color('#b6b2a6');
const URBAN_TINT = new THREE.Color('#9fa292');
const HILLSIDE_TINT = new THREE.Color('#6f8750');
const MAQUIS_TINT = new THREE.Color('#51683d');
const RIDGE_TINT = new THREE.Color('#797c69');
const LIMESTONE_TINT = new THREE.Color('#cbc2ad');

function shadeTerrainVertex(y, ny, out) {
  if (y < -0.1) {
    out.copy(SEABED_TINT);
    return;
  }
  if (y < 1.8) {
    out.copy(SHORE_TINT).lerp(QUAY_TINT, THREE.MathUtils.clamp(y / 1.8, 0, 1));
  } else if (y < 10) {
    out.copy(QUAY_TINT).lerp(URBAN_TINT, THREE.MathUtils.clamp((y - 1.8) / 8.2, 0, 1));
  } else if (y < 42) {
    out.copy(URBAN_TINT).lerp(HILLSIDE_TINT, THREE.MathUtils.smoothstep(y, 10, 42));
  } else if (y < 180) {
    out.copy(HILLSIDE_TINT).lerp(MAQUIS_TINT, THREE.MathUtils.clamp((y - 42) / 138, 0, 1));
  } else {
    out.copy(MAQUIS_TINT).lerp(RIDGE_TINT, THREE.MathUtils.clamp((y - 180) / 420, 0, 1));
  }
  if (y >= 2.6) {
    const steep = THREE.MathUtils.clamp((0.90 - ny) / 0.28, 0, 0.76);
    out.lerp(LIMESTONE_TINT, steep);
  }
}

/**
 * Triangle-exact ground elevation at Three.js world (x, z), where n = -z.
 * Matches the indexed triangulation of buildTerrain() to sub-millimeter precision.
 */
export function groundAt(x, z) {
  const n = -z;
  const fx = THREE.MathUtils.clamp((x - xmin) / step, 0, w - 1.0001);
  const fn = THREE.MathUtils.clamp((n - nmin) / step, 0, h - 1.0001);
  const i = Math.floor(fx);
  const j = Math.floor(fn);
  const u = fx - i;
  const v = fn - j;
  const idx = j * w + i;
  const h00 = heights[idx];
  const h10 = heights[idx + 1];
  const h01 = heights[idx + w];
  const h11 = heights[idx + w + 1];
  if (u + v <= 1.0) {
    return h00 + (h10 - h00) * u + (h01 - h00) * v;
  }
  return h11 + (h01 - h11) * (1.0 - u) + (h10 - h11) * (1.0 - v);
}

/**
 * Terrain partial derivatives and gradient magnitude at world (x, z).
 * gx = dy/dx, gn = dy/dn (= -dy/dz).
 */
export function slopeAt(x, z, d = 4) {
  const gx = (groundAt(x + d, z) - groundAt(x - d, z)) / (2 * d);
  const gn = (groundAt(x, z - d) - groundAt(x, z + d)) / (2 * d);
  return { gx, gn, grade: Math.hypot(gx, gn) };
}

/**
 * Build a fast triangle blocker test for Tunnel Louis II portals and interior slope transitions.
 * Skips ONLY grid triangles that physically slice into the tunnel's clear bore (within ±8.3 m
 * laterally along startIdx..endIdx and rising into the clearance arch above road level),
 * preserving the +18..+30 m overburden platform overhead for both normal and satellite views.
 */
function makeTunnelBoreBlocker() {
  const tun = mapData.landmarks?.tunnel;
  const track = mapData.track;
  if (!tun || !track?.length) return () => false;

  const sIdx = Math.max(0, tun.startIdx ?? 0);
  const eIdx = Math.min(track.length - 1, tun.endIdx ?? track.length - 1);
  if (eIdx <= sIdx) return () => false;

  const segs = [];
  let minX = Infinity, minN = Infinity, maxX = -Infinity, maxN = -Infinity;
  for (let k = sIdx; k < eIdx; k++) {
    const a = track[k];
    const b = track[k + 1];
    const dx = b[0] - a[0];
    const dn = b[1] - a[1];
    const l2 = dx * dx + dn * dn || 1;
    segs.push({ ax: a[0], an: a[1], ay: a[2], dx, dn, dy: b[2] - a[2], l2 });
    minX = Math.min(minX, a[0], b[0]);
    maxX = Math.max(maxX, a[0], b[0]);
    minN = Math.min(minN, a[1], b[1]);
    maxN = Math.max(maxN, a[1], b[1]);
  }
  const PAD = 24;
  minX -= PAD; maxX += PAD;
  minN -= PAD; maxN += PAD;

  const archCeil = (d) => (d > 8.35 ? -1 : 4.4 + 2.3 * Math.sqrt(Math.max(0, 1 - (d / 8.35) ** 2)));

  // Portal mouth frame boxes (normal ±8.5 m, depth ±7 m) in case slope protrudes inside frame
  const portalFrames = [];
  for (const [pt, py, seg] of [
    [tun.portalNorth, tun.portalNorthY, segs[0]],
    [tun.portalSouth, tun.portalSouthY, segs[segs.length - 1]],
  ]) {
    if (!pt || !seg) continue;
    const len = Math.hypot(seg.dx, seg.dn) || 1;
    portalFrames.push({
      x: pt[0],
      n: pt[1],
      y: py,
      tx: seg.dx / len,
      tn: seg.dn / len,
    });
  }

  const nearestSeg = (x, n) => {
    let bd = Infinity;
    let py = 0;
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      const t = THREE.MathUtils.clamp(((x - seg.ax) * seg.dx + (n - seg.an) * seg.dn) / seg.l2, 0, 1);
      const d = Math.hypot(x - (seg.ax + seg.dx * t), n - (seg.an + seg.dn * t));
      if (d < bd) {
        bd = d;
        py = seg.ay + seg.dy * t;
      }
    }
    return { d: bd, py };
  };

  const pointBlocks = (x, n, y) => {
    const r = nearestSeg(x, n);
    const ceil = archCeil(r.d);
    if (ceil > 0 && y > r.py + 0.55 && y < r.py + ceil) return true;
    for (const pf of portalFrames) {
      const dx = x - pf.x;
      const dn = n - pf.n;
      const along = Math.abs(dx * pf.tx + dn * pf.tn);
      const perp = Math.abs(-dx * pf.tn + dn * pf.tx);
      if (along <= 7.0 && perp <= 8.5 && y > pf.y + 0.55 && y < pf.y + 6.7) return true;
    }
    return false;
  };

  return (x0, n0, y0, x1, n1, y1, x2, n2, y2) => {
    const triMaxX = Math.max(x0, x1, x2);
    const triMinX = Math.min(x0, x1, x2);
    const triMaxN = Math.max(n0, n1, n2);
    const triMinN = Math.min(n0, n1, n2);
    if (triMaxX < minX || triMinX > maxX || triMaxN < minN || triMinN > maxN) return false;

    const triMaxY = Math.max(y0, y1, y2);
    const triMinY = Math.min(y0, y1, y2);
    if (triMaxY <= 3.0 || triMinY >= 17.5) return false;

    // Sample triangle interior and edges on an 8x8 barycentric lattice
    for (let u = 0; u <= 8; u++) {
      for (let v = 0; v <= 8 - u; v++) {
        const w0 = 8 - u - v;
        const x = (x0 * u + x1 * v + x2 * w0) / 8;
        const n = (n0 * u + n1 * v + n2 * w0) / 8;
        const y = (y0 * u + y1 * v + y2 * w0) / 8;
        if (pointBlocks(x, n, y)) return true;
      }
    }
    return false;
  };
}

/**
 * Build the Monte Carlo coastal limestone hillside & harbor terrain mesh in world space (x, y, -n).
 * Placed inside an 'osm' group with renderOrder = -9 so src/satellite.js drapes seamlessly.
 */
export function buildTerrain(scene) {
  let root = scene.getObjectByName('osm');
  if (!root) {
    root = new THREE.Group();
    root.name = 'osm';
    scene.add(root);
  }

  const count = w * h;
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const col = new Float32Array(count * 3);

  const cTmp = new THREE.Color();

  for (let j = 0; j < h; j++) {
    const n = nmin + j * step;
    const z = -n;
    for (let i = 0; i < w; i++) {
      const idx = j * w + i;
      const x = xmin + i * step;
      const y = heights[idx];
      pos[idx * 3] = x;
      pos[idx * 3 + 1] = y;
      pos[idx * 3 + 2] = z;
      uv[idx * 2] = x / 60;
      uv[idx * 2 + 1] = n / 60;
    }
  }

  const blocksTunnel = makeTunnelBoreBlocker();
  const idxArr = new Uint32Array((w - 1) * (h - 1) * 6);
  let p = 0;
  for (let j = 0; j < h - 1; j++) {
    const n0 = nmin + j * step;
    const n1 = n0 + step;
    for (let i = 0; i < w - 1; i++) {
      const x0 = xmin + i * step;
      const x1 = x0 + step;
      const a = j * w + i;
      const b = a + 1;
      const c = a + w;
      const d = c + 1;
      // Triangulation split (u + v <= 1 -> a,b,c ; u + v > 1 -> b,d,c) matches groundAt()
      if (!blocksTunnel(x0, n0, heights[a], x1, n0, heights[b], x0, n1, heights[c])) {
        idxArr[p++] = a;
        idxArr[p++] = b;
        idxArr[p++] = c;
      }
      if (!blocksTunnel(x1, n0, heights[b], x1, n1, heights[d], x0, n1, heights[c])) {
        idxArr[p++] = b;
        idxArr[p++] = d;
        idxArr[p++] = c;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idxArr.subarray(0, p), 1));
  geo.computeVertexNormals();

  const norms = geo.attributes.normal.array;
  for (let i = 0; i < count; i++) {
    shadeTerrainVertex(pos[i * 3 + 1], norms[i * 3 + 1], cTmp);
    col[i * 3] = cTmp.r;
    col[i * 3 + 1] = cTmp.g;
    col[i * 3 + 2] = cTmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const mat = groundDetail(
    std('#ffffff', { vertexColors: true, roughness: 0.92, metalness: 0.0 }, 0.16),
    'grass',
    { size: 18, k: 0.22 },
  );

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'monaco-terrain';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  root.add(asGround(mesh, -9));
  return mesh;
}

/**
 * Build a crack-free concentric outer Maritime Alps & Mediterranean Sea ring welded 1:1
 * to the inner terrain perimeter (Tête de Chien / Mont Agel ridges inland, sea clamped to -1.6 m).
 * Kept outside 'osm' so toggling satellite tiles preserves the surrounding mountain & sea horizon.
 */
export function buildFarTerrain(scene) {
  const xmax = xmin + (w - 1) * step;
  const nmax = nmin + (h - 1) * step;
  const cx = (xmin + xmax) * 0.5;
  const cn = (nmin + nmax) * 0.5;
  const halfW = (xmax - xmin) * 0.5;
  const halfN = (nmax - nmin) * 0.5;

  // Walk inner perimeter CCW in (x, n) so every boundary vertex welds 1:1
  const perim = [];
  for (let i = 0; i < w - 1; i++) perim.push([i, 0]);
  for (let j = 0; j < h - 1; j++) perim.push([w - 1, j]);
  for (let i = w - 1; i > 0; i--) perim.push([i, h - 1]);
  for (let j = h - 1; j > 0; j--) perim.push([0, j]);

  const ringDists = [0, 35, 90, 180, 320, 520, 820, 1220, 1750, 2450, 3300, 4200, 4900];
  const M = perim.length;
  const R = ringDists.length;
  const count = M * R;
  const pos = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const col = new Float32Array(count * 3);

  for (let k = 0; k < M; k++) {
    const [pi, pj] = perim[k];
    const x0 = xmin + pi * step;
    const n0 = nmin + pj * step;
    const yInner = heights[pj * w + pi];
    const ux = (x0 - cx) / halfW;
    const un = (n0 - cn) / halfN;

    for (let r = 0; r < R; r++) {
      const d = ringDists[r];
      const px = x0 + ux * d;
      const pn = n0 + un * d;
      let py = yInner;
      if (r > 0) {
        const demY = farDemAt(px, pn);
        const wBlend = THREE.MathUtils.smoothstep(d, 0, 180);
        py = yInner <= SEA_FLOOR + 0.05 && demY <= SEA_FLOOR + 0.05
          ? SEA_FLOOR
          : THREE.MathUtils.lerp(yInner, demY, wBlend);
      }
      const idx = r * M + k;
      pos[idx * 3] = px;
      pos[idx * 3 + 1] = py;
      pos[idx * 3 + 2] = -pn;
      uv[idx * 2] = px / 90;
      uv[idx * 2 + 1] = pn / 90;
    }
  }

  const idxArr = new Uint32Array((R - 1) * M * 6);
  let ptr = 0;
  for (let r = 0; r < R - 1; r++) {
    for (let k = 0; k < M; k++) {
      const kn = (k + 1) % M;
      const a = r * M + k;
      const b = r * M + kn;
      const ao = (r + 1) * M + k;
      const bo = (r + 1) * M + kn;
      idxArr[ptr++] = a;
      idxArr[ptr++] = ao;
      idxArr[ptr++] = b;
      idxArr[ptr++] = b;
      idxArr[ptr++] = ao;
      idxArr[ptr++] = bo;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
  geo.computeVertexNormals();

  const norms = geo.attributes.normal.array;
  const cTmp = new THREE.Color();
  for (let i = 0; i < count; i++) {
    shadeTerrainVertex(pos[i * 3 + 1], norms[i * 3 + 1], cTmp);
    col[i * 3] = cTmp.r;
    col[i * 3 + 1] = cTmp.g;
    col[i * 3 + 2] = cTmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const mat = groundDetail(
    std('#ffffff', { vertexColors: true, roughness: 0.95, metalness: 0.0, depthWrite: true }, 0.14),
    'grass',
    { size: 42, k: 0.16 },
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'monaco-far-terrain';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = -9.8;
  scene.add(mesh);
  return mesh;
}

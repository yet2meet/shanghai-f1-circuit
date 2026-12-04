import * as THREE from 'three';
import { asGround } from '../../osm.js';
import { groundDetail } from '../../textures.js';
import { std } from '../../util.js';
import terrainData from './terrain-data.json';
import farData from './far-terrain-data.json';

const { xmin, nmin, step, w, h, scale, elev } = terrainData;
const heights = new Float32Array(elev.length);
for (let i = 0; i < elev.length; i++) heights[i] = elev[i] / scale;

const farHeights = new Float32Array(farData.elev.length);
for (let i = 0; i < farData.elev.length; i++) farHeights[i] = farData.elev[i] / farData.scale;

const cubic = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (
  p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0))
);

function farDemAt(x, n) {
  const fx = THREE.MathUtils.clamp((x - farData.xmin) / farData.step, 0, farData.w - 1.0001);
  const fn = THREE.MathUtils.clamp((n - farData.nmin) / farData.step, 0, farData.h - 1.0001);
  const i = Math.floor(fx);
  const j = Math.floor(fn);
  const tx = fx - i;
  const tn = fn - j;
  const get = (ii, jj) => farHeights[
    THREE.MathUtils.clamp(jj, 0, farData.h - 1) * farData.w + THREE.MathUtils.clamp(ii, 0, farData.w - 1)
  ];
  const cols = [-1, 0, 1, 2].map(dj => cubic(get(i - 1, j + dj), get(i, j + dj), get(i + 1, j + dj), get(i + 2, j + dj), tx));
  return cubic(cols[0], cols[1], cols[2], cols[3], tn);
}

const VALLEY_TINT = new THREE.Color('#667e46');
const MEADOW_TINT = new THREE.Color('#5a753f');
const HILL_TINT = new THREE.Color('#445c32');
const PEAK_TINT = new THREE.Color('#394c2c');
const SLOPE_TINT = new THREE.Color('#6f6e54');

function shadeTerrainVertex(y, ny, out) {
  if (y < 0) {
    out.copy(MEADOW_TINT).lerp(VALLEY_TINT, THREE.MathUtils.clamp(-y / 16, 0, 1));
  } else if (y < 75) {
    out.copy(MEADOW_TINT).lerp(HILL_TINT, THREE.MathUtils.clamp(y / 75, 0, 1));
  } else {
    out.copy(HILL_TINT).lerp(PEAK_TINT, THREE.MathUtils.clamp((y - 75) / 180, 0, 1));
  }
  const steep = THREE.MathUtils.clamp((0.92 - ny) / 0.25, 0, 0.55);
  out.lerp(SLOPE_TINT, steep);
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
 * Build the Styrian valley & alpine mountain terrain mesh in world space (x, y, -n).
 * Placed inside an 'osm' group with renderOrder < 0 so src/satellite.js drapes seamlessly.
 */
export function buildTerrain(scene) {
  const root = new THREE.Group();
  root.name = 'osm';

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

  const idxArr = new Uint32Array((w - 1) * (h - 1) * 6);
  let p = 0;
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const a = j * w + i;
      const b = a + 1;
      const c = a + w;
      const d = c + 1;
      // Triangulation split (u + v <= 1 -> a,b,c ; u + v > 1 -> b,d,c) matches groundAt()
      idxArr[p++] = a;
      idxArr[p++] = b;
      idxArr[p++] = c;
      idxArr[p++] = b;
      idxArr[p++] = d;
      idxArr[p++] = c;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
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
    std('#ffffff', { vertexColors: true, roughness: 0.94, metalness: 0.0 }, 0.16),
    'grass',
    { size: 18, k: 0.28 },
  );

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'spielberg-terrain';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  root.add(asGround(mesh, -9));
  scene.add(root);
  return mesh;
}

/**
 * Build a crack-free concentric outer EU-DEM 25m Alps ring welded to the exact
 * inner terrain perimeter (rings expand radially to ~6.5 km) so low/horizontals
 * views never see a square cut edge or void floor. Kept outside 'osm' so toggling
 * satellite tiles preserves the surrounding mountain horizon.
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
        const wBlend = THREE.MathUtils.smoothstep(d, 0, 180);
        py = THREE.MathUtils.lerp(yInner, farDemAt(px, pn), wBlend);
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
    std('#ffffff', { vertexColors: true, roughness: 0.96, metalness: 0.0, depthWrite: true }, 0.14),
    'grass',
    { size: 42, k: 0.18 },
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'spielberg-far-terrain';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = -9.8;
  scene.add(mesh);
  return mesh;
}

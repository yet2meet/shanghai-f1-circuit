import * as THREE from 'three';
import clipping from 'polygon-clipping';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { asGround } from '../../osm.js';
import { groundDetail } from '../../textures.js';
import { canvasTex, floodlit, lampMat, night, ribbon, std, V } from '../../util.js';
import { meshBatch, sign } from '../../mesh-kit.js';
import { bounds, contains, indexPath, polygonIndex, sampleLine } from '../../circuit-kit.js';
import { WEATHER } from '../../weather.js';
import { groundAt } from './terrain.js';

function getOsmGroup(scene) {
  let osm = scene.getObjectByName('osm');
  if (!osm) {
    osm = new THREE.Group();
    osm.name = 'osm';
    scene.add(osm);
  }
  return osm;
}

function safeMerge(list) {
  const clean = [];
  for (const g of list) {
    if (!g) continue;
    const pos = g.attributes?.position;
    if (!pos || pos.count === 0) { g.dispose(); continue; }
    if (g.index && g.index.count === 0) { g.dispose(); continue; }
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.attributes.normal) ng.computeVertexNormals();
    if (!ng.attributes.uv) {
      ng.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
    }
    for (const k of Object.keys(ng.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') ng.deleteAttribute(k);
    }
    clean.push(ng);
  }
  if (!clean.length) return null;
  const merged = clean.length === 1 ? clean[0] : mergeGeometries(clean, false);
  if (clean.length > 1) clean.forEach((g) => g.dispose());
  return merged;
}

function closeRing(ring) {
  if (!ring?.length) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
}

function ringAreaAbs(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, an] = ring[i];
    const [bx, bn] = ring[(i + 1) % ring.length];
    a += ax * bn - bx * an;
  }
  return Math.abs(a) * 0.5;
}

function triangulateMultiPolyXZ(multiList, y = 0, uvScale = 0.04) {
  const pos = [];
  const uvs = [];
  const idx = [];
  for (const multi of multiList) {
    const outerRaw = multi[0];
    if (!outerRaw || outerRaw.length < 4) continue;
    const outerPts = outerRaw.slice(0, -1);
    if (ringAreaAbs(outerPts) < 2.0) continue;
    const contour = outerPts.map(([x, n]) => new THREE.Vector2(x, n));
    const holes = multi.slice(1)
      .map((h) => h.slice(0, -1))
      .filter((h) => h.length >= 3 && ringAreaAbs(h) >= 1.0)
      .map((h) => h.map(([x, n]) => new THREE.Vector2(x, n)));
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
    if (!tris.length) continue;
    const ptsAll = [...contour];
    for (const h of holes) ptsAll.push(...h);
    const base = pos.length / 3;
    for (const pt of ptsAll) {
      pos.push(pt.x, y, -pt.y);
      uvs.push(pt.x * uvScale, pt.y * uvScale);
    }
    // Note: in (x, z=-n), CCW in (x, n) gives clockwise in (x, z), so reverse winding for +Y normal
    for (const [a, b, c] of tris) {
      const pa = ptsAll[a];
      const pb = ptsAll[b];
      const pc = ptsAll[c];
      const cross = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x);
      if (cross >= 0) idx.push(base + a, base + b, base + c);
      else idx.push(base + a, base + c, base + b);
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
 * Water shader combining Mediterranean swells, harbor shallow turquoise gradients,
 * raindrop splash ripples & storm chop, plus night/dusk harbour light reflections
 * (Casino/Fairmont slopes, Quai Albert 1er yachts, Le Rocher & Fontvieille).
 */
function createMonacoWaterMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    color: '#1b647d',
    roughness: 0.14,
    metalness: 0.44,
    depthWrite: false,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WEATHER.time;
    shader.uniforms.uWet = WEATHER.wet;
    shader.uniforms.uRain = WEATHER.rain;
    shader.uniforms.uLightning = WEATHER.lightning;
    shader.uniforms.uNight = night;

    shader.vertexShader = `varying vec2 vSeaXZ;\n${shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n  vSeaXZ = (modelMatrix * vec4(transformed, 1.0)).xz;',
    )}`;

    shader.fragmentShader = `varying vec2 vSeaXZ;
uniform float uTime;
uniform float uWet;
uniform float uRain;
uniform float uLightning;
uniform float uNight;
${shader.fragmentShader.replace(
  '#include <map_fragment>',
  `#include <map_fragment>
  {
    // Shallow harbor turquoise inside Port Hercule / Fontvieille vs deeper Mediterranean cobalt offshore
    float harborProx = exp(-dot(vSeaXZ - vec2(40.0, 180.0), vSeaXZ - vec2(40.0, 180.0)) / (360.0 * 360.0));
    float fontProx = exp(-dot(vSeaXZ - vec2(-380.0, 760.0), vSeaXZ - vec2(-380.0, 760.0)) / (220.0 * 220.0));
    float portierProx = exp(-dot(vSeaXZ - vec2(435.0, -455.0), vSeaXZ - vec2(435.0, -455.0)) / (110.0 * 110.0));
    float shallow = clamp(harborProx + fontProx + portierProx, 0.0, 1.0);
    vec3 deepSea = vec3(0.065, 0.255, 0.365);
    vec3 baySea = vec3(0.115, 0.375, 0.445);
    vec3 stormSea = vec3(0.055, 0.145, 0.195);
    diffuseColor.rgb = mix(deepSea, baySea, shallow * 0.78);
    diffuseColor.rgb = mix(diffuseColor.rgb, stormSea, uWet * 0.56);
    diffuseColor.rgb += vec3(0.08, 0.11, 0.16) * uLightning;
  }`,
).replace(
  '#include <roughnessmap_fragment>',
  `#include <roughnessmap_fragment>
  roughnessFactor = mix(0.14, 0.06, clamp(uWet * 0.6 + uNight * 0.2, 0.0, 1.0));
  `,
).replace(
  '#include <normal_fragment_maps>',
  `#include <normal_fragment_maps>
  {
    float vDist = length(vViewPosition);
    float fade = (1.0 - smoothstep(140.0, 1400.0, vDist));
    if (fade > 0.001) {
      float t = uTime;
      float chop = 1.0 + uRain * 1.45;
      float w1 = sin(vSeaXZ.x * 0.24 + vSeaXZ.y * 0.16 + t * 1.35);
      float w2 = sin(vSeaXZ.x * 0.53 - vSeaXZ.y * 0.42 - t * 1.95);
      float w3 = sin(vSeaXZ.x * 1.15 + vSeaXZ.y * 0.94 + t * 2.65) * 0.55;
      float hWave = (w1 + w2 * 0.72 + w3) * (0.042 * chop * fade);
      if (uRain > 0.05 && vDist < 160.0) {
        vec2 ruv = vSeaXZ * 0.42;
        vec2 cell = floor(ruv);
        vec2 rf = fract(ruv) - 0.5;
        float seed = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
        vec2 jit = vec2(fract(seed * 19.7), fract(seed * 37.3)) * 0.44 - 0.22;
        float phase = fract(t * (1.0 + 0.5 * uRain) + seed);
        float rd = length(rf - jit);
        float ring = sin((rd - phase * 0.38) * 38.0) * exp(-rd * 8.5) * (1.0 - phase) * smoothstep(0.0, 0.08, phase);
        hWave += ring * uRain * (1.0 - smoothstep(45.0, 160.0, vDist)) * 0.08;
      }
      vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
      vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
      float det = dot(sx, r1);
      vec2 dh = vec2(dFdx(hWave), dFdy(hWave));
      normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
    }
  }`,
).replace(
  '#include <emissivemap_fragment>',
  `#include <emissivemap_fragment>
  {
    float duskGlow = max(uNight, uWet * 0.34);
    if (duskGlow > 0.005) {
      float t = uTime;
      // Harbor & Monte-Carlo hillside reflection clusters in (x, z=-n)
      float casino = 1.0 - smoothstep(0.0, 1.0, length((vSeaXZ - vec2(140.0, -80.0)) / vec2(170.0, 220.0)));
      float fairmont = 1.0 - smoothstep(0.0, 1.0, length((vSeaXZ - vec2(375.0, -240.0)) / vec2(140.0, 210.0)));
      float yachts = 1.0 - smoothstep(0.0, 1.0, length((vSeaXZ - vec2(15.0, 210.0)) / vec2(180.0, 165.0)));
      float rocher = 1.0 - smoothstep(0.0, 1.0, length((vSeaXZ - vec2(120.0, 410.0)) / vec2(145.0, 125.0)));
      float fontv = 1.0 - smoothstep(0.0, 1.0, length((vSeaXZ - vec2(-370.0, 740.0)) / vec2(140.0, 130.0)));

      float wave = vSeaXZ.y * 0.88 + t * 0.9 + sin(vSeaXZ.x * 0.21 + vSeaXZ.y * 0.14 - t * 0.7)
                 + 0.65 * sin(vSeaXZ.x * 0.44 - vSeaXZ.y * 0.32 + t * 1.1);
      float streak = smoothstep(0.42, 0.98, sin(wave));
      float breakup = 0.55 + 0.45 * sin(vSeaXZ.x * 0.29 + vSeaXZ.y * 0.58 + 1.4 * sin(vSeaXZ.x * 0.09 + t * 0.4));
      float aa = 1.0 - smoothstep(0.65, 2.5, fwidth(wave));
      float glints = 0.24 + 0.72 * streak * breakup * aa;

      vec3 refCol = casino * vec3(0.095, 0.068, 0.028)
                  + fairmont * vec3(0.085, 0.060, 0.026)
                  + yachts * vec3(0.088, 0.082, 0.068)
                  + rocher * vec3(0.060, 0.052, 0.036)
                  + fontv * vec3(0.072, 0.058, 0.034);
      totalEmissiveRadiance += uNight * glints * refCol;
      // Subtle stormy sky/lightning specular bounce across harbor ripples
      totalEmissiveRadiance += (uWet * 0.022 + uLightning * 0.18) * (0.4 + 0.6 * streak * aa) * vec3(0.45, 0.58, 0.72);
    }
  }`,
)}`;
  };
  mat.customProgramCacheKey = () => 'monaco-med-water-v1';
  return mat;
}

/**
 * Build Mediterranean water surface, vertical non-hidden concrete seawalls (0.0..+2.25 m)
 * along coastlines and harbor quays, and solid 27 OSM pier decks / floating pontoons.
 */
function buildWaterHarborsAndPiers(osmGroup, sceneryGroup, map) {
  // 1. Unified Mediterranean + Harbors water polygon in 'osm' (hidden cleanly when satellite is ON)
  const rawSea = map.seaPoly || [];
  const extendedSea = rawSea.map(([x, n]) => {
    if (n <= -5400) return [x, -6600];
    return [x, n];
  });
  const waterPolys = [
    ...(extendedSea.length >= 3 ? [[closeRing(extendedSea)]] : []),
    ...(map.harbors || []).map((h) => [closeRing(h.p)]),
  ];
  let unifiedWater = waterPolys;
  try {
    if (waterPolys.length > 1) unifiedWater = clipping.union(...waterPolys);
    else if (waterPolys.length === 1) unifiedWater = [waterPolys[0]];
  } catch {
    unifiedWater = waterPolys;
  }

  const waterGeo = triangulateMultiPolyXZ(unifiedWater, 0.0, 0.035);
  if (waterGeo) {
    const waterMesh = new THREE.Mesh(waterGeo, createMonacoWaterMaterial());
    waterMesh.name = 'monaco-mediterranean-water';
    osmGroup.add(asGround(waterMesh, -5));
  }

  // Water point-in-polygon index for seawall mouth detection & road/area avoidance
  const harborItems = (map.harbors || []).map((h) => ({ p: h.p }));
  const harborPolyIdx = polygonIndex(harborItems);
  const seaBBox = extendedSea.length >= 3 ? bounds(extendedSea) : [1, 1, -1, -1];
  const isWaterXZ = (x, z) => {
    const n = -z;
    if (harborPolyIdx(x, n)) return true;
    if (x >= seaBBox[0] && x <= seaBBox[2] && n >= seaBBox[1] && n <= seaBBox[3]) {
      return contains(extendedSea, x, n);
    }
    return false;
  };

  // 2. Non-hidden concrete quay seawalls (0.0..+2.25m) & piers so Satellite view never leaks seabed gaps
  const quayConcreteMat = floodlit(std('#ada79b', { roughness: 0.88, metalness: 0.02 }), 0.22);
  const quayCopingMat = floodlit(std('#c9c3b6', { roughness: 0.80 }), 0.25);
  const pontoonWoodMat = floodlit(std('#9b8264', { roughness: 0.84 }), 0.20);
  const pontoonSkirtMat = floodlit(std('#2c323a', { roughness: 0.72, metalness: 0.15 }), 0.16);
  const bollardMat = floodlit(std('#d5d8de', { roughness: 0.45, metalness: 0.55 }), 0.25);

  const wallBatch = meshBatch(sceneryGroup, { castShadow: true, receiveShadow: true });

  // Deduplicate seawall segments using spatial grid of segment midpoints
  const placedWalls = new Map();
  const addWallSeg = (ax, an, bx, bn, yTop, thick = 0.92, withCoping = true) => {
    const dx = bx - ax;
    const dn = bn - an;
    const len = Math.hypot(dx, dn);
    if (len < 0.8) return;
    const mx = (ax + bx) * 0.5;
    const mn = (an + bn) * 0.5;
    const cellKey = `${Math.round(mx * 0.5)}|${Math.round(mn * 0.5)}`;
    if (placedWalls.has(cellKey)) {
      for (const [ox, on] of placedWalls.get(cellKey)) {
        if (Math.hypot(mx - ox, mn - on) < 1.6) return;
      }
    } else {
      placedWalls.set(cellKey, []);
    }
    placedWalls.get(cellKey).push([mx, mn]);

    const yBottom = -0.55;
    const h = Math.max(1.2, yTop - yBottom);
    const yaw = Math.atan2(dn, dx);
    const m = new THREE.Matrix4()
      .makeTranslation(mx, yBottom + h * 0.5, -mn)
      .multiply(new THREE.Matrix4().makeRotationY(yaw));
    wallBatch.add(quayConcreteMat, new THREE.BoxGeometry(len + 0.35, h, thick).applyMatrix4(m));
    if (withCoping) {
      const mc = new THREE.Matrix4()
        .makeTranslation(mx, yTop + 0.04, -mn)
        .multiply(new THREE.Matrix4().makeRotationY(yaw));
      wallBatch.add(quayCopingMat, new THREE.BoxGeometry(len + 0.4, 0.11, thick + 0.24).applyMatrix4(mc));
    }
  };

  // Harbor perimeter seawalls (skip open harbor mouths where water lies on both sides and len > 35m)
  for (const hb of map.harbors || []) {
    const p = hb.p;
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      const dx = b[0] - a[0];
      const dn = b[1] - a[1];
      const L = Math.hypot(dx, dn);
      if (L < 0.8) continue;
      const mx = (a[0] + b[0]) * 0.5;
      const mn = (a[1] + b[1]) * 0.5;
      const nx = -dn / L;
      const nn = dx / L;
      const wA = isWaterXZ(mx + nx * 5, -(mn + nn * 5));
      const wB = isWaterXZ(mx - nx * 5, -(mn - nn * 5));
      if (wA && wB && L > 35) continue; // Harbor entrance channel
      const landG = Math.max(
        groundAt(mx + nx * 3.5, -(mn + nn * 3.5)),
        groundAt(mx - nx * 3.5, -(mn - nn * 3.5)),
      );
      const yTop = landG > 2.4 ? THREE.MathUtils.clamp(landG, 2.25, 3.6) : 2.25;
      addWallSeg(a[0], a[1], b[0], b[1], yTop);
    }
  }

  // Outer coastline seawalls (including Digue Rainier III outer breakwater & Fontvieille sea wall)
  for (const chain of map.coastlines || []) {
    for (let i = 0; i < chain.length - 1; i++) {
      const a = chain[i];
      const b = chain[i + 1];
      if (Math.max(Math.abs(a[0]), Math.abs(a[1])) > 1420 && Math.max(Math.abs(b[0]), Math.abs(b[1])) > 1420) continue;
      const dx = b[0] - a[0];
      const dn = b[1] - a[1];
      const L = Math.hypot(dx, dn);
      if (L < 0.8) continue;
      const mx = (a[0] + b[0]) * 0.5;
      const mn = (a[1] + b[1]) * 0.5;
      const nx = -dn / L;
      const nn = dx / L;
      const wA = isWaterXZ(mx + nx * 5, -(mn + nn * 5));
      const wB = isWaterXZ(mx - nx * 5, -(mn - nn * 5));
      if (wA && wB && L > 35) continue;
      const landG = Math.max(
        groundAt(mx + nx * 3.5, -(mn + nn * 3.5)),
        groundAt(mx - nx * 3.5, -(mn - nn * 3.5)),
      );
      const yTop = landG > 2.4 ? THREE.MathUtils.clamp(landG, 2.25, 3.6) : 2.25;
      addWallSeg(a[0], a[1], b[0], b[1], yTop);
    }
  }

  // 3. All 27 OSM piers: fixed concrete decks (+2.25m) & floating timber pontoons (+0.85m)
  const fixedPiers = [];
  for (const pier of map.piers || []) {
    if (!pier.p || pier.p.length < 3) continue;
    const shape = new THREE.Shape(pier.p.map(([x, n]) => new THREE.Vector2(x, n)));
    if (pier.floating) {
      const skirt = new THREE.ExtrudeGeometry(shape, { depth: 0.90, bevelEnabled: false });
      skirt.rotateX(-Math.PI / 2);
      skirt.translate(0, -0.35, 0);
      wallBatch.add(pontoonSkirtMat, skirt);

      const deck = new THREE.ExtrudeGeometry(shape, { depth: 0.30, bevelEnabled: false });
      deck.rotateX(-Math.PI / 2);
      deck.translate(0, 0.55, 0);
      wallBatch.add(pontoonWoodMat, deck);

      // Small mooring cleats along pontoon edge
      for (let i = 0; i < pier.p.length; i += 2) {
        const [bx, bn] = pier.p[i];
        wallBatch.box(bollardMat, bx, 0.98, -bn, 0.24, 0.26, 0.24);
      }
    } else {
      fixedPiers.push({ p: pier.p });
      const slab = new THREE.ExtrudeGeometry(shape, { depth: 2.80, bevelEnabled: false });
      slab.rotateX(-Math.PI / 2);
      slab.translate(0, -0.55, 0);
      wallBatch.add(quayConcreteMat, slab);

      // Coping rim around fixed jetty
      for (let i = 0; i < pier.p.length; i++) {
        const a = pier.p[i];
        const b = pier.p[(i + 1) % pier.p.length];
        const dx = b[0] - a[0];
        const dn = b[1] - a[1];
        const len = Math.hypot(dx, dn);
        if (len < 1.5) continue;
        const m = new THREE.Matrix4()
          .makeTranslation((a[0] + b[0]) * 0.5, 2.27, -((a[1] + b[1]) * 0.5))
          .multiply(new THREE.Matrix4().makeRotationY(Math.atan2(dn, dx)));
        wallBatch.add(quayCopingMat, new THREE.BoxGeometry(len + 0.15, 0.10, 0.42).applyMatrix4(m));
      }
    }
  }
  wallBatch.flush();

  const fixedPierIdx = polygonIndex(fixedPiers);
  return { isWaterXZ, fixedPierIdx };
}

/**
 * Illuminated inner concrete lining material for Tunnel Louis II:
 * bright & legible inside both during daytime sun-shadow and dusk/night/storm.
 */
function createTunnelLiningMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.fragmentShader = `uniform float uNight;\n${shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      // Warm continuous overhead LED bounce inside Tunnel Louis II (readable day & night)
      float wash = mix(0.46, 0.96, uNight);
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.00, 0.92, 0.78) * wash;`,
    )}`;
  };
  mat.customProgramCacheKey = () => 'monaco-tunnel-lining-v1';
  return mat;
}

/**
 * Tunnel LED luminaire material: visibly lit 24/7 (daytime baseline + night boost via nightEmissives).
 */
function createTunnelLedMaterial() {
  const mat = lampMat('#fff7e6', '#ffc86e', 2.6, { roughness: 0.25, metalness: 0.05 });
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(1.0, 0.88, 0.62) * 1.35;`,
    );
  };
  mat.customProgramCacheKey = () => 'monaco-tunnel-led-247';
  return mat;
}

/**
 * Build complete Tunnel Louis II structure along track.pts[iN..iS]:
 * - Curved concrete interior lining (±8.2m clear width, >= 5.8m overhead clearance)
 * - Outer structural concrete shell sealing terrain slope cutouts
 * - Dual continuous warm-white/amber ceiling LED strips & wall marker lights
 * - North & South architectural concrete headwall portals, height clearance gantry beams & wing walls
 * - camBuildings covering the tunnel roof deck so orbit camera cannot clip inside from above
 */
function buildTunnelLouisII(sceneryGroup, track, map) {
  const tun = map.landmarks?.tunnel;
  if (!tun) return { camBuildings: [], portalNorth: null, portalSouth: null };

  const [nxCoord, nnCoord] = tun.portalNorth;
  const [sxCoord, snCoord] = tun.portalSouth;
  const iN = track.nearest(nxCoord, -nnCoord);
  const iS = track.nearest(sxCoord, -snCoord);
  const startIdx = Math.min(iN, iS);
  const endIdx = Math.max(iN, iS);

  const innerPos = [];
  const innerCol = [];
  const innerUv = [];
  const innerIdx = [];

  const outerPos = [];
  const outerUv = [];
  const outerIdx = [];

  const ledPos = [];
  const ledUv = [];
  const ledIdx = [];

  // Inner cross-section profile (13 points from right base -> right haunch -> crown -> left haunch -> left base)
  // Guaranteed >= 5.85m clearance above carriageway and >= +-8.2m wall spacing
  const ARCH_STEPS = 8;
  const SPRING_H = 4.35;
  const CROWN_H = 6.35;
  const ROOF_OUTER_H = 7.45;
  const WALL_THICK = 1.05;

  const innerRingSize = 4 + ARCH_STEPS + 1; // 13 verts per station
  const outerRingSize = 4; // right-bot, right-top, left-top, left-bot

  const cDado = new THREE.Color('#646a72');
  const cMid = new THREE.Color('#c8c3b8');
  const cVault = new THREE.Color('#ddd8cd');
  const cTmp = new THREE.Color();

  const stations = endIdx - startIdx + 1;
  for (let s = 0; s < stations; s++) {
    const k = startIdx + s;
    const p = track.pts[k];
    const nor = track.nor[k];
    const hwIn = Math.max(8.2, track.widthAt(k) + 1.85);
    const hwOut = hwIn + WALL_THICK;
    const uDist = (track.dist[k] - track.dist[startIdx]) / 8.0;

    // 1. Inner lining profile: right-bottom (-hwIn) -> right-spring -> arch -> left-spring -> left-bottom (+hwIn)
    const prof = [];
    prof.push([-hwIn, -0.45, cDado]);
    prof.push([-hwIn, 1.15, cDado]);
    for (let a = 0; a <= ARCH_STEPS; a++) {
      const theta = (a / ARCH_STEPS) * Math.PI; // 0 = right (-hwIn), PI = left (+hwIn)
      const lat = -hwIn * Math.cos(theta);
      const h = SPRING_H + (CROWN_H - SPRING_H) * Math.sin(theta);
      const tCol = Math.sin(theta);
      cTmp.copy(cMid).lerp(cVault, tCol);
      prof.push([lat, h, cTmp.clone()]);
    }
    prof.push([hwIn, 1.15, cDado]);
    prof.push([hwIn, -0.45, cDado]);

    for (let v = 0; v < prof.length; v++) {
      const [lat, h, col] = prof[v];
      innerPos.push(p.x + nor.x * lat, p.y + h, p.z + nor.z * lat);
      innerCol.push(col.r, col.g, col.b);
      innerUv.push(uDist, v / (prof.length - 1));
    }

    if (s > 0) {
      const b0 = (s - 1) * innerRingSize;
      const b1 = s * innerRingSize;
      for (let v = 0; v < innerRingSize - 1; v++) {
        innerIdx.push(b0 + v, b1 + v, b0 + v + 1);
        innerIdx.push(b0 + v + 1, b1 + v, b1 + v + 1);
      }
    }

    // 2. Outer concrete shell (covers open-cut sections & seals terrain slope transitions)
    const xR = p.x - nor.x * hwOut;
    const zR = p.z - nor.z * hwOut;
    const xL = p.x + nor.x * hwOut;
    const zL = p.z + nor.z * hwOut;
    const yBotR = Math.min(p.y - 1.2, groundAt(xR, zR) - 1.4);
    const yBotL = Math.min(p.y - 1.2, groundAt(xL, zL) - 1.4);
    const yTop = p.y + ROOF_OUTER_H;

    outerPos.push(
      xR, yBotR, zR,
      xR, yTop, zR,
      xL, yTop, zL,
      xL, yBotL, zL,
    );
    outerUv.push(uDist, 0, uDist, 0.35, uDist, 0.65, uDist, 1);

    if (s > 0) {
      const o0 = (s - 1) * outerRingSize;
      const o1 = s * outerRingSize;
      for (let v = 0; v < outerRingSize - 1; v++) {
        outerIdx.push(o0 + v, o0 + v + 1, o1 + v);
        outerIdx.push(o0 + v + 1, o1 + v + 1, o1 + v);
      }
    }

    // 3. Dual continuous overhead warm-white/amber LED light strips (at lat = +/-4.45 m, h = 5.65 m)
    for (const side of [-1, 1]) {
      const base = ledPos.length / 3;
      const latA = side * 4.25;
      const latB = side * 4.72;
      const hA = 5.78;
      const hB = 5.62;
      ledPos.push(
        p.x + nor.x * latA, p.y + hA, p.z + nor.z * latA,
        p.x + nor.x * latB, p.y + hB, p.z + nor.z * latB,
      );
      ledUv.push(uDist, 0, uDist, 1);
      if (s > 0) {
        const prev = base - 4;
        if (side < 0) {
          ledIdx.push(prev, base, prev + 1, prev + 1, base, base + 1);
        } else {
          ledIdx.push(prev, prev + 1, base, prev + 1, base + 1, base);
        }
      }
    }
  }

  const innerGeo = new THREE.BufferGeometry();
  innerGeo.setAttribute('position', new THREE.Float32BufferAttribute(innerPos, 3));
  innerGeo.setAttribute('color', new THREE.Float32BufferAttribute(innerCol, 3));
  innerGeo.setAttribute('uv', new THREE.Float32BufferAttribute(innerUv, 2));
  innerGeo.setIndex(innerIdx);
  innerGeo.computeVertexNormals();
  const innerMesh = new THREE.Mesh(innerGeo, createTunnelLiningMaterial());
  innerMesh.name = 'monaco-tunnel-louis-ii-lining';
  innerMesh.castShadow = false;
  innerMesh.receiveShadow = true;
  sceneryGroup.add(innerMesh);

  const outerMat = floodlit(std('#a9a59c', { roughness: 0.88, metalness: 0.04, side: THREE.DoubleSide }), 0.24);
  const outerGeo = new THREE.BufferGeometry();
  outerGeo.setAttribute('position', new THREE.Float32BufferAttribute(outerPos, 3));
  outerGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outerUv, 2));
  outerGeo.setIndex(outerIdx);
  outerGeo.computeVertexNormals();
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.name = 'monaco-tunnel-louis-ii-shell';
  outerMesh.castShadow = true;
  outerMesh.receiveShadow = true;
  sceneryGroup.add(outerMesh);

  const ledMat = createTunnelLedMaterial();
  ledMat.side = THREE.DoubleSide;
  const ledGeo = new THREE.BufferGeometry();
  ledGeo.setAttribute('position', new THREE.Float32BufferAttribute(ledPos, 3));
  ledGeo.setAttribute('uv', new THREE.Float32BufferAttribute(ledUv, 2));
  ledGeo.setIndex(ledIdx);
  ledGeo.computeVertexNormals();
  const ledMesh = new THREE.Mesh(ledGeo, ledMat);
  ledMesh.name = 'monaco-tunnel-louis-ii-leds';
  sceneryGroup.add(ledMesh);

  // 4. Concrete pilasters, wall beacon reflectors, North/South Headwall Portals & Wing Walls
  const concreteMat = floodlit(std('#979aa0', { roughness: 0.86 }), 0.24);
  const darkFasciaMat = floodlit(std('#242930', { roughness: 0.72 }), 0.28);
  const hazardTex = canvasTex(256, 32, (c, cw, ch) => {
    c.fillStyle = '#e5b219';
    c.fillRect(0, 0, cw, ch);
    c.fillStyle = '#1d1f23';
    for (let x = -ch; x < cw + ch; x += 32) {
      c.beginPath();
      c.moveTo(x, ch);
      c.lineTo(x + 16, ch);
      c.lineTo(x + 16 + ch, 0);
      c.lineTo(x + ch, 0);
      c.closePath();
      c.fill();
    }
  }, [6, 1]);
  const hazardMat = floodlit(new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.65 }), 0.42);
  const wallLampMat = lampMat('#ffb444', '#ff9b28', 2.2);
  wallLampMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n totalEmissiveRadiance += vec3(1.0, 0.65, 0.22) * 0.75;',
    );
  };
  wallLampMat.customProgramCacheKey = () => 'monaco-tunnel-wall-lamp';

  const detailBatch = meshBatch(sceneryGroup, { castShadow: true, receiveShadow: true });

  // Interior pilasters & amber side guide markers along tunnel walls
  for (let k = startIdx + 4; k <= endIdx - 4; k += 8) {
    const p = track.pts[k];
    const nor = track.nor[k];
    const tan = track.tan[k];
    const hwIn = Math.max(8.2, track.widthAt(k) + 1.85);
    const yaw = Math.atan2(tan.x, tan.z);
    for (const side of [-1, 1]) {
      const mWall = new THREE.Matrix4()
        .makeTranslation(p.x + nor.x * side * (hwIn - 0.14), p.y + 2.15, p.z + nor.z * side * (hwIn - 0.14))
        .multiply(new THREE.Matrix4().makeRotationY(yaw));
      detailBatch.add(concreteMat, new THREE.BoxGeometry(0.28, 4.3, 0.46).applyMatrix4(mWall));

      const mMarker = new THREE.Matrix4()
        .makeTranslation(p.x + nor.x * side * (hwIn - 0.08), p.y + 1.05, p.z + nor.z * side * (hwIn - 0.08))
        .multiply(new THREE.Matrix4().makeRotationY(yaw));
      detailBatch.add(wallLampMat, new THREE.BoxGeometry(0.10, 0.18, 0.36).applyMatrix4(mMarker));
    }
  }

  // Headwall Portals + Wing Walls at North (startIdx, facing -tan) and South (endIdx, facing +tan)
  const buildPortal = (kIdx, outSign, labelText) => {
    const p = track.pts[kIdx];
    const nor = track.nor[kIdx];
    const tan = track.tan[kIdx];
    const outDir = tan.clone().multiplyScalar(outSign).setY(0).normalize();
    const rightDir = new THREE.Vector3(outDir.z, 0, -outDir.x); // +X in portal frame
    const yaw = Math.atan2(outDir.x, outDir.z); // +Z faces outDir
    const hwIn = Math.max(8.2, track.widthAt(kIdx) + 1.85);
    const clearW = hwIn * 2;
    const pierW = 1.95;
    const depth = 2.6;
    const clearH = 6.0;
    const headTopH = 8.4;

    const xform = (geo, lx, ly, lz) => {
      const m = new THREE.Matrix4()
        .makeTranslation(p.x, p.y, p.z)
        .multiply(new THREE.Matrix4().makeRotationY(yaw))
        .multiply(new THREE.Matrix4().makeTranslation(lx, ly, lz));
      return geo.applyMatrix4(m);
    };

    // Left & right headwall abutments
    for (const sx of [-1, 1]) {
      const xPier = sx * (hwIn + pierW * 0.5);
      const px = p.x + rightDir.x * xPier;
      const pz = p.z + rightDir.z * xPier;
      const yFoot = Math.min(p.y - 1.8, groundAt(px, pz) - 1.8);
      const hPier = (p.y + headTopH) - yFoot;
      detailBatch.add(
        concreteMat,
        xform(new THREE.BoxGeometry(pierW, hPier, depth), xPier, (yFoot - p.y) + hPier * 0.5, 0),
      );
      // Portal corner vertical beacon light
      detailBatch.add(
        wallLampMat,
        xform(new THREE.BoxGeometry(0.24, 1.4, 0.16), sx * (hwIn + 0.55), 4.6, depth * 0.5 + 0.08),
      );
    }

    // Upper headwall lintel + fascia
    const lintelH = headTopH - clearH;
    detailBatch.add(
      concreteMat,
      xform(new THREE.BoxGeometry(clearW + pierW * 2 + 0.6, lintelH, depth), 0, clearH + lintelH * 0.5, 0),
    );
    detailBatch.add(
      darkFasciaMat,
      xform(new THREE.BoxGeometry(clearW + 1.2, 1.15, 0.22), 0, clearH + 0.92, depth * 0.5 + 0.06),
    );
    // Yellow/black clearance warning beam along lintel soffit
    detailBatch.add(
      hazardMat,
      xform(new THREE.BoxGeometry(clearW + 0.4, 0.34, 0.24), 0, clearH - 0.12, depth * 0.5 + 0.08),
    );

    // Architectural name plaque
    const plaque = sign(labelText, 12.6, 1.05, '#19222b');
    const pm = new THREE.Matrix4()
      .makeTranslation(p.x, p.y, p.z)
      .multiply(new THREE.Matrix4().makeRotationY(yaw))
      .multiply(new THREE.Matrix4().makeTranslation(0, clearH + 0.95, depth * 0.5 + 0.19));
    plaque.applyMatrix4(pm);
    sceneryGroup.add(plaque);

    // Flared monolithic concrete retaining wing walls extending 22m outward without gaps
    const wingLen = 22;
    const segs = 6;
    const wingThick = 0.92;
    for (const sx of [-1, 1]) {
      const wPos = [];
      const wIdx = [];
      for (let s = 0; s <= segs; s++) {
        const tFrac = s / segs;
        const dm = tFrac * wingLen + depth * 0.48;
        const latC = sx * (hwIn + pierW * 0.48 + tFrac * 2.8);
        const latIn = latC - sx * wingThick * 0.5;
        const latOut = latC + sx * wingThick * 0.5;
        const xIn = p.x + outDir.x * dm + rightDir.x * latIn;
        const zIn = p.z + outDir.z * dm + rightDir.z * latIn;
        const xOut = p.x + outDir.x * dm + rightDir.x * latOut;
        const zOut = p.z + outDir.z * dm + rightDir.z * latOut;
        const gLocal = groundAt((xIn + xOut) * 0.5, (zIn + zOut) * 0.5);
        const yBot = Math.min(p.y - 1.5, gLocal - 1.6);
        const yWingTop = THREE.MathUtils.lerp(p.y + headTopH - 0.35, Math.max(p.y + 1.5, gLocal + 0.65), tFrac);
        wPos.push(
          xIn, yBot, zIn,
          xIn, yWingTop, zIn,
          xOut, yWingTop, zOut,
          xOut, yBot, zOut,
        );
        if (s > 0) {
          const b0 = (s - 1) * 4;
          const b1 = s * 4;
          for (let v = 0; v < 4; v++) {
            const vn = (v + 1) % 4;
            wIdx.push(b0 + v, b1 + v, b0 + vn, b0 + vn, b1 + v, b1 + vn);
          }
        }
      }
      const bEnd = segs * 4;
      wIdx.push(0, 2, 1, 0, 3, 2, bEnd, bEnd + 1, bEnd + 2, bEnd, bEnd + 2, bEnd + 3);
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      wg.setIndex(wIdx);
      const wng = wg.toNonIndexed();
      wng.computeVertexNormals();
      wng.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(wng.attributes.position.count * 2), 2));
      detailBatch.add(concreteMat, wng);
    }
    return {
      x: p.x,
      y: p.y,
      z: p.z,
      n: -p.z,
      idx: kIdx,
      pos: p.clone(),
      outDir,
      nor: nor.clone(),
    };
  };

  const portalNorth = buildPortal(startIdx, -1, 'TUNNEL LOUIS II · ENTRÉE NORD');
  const portalSouth = buildPortal(endIdx, 1, 'TUNNEL LOUIS II · SORTIE PORT HERCULE');
  detailBatch.flush();

  // 5. Camera collision slabs covering the tunnel roof deck (prevents orbit camera clipping inside from top)
  const camBuildings = [];
  const stepSpan = 6;
  const HALF_CAM_W = 9.8;
  for (let k = startIdx; k < endIdx; k += stepSpan) {
    const k2 = Math.min(endIdx, k + stepSpan);
    const pA = track.pts[k];
    const pB = track.pts[k2];
    const nA = track.nor[k];
    const nB = track.nor[k2];
    const tA = track.tan[k];
    const tB = track.tan[k2];
    const padA = k === startIdx ? -2.5 : -0.6;
    const padB = k2 === endIdx ? 2.5 : 0.6;
    const ax = pA.x + tA.x * padA;
    const az = pA.z + tA.z * padA;
    const bx = pB.x + tB.x * padB;
    const bz = pB.z + tB.z * padB;

    const poly = [
      ax - nA.x * HALF_CAM_W, -(az - nA.z * HALF_CAM_W),
      bx - nB.x * HALF_CAM_W, -(bz - nB.z * HALF_CAM_W),
      bx + nB.x * HALF_CAM_W, -(bz + nB.z * HALF_CAM_W),
      ax + nA.x * HALF_CAM_W, -(az + nA.z * HALF_CAM_W),
    ];
    let roofH = Math.max(pA.y, pB.y) + ROOF_OUTER_H + 0.35;
    const roofLo = Math.max(1.0, Math.min(pA.y, pB.y) + CROWN_H - 0.15);
    if (k === startIdx || k2 === endIdx) roofH = Math.max(roofH, Math.max(pA.y, pB.y) + 8.6);
    for (let m = k; m <= k2; m++) {
      roofH = Math.max(roofH, groundAt(track.pts[m].x, track.pts[m].z) + 0.4);
    }
    camBuildings.push({ p: poly, m: roofLo, h: roofH });
  }

  return { camBuildings, portalNorth, portalSouth, startIdx, endIdx };
}

/**
 * Triangulate an [x, n] polygon onto terrain.js's exact grid diagonal (u + v <= 1)
 * using polygon-clipping, skipping water cells cleanly.
 */
function terrainPolyGeo(ring, yAtXZ, isBlockedCell, baseStep = 5) {
  if (!ring || ring.length < 3) return null;
  const [x0, n0, x1, n1] = bounds(ring);
  const spanArea = Math.max(1, (x1 - x0) * (n1 - n0));
  const step = Math.max(baseStep, Math.ceil(Math.sqrt(spanArea / 1200)));
  const gxN = Math.max(1, Math.ceil((x1 - x0) / step));
  const gnN = Math.max(1, Math.ceil((n1 - n0) / step));

  const closedRing = closeRing(ring);
  const polyClip = [[closedRing]];

  const pos = [];
  const uvs = [];
  const idx = [];
  const pushV = (x, n) => {
    const z = -n;
    const i = pos.length / 3;
    pos.push(x, yAtXZ(x, z), z);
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
      if (isBlockedCell && isBlockedCell((ax + bx) * 0.5, -(an + bn) * 0.5)) continue;

      const c00 = contains(ring, ax, an);
      const c10 = contains(ring, bx, an);
      const c11 = contains(ring, bx, bn);
      const c01 = contains(ring, ax, bn);

      if (c00 && c10 && c11 && c01) {
        const i00 = pushV(ax, an);
        const i10 = pushV(bx, an);
        const i11 = pushV(bx, bn);
        const i01 = pushV(ax, bn);
        idx.push(i00, i10, i01, i10, i11, i01);
        continue;
      }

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
        for (const pt of ptsAll) pushV(pt.x, pt.y);
        for (const [a, b, c] of tris) idx.push(base + a, base + b, base + c);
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

function terrainDiskGeo(cx, cz, radius, yAt, sides = 6) {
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
  const { offset = 0, dashed = false, endpointDiskRadius = 0, endpointClear = null, uvMetres = 8 } = opts;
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
    if (path.total < 0.25) return;
    if (dashed && path.total < 14) return;
    const half = width * 0.5;
    const skip = dashed
      ? (i) => Math.min(path.dist[i], path.total - path.dist[i]) < 4.0 || (path.dist[i] % 10) > 5.0
      : undefined;
    const g = ribbon(path, {
      offA: offset + half,
      offB: offset - half,
      uv: uvMetres,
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
  const out = safeMerge(geos);
  return out;
}

/**
 * Build paved urban plazas, parking lots, and Monte Carlo / Beausoleil continuous road network
 * (major arterials, minor streets, coastal promenades, and stone hillside steps),
 * keeping roads above Tunnel Louis II overburden intact while strictly avoiding open-air track,
 * pit lane, tunnel bore level, and harbor water.
 */
function buildRoadsAndPlazas(osmGroup, map, track, { startIdx, endIdx, isWaterXZ, fixedPierIdx }) {
  const trackIndex = indexPath(track.pts, true, 32);
  const pitPts = (map.pit || []).map(([x, n]) => V(x, n));
  const pitIndex = indexPath(pitPts, false, 24);

  const isAboveTunnel = (th, x, z) => {
    const idxMod = th.i % track.N;
    if (idxMod >= startIdx + 2 && idxMod <= endIdx - 2) {
      return groundAt(x, z) > th.height + 6.5;
    }
    return false;
  };

  const makeTrackClearAt = (roadHalfW = 0) => (x, z) => {
    if (isWaterXZ(x, z) && !fixedPierIdx(x, -z)) return true;
    const th = trackIndex(x, z);
    if (th && th.d < track.widthAt(th.i % track.N) + 1.8 + roadHalfW * 0.55) {
      if (!isAboveTunnel(th, x, z)) return true;
    }
    const ph = pitIndex(x, z);
    if (ph && ph.d < 4.8 + roadHalfW * 0.35) return true;
    return false;
  };

  // Build open-air track & pit exclusion polygons for clean plaza/parking clipping
  const buildSwath = (pts, halfWFn) => {
    const left = [];
    const right = [];
    for (let i = 0; i < pts.length; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[Math.min(pts.length - 1, i + 1)];
      const t = new THREE.Vector3().subVectors(p1, p0).setY(0).normalize();
      const n = new THREE.Vector3(t.z, 0, -t.x);
      const hw = halfWFn(i);
      left.push([pts[i].x + n.x * hw, -(pts[i].z + n.z * hw)]);
      right.push([pts[i].x - n.x * hw, -(pts[i].z - n.z * hw)]);
    }
    const ring = [...left, ...right.reverse()];
    return ring.length >= 3 ? [[closeRing(ring)]] : null;
  };

  // Split track into non-underground segments so plazas sitting on Tunnel Louis II roof aren't clipped
  const clipSwaths = [];
  const openSwathPts = [];
  const openSwathHW = [];
  for (let i = 0; i < track.N; i++) {
    const inTunRoof = i >= startIdx + 2 && i <= endIdx - 2 && groundAt(track.pts[i].x, track.pts[i].z) > track.pts[i].y + 6.5;
    if (!inTunRoof) {
      openSwathPts.push(track.pts[i]);
      openSwathHW.push(track.widthAt(i) + 1.8);
    } else if (openSwathPts.length > 1) {
      const s = buildSwath(openSwathPts, (k) => openSwathHW[k]);
      if (s) clipSwaths.push(s);
      openSwathPts.length = 0;
      openSwathHW.length = 0;
    }
  }
  if (openSwathPts.length > 1) {
    const s = buildSwath(openSwathPts, (k) => openSwathHW[k]);
    if (s) clipSwaths.push(s);
  }
  if (pitPts.length > 1) {
    const s = buildSwath(pitPts, () => 4.9);
    if (s) clipSwaths.push(s);
  }

  // Paved plazas & parking areas
  const pavedGeos = [];
  const parkingGeos = [];
  const waterCellBlocked = (x, z) => isWaterXZ(x, z) && !fixedPierIdx(x, -z);
  const surfaceYAt = (yOff) => (x, z) => {
    const g = groundAt(x, z);
    return (fixedPierIdx(x, -z) ? Math.max(g, 2.25) : g) + yOff;
  };

  for (const area of map.areas || []) {
    if (area.kind !== 'paved' && area.kind !== 'parking') continue;
    if (!area.p || area.p.length < 3) continue;

    // Check if bounding box is close to any track/pit swath before invoking polygon-clipping
    const [ax0, an0, ax1, an1] = bounds(area.p);
    let nearCircuit = false;
    for (let i = 0; i < track.N; i += 4) {
      const tx = track.pts[i].x;
      const tn = -track.pts[i].z;
      if (tx >= ax0 - 20 && tx <= ax1 + 20 && tn >= an0 - 20 && tn <= an1 + 20) {
        nearCircuit = true;
        break;
      }
    }
    if (!nearCircuit) {
      for (const p of pitPts) {
        if (p.x >= ax0 - 15 && p.x <= ax1 + 15 && -p.z >= an0 - 15 && -p.z <= an1 + 15) {
          nearCircuit = true;
          break;
        }
      }
    }

    let rings = [area.p];
    if (nearCircuit && clipSwaths.length) {
      try {
        const diff = clipping.difference([[closeRing(area.p)]], ...clipSwaths);
        rings = [];
        for (const multi of diff) {
          const outer = multi[0]?.slice(0, -1);
          if (outer && outer.length >= 3 && ringAreaAbs(outer) >= 4.0) rings.push(outer);
        }
      } catch {
        rings = [area.p];
      }
    }

    const yOff = area.kind === 'paved' ? 0.11 : 0.09;
    const targetList = area.kind === 'paved' ? pavedGeos : parkingGeos;
    for (const r of rings) {
      const g = terrainPolyGeo(r, surfaceYAt(yOff), waterCellBlocked, 6);
      if (g) targetList.push(g);
    }
  }

  if (pavedGeos.length) {
    const merged = safeMerge(pavedGeos);
    if (merged) {
      const mat = groundDetail(
        floodlit(std('#beb7a8', { roughness: 0.90, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 0.24),
        'gravel',
        { size: 4, k: 0.28, mk: 0.10 },
      );
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = 'monaco-paved-plazas';
      osmGroup.add(asGround(mesh, -3.8));
    }
  }
  if (parkingGeos.length) {
    const merged = safeMerge(parkingGeos);
    if (merged) {
      const mat = groundDetail(
        floodlit(std('#5d626a', { roughness: 0.93, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 0.22),
        'asphalt',
        { size: 4, k: 0.42, mk: 0.14 },
      );
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = 'monaco-parking';
      osmGroup.add(asGround(mesh, -3.6));
    }
  }

  // City road network grouped by road hierarchy
  const buckets = {
    majorAsphalt: [],
    minorAsphalt: [],
    footpath: [],
    steps: [],
    markings: [],
  };

  for (const r of map.roads || []) {
    if (!r.p || r.p.length < 2) continue;
    const isMajor = r.kind === 'primary' || r.kind === 'secondary';
    const isSteps = r.kind === 'steps';
    const isFoot = r.kind === 'footway' || r.kind === 'path' || r.kind === 'pedestrian' || r.kind === 'cycleway';
    const pts = sampleLine(r.p, isFoot || isSteps ? 3.2 : 2.4);
    if (pts.length < 2) continue;

    const minW = isMajor ? 7.2 : (isFoot || isSteps) ? 2.2 : 4.4;
    const w = Math.max(minW, r.w || minW);
    const yOff = isSteps ? 0.19 : isFoot ? 0.17 : isMajor ? 0.23 : 0.21;
    const yAt = surfaceYAt(yOff);

    const roadClearAt = makeTrackClearAt(w * 0.5);

    const g = buildSegmentedRibbon(
      pts,
      w,
      yAt,
      roadClearAt,
      {
        uvMetres: isSteps ? 1.4 : 8,
        endpointDiskRadius: !isFoot && !isSteps && w >= 4.0 ? w * 0.46 : 0,
        endpointClear: roadClearAt,
      },
    );
    if (!g) continue;

    if (isSteps) buckets.steps.push(g);
    else if (isFoot) buckets.footpath.push(g);
    else if (isMajor) buckets.majorAsphalt.push(g);
    else buckets.minorAsphalt.push(g);

    if (!isFoot && !isSteps && (isMajor || w >= 6.8)) {
      const yMark = surfaceYAt(yOff + 0.03);
      for (const side of [-1, 1]) {
        const edgeG = buildSegmentedRibbon(pts, 0.15, yMark, roadClearAt, { offset: side * (w * 0.5 - 0.24) });
        if (edgeG) buckets.markings.push(edgeG);
      }
      const dashG = buildSegmentedRibbon(pts, 0.15, yMark, roadClearAt, { dashed: true });
      if (dashG) buckets.markings.push(dashG);
    }
  }

  const roadDefs = [
    ['majorAsphalt', 'monaco-roads-major', '#6b717a', 'asphalt', -2.3],
    ['minorAsphalt', 'monaco-roads-minor', '#818790', 'asphalt', -2.4],
    ['footpath', 'monaco-roads-footpaths', '#c8c1b3', 'gravel', -2.75],
  ];
  for (const [key, name, col, detailKind, order] of roadDefs) {
    const merged = safeMerge(buckets[key]);
    if (!merged) continue;
    const mat = groundDetail(
      floodlit(std(col, { roughness: 0.90, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 0.26),
      detailKind,
      { size: 3.5, k: 0.34, mk: 0.09 },
    );
    const m = new THREE.Mesh(merged, mat);
    m.name = name;
    osmGroup.add(asGround(m, order));
  }

  // Travertine stepped stone stair texture for Monaco's hillside staircases
  const stepsMerged = safeMerge(buckets.steps);
  if (stepsMerged) {
    const stairTex = canvasTex(64, 64, (c, cw, ch) => {
      c.fillStyle = '#cfc8b9';
      c.fillRect(0, 0, cw, ch);
      for (let x = 0; x < cw; x += 16) {
        c.fillStyle = '#a49d8f';
        c.fillRect(x, 0, 4, ch);
        c.fillStyle = '#ddd7c9';
        c.fillRect(x + 4, 0, 3, ch);
      }
    }, [1, 1]);
    const stairMat = floodlit(new THREE.MeshStandardMaterial({
      map: stairTex, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }), 0.25);
    const m = new THREE.Mesh(stepsMerged, stairMat);
    m.name = 'monaco-roads-steps';
    osmGroup.add(asGround(m, -2.7));
  }

  const markingsMerged = safeMerge(buckets.markings);
  if (markingsMerged) {
    const mat = floodlit(std('#eef0f2', { roughness: 0.80, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), 0.38);
    const m = new THREE.Mesh(markingsMerged, mat);
    m.name = 'monaco-road-markings';
    osmGroup.add(asGround(m, -2.15));
  }
}

/**
 * Build Monaco Mediterranean sea/harbors water + seawalls + 27 piers,
 * Tunnel Louis II complete concrete lining/shell/LEDs/portals,
 * and continuous urban road/plaza network.
 */
export function buildTunnelAndRoads(scene, track, map) {
  const osmGroup = getOsmGroup(scene);
  const sceneryGroup = new THREE.Group();
  sceneryGroup.name = 'monaco-tunnel-harbor';
  scene.add(sceneryGroup);

  const waterCtx = buildWaterHarborsAndPiers(osmGroup, sceneryGroup, map);
  const tunnelRes = buildTunnelLouisII(sceneryGroup, track, map);
  buildRoadsAndPlazas(osmGroup, map, track, {
    startIdx: tunnelRes.startIdx,
    endIdx: tunnelRes.endIdx,
    isWaterXZ: waterCtx.isWaterXZ,
    fixedPierIdx: waterCtx.fixedPierIdx,
  });

  return {
    camBuildings: tunnelRes.camBuildings,
    portalNorth: tunnelRes.portalNorth,
    portalSouth: tunnelRes.portalSouth,
  };
}

// 2026 F1 Grand Prix de Monaco (Circuit de Monaco, Monte Carlo) grandstands,
// Port Hercule pier stands, Le Rocher General Admission cliffside terraces,
// retaining foundations, elevated support columns, and distant carpet LODs.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildGrandstands } from '../../grandstand-kit.js';
import { contains } from '../../circuit-kit.js';
import { groundDetail } from '../../textures.js';
import { TIER, tint } from '../../palette.js';
import { floodlit, std, V } from '../../util.js';
import { groundAt } from './terrain.js';
import catalog from './stands-catalog.json';
import layout from './stand-layout.json';
import mapData from './map-data.json';

export const GATES = catalog.event.gates;

const ZONE_COLOR = {
  premier: TIER.premier,
  gold: TIER.gold,
  blue: TIER.blue,
  teal: TIER.teal,
  grass: TIER.grass,
  vip: TIER.vip,
};

const ZONE_NAME = {
  premier: ['旗舰看台区', 'Premier Grandstands'],
  gold: ['黄金观赛区', 'Gold Grandstands'],
  blue: ['港湾蓝色区', 'Harbor Blue Stands'],
  teal: ['阶梯观赛台', 'Terraced Viewing'],
  grass: ['巨岩自由观赛区', 'Le Rocher General Admission'],
  vip: ['围场贵宾区', 'VIP Hospitality'],
};

const SUBZONE_COLORS = {
  'B-STD': tint(TIER.premier, -0.05),
  'B-GOLD': TIER.premier,
  K12: tint(TIER.gold, -0.05),
  K36: TIER.gold,
  KGOLD: TIER.premier,
  'L-STD': TIER.gold,
  'L-GOLD': TIER.premier,
  'O-BASSO': TIER.blue,
  'O-ALTO': tint(TIER.blue, 0.09),
  'T-LOWER': TIER.gold,
  'T-UPPER': TIER.premier,
};

const CAT_BY_CODE = Object.fromEntries(catalog.stands.map((s) => [s.code, s]));

function zoneKeyForCatalogZone(standCode, zoneCode) {
  const prefix = `${standCode}-`;
  return zoneCode.startsWith(prefix) ? zoneCode.slice(prefix.length) : zoneCode;
}

function buildZonesMap(cat) {
  const baseHex = ZONE_COLOR[cat.accessZone] || TIER.blue;
  const out = {};
  for (const z of cat.zones) {
    const key = zoneKeyForCatalogZone(cat.code, z.code);
    const hasPrice = z.price != null;
    const isDynamic = cat.code === 'X1' || cat.code === 'X2';
    const isGA = cat.kind === 'general-admission';
    out[key] = {
      key,
      code: z.code,
      name: z.name,
      nameEn: z.nameEn,
      color: SUBZONE_COLORS[z.code] || baseHex,
      price: z.price,
      priceRange: Boolean(z.priceRange || cat.priceRange),
      tag: isDynamic ? '2026 参考' : isGA ? 'GA 参考' : hasPrice ? '2026 官价' : '参考价',
      tagEn: isDynamic ? '2026 ref.' : isGA ? 'GA ref.' : hasPrice ? '2026 official' : 'Reference',
      note: isGA
        ? '2026 摩纳哥大奖赛 Le Rocher 自由观赛参考口径（周日 €130 / 三日约 €250）'
        : isDynamic
          ? '2026 摩纳哥大奖赛三日参考口径（EUR）；X1/X2 随 ACM 街道规划动态调整'
          : '2026 摩纳哥大奖赛三日周末票参考价（EUR）',
      noteEn: isGA
        ? '2026 Monaco GP Le Rocher GA reference (~€250 3-day / €130 Sunday)'
        : isDynamic
          ? '2026 Monaco GP 3-day reference (EUR); X1/X2 subject to ACM reconfiguration'
          : '2026 Monaco GP 3-day weekend reference (EUR)',
      priceBasis: z.priceBasis || cat.priceBasis,
      roof: Boolean(z.covered),
      covered: Boolean(z.covered),
      bench: false,
    };
  }
  return out;
}

function accessLabels(cat) {
  const [zhZone, enZone] = ZONE_NAME[cat.accessZone] || ['', ''];
  return {
    access: zhZone ? `${cat.gateZh} · ${zhZone}` : cat.gateZh,
    accessEn: enZone ? `${cat.gate} · ${enZone}` : cat.gate,
  };
}

function tierY(item, x, z) {
  const g = item.baseGrade;
  const off = g ? g.dx * (x - g.x) + g.dz * (z - g.z) : 0;
  return (item.baseY ?? groundAt(x, z)) + off;
}

function toSeatSpec(item) {
  const catCode = item.family || item.code;
  const cat = CAT_BY_CODE[catCode];
  if (!cat) throw new Error(`Missing catalog entry for Monaco stand "${catCode}"`);
  const zones = buildZonesMap(cat);
  const firstZone = Object.values(zones)[0];
  const acc = accessLabels(cat);
  const isGrouped = Boolean(item.family);

  const spec = {
    id: `MC-${item.code}`,
    code: item.code,
    name: cat.name,
    nameEn: cat.nameEn,
    type: 'seats',
    kind: cat.kind,
    turns: cat.turns,
    turnsEn: cat.turnsEn,
    side: cat.side,
    color: ZONE_COLOR[cat.accessZone] || TIER.blue,
    covered: Boolean(item.covered),
    bench: Boolean(item.bench),
    schematic: true,
    gate: cat.gateZh,
    gateEn: cat.gate,
    access: acc.access,
    accessEn: acc.accessEn,
    priceBasis: cat.priceBasis,
    desc: cat.desc,
    descEn: cat.descEn,
    polygon: item.polygon,
    target: item.target,
    viewAt: item.target,
    baseY: item.baseY,
    baseGrade: item.baseGrade,
    zones: isGrouped ? { g: firstZone, ...zones } : { g: firstZone },
  };

  if (item.arc && item.polygon?.length >= item.arc.length * 2) {
    const m = item.arc.length;
    const n = item.polygon.length;
    spec.depth = item.depth;
    spec.regularSweep = true;
    spec.curveOutline = [
      Array.from({ length: m }, (_, i) => i),
      Array.from({ length: n - m }, (_, i) => n - 1 - i),
    ];
  }

  if (item.subsectionBounds?.length) {
    spec.subsectionBounds = item.subsectionBounds;
    spec.fractionalSubsectionDepth = true;
  }
  if (item.section) spec.section = item.section;
  if (isGrouped) {
    spec.family = item.family;
    spec.familyId = `MC-${item.family}`;
    spec.familyCode = item.family;
    spec.familyLabel = [cat.name, cat.nameEn];
    spec.familyTurns = [cat.turns, cat.turnsEn];
    spec.familyZones = zones;
    spec.groupedDesc = cat.desc;
    spec.groupedDescEn = cat.descEn;
  }
  if (item.overviewEye) spec.overviewEye = item.overviewEye;
  if (item.seatingEye) spec.seatingEye = item.seatingEye;
  if (item.blockMaxDist) spec.blockMaxDist = item.blockMaxDist;

  return spec;
}

export function standPlans(track, map = mapData) {
  void track;
  void map;
  return layout.filter((item) => item.type === 'seats').map(toSeatSpec);
}

const PIER_CODES = new Set(['N', 'O-BASSO', 'P']);
const ELEVATED_CODES = new Set(['O-ALTO', 'T-UPPER']);

/**
 * Concrete retaining plinths for hillside/quay grandstands and deep pier walls for
 * Port Hercule pier stands (N, O-Basso, P), plus elevated structural columns under
 * O-Alto and T-Upper so no stand floats over terrain slopes or harbor edges.
 */
function buildStandFoundations(scene, seatItems) {
  const plinthGeos = [];
  const steelGeos = [];

  for (const item of seatItems) {
    const poly = item.polygon;
    if (!poly || poly.length < 3) continue;

    if (ELEVATED_CODES.has(item.code)) {
      // Support piers/columns dropping from elevated deck underside down to quay/pier top
      const nPts = poly.length;
      const deckFloor = item.code === 'O-ALTO' ? 2.15 : 2.30;
      const colR = 0.28;
      // Perimeter columns every ~7 m along front and rear edges + interior mid-posts
      for (let i = 0; i < nPts; i++) {
        const [ax, an] = poly[i];
        const [bx, bn] = poly[(i + 1) % nPts];
        const segLen = Math.hypot(bx - ax, bn - an);
        const steps = Math.max(1, Math.round(segLen / 7.0));
        for (let s = 0; s <= steps; s++) {
          if (s === steps && i === nPts - 1) continue;
          const u = s / steps;
          const px = ax + (bx - ax) * u;
          const pn = an + (bn - an) * u;
          const pz = -pn;
          const top = tierY(item, px, pz) + 0.16;
          const bot = Math.min(deckFloor, groundAt(px, pz)) - 0.8;
          const h = Math.max(1.0, top - bot);
          steelGeos.push(new THREE.BoxGeometry(colR * 2, h, colR * 2).translate(px, bot + h * 0.5, pz));
        }
      }
      // Subtle under-deck concrete soffit fascia around elevated tier
      const shape = new THREE.Shape();
      poly.forEach(([px, pn], idx) => (idx ? shape.lineTo(px, pn) : shape.moveTo(px, pn)));
      shape.closePath();
      const soffit = new THREE.ExtrudeGeometry(shape, { depth: 0.36, bevelEnabled: false });
      soffit.rotateX(-Math.PI / 2);
      soffit.translate(0, item.baseY - 0.08, 0);
      soffit.deleteAttribute('uv');
      plinthGeos.push(soffit);
      continue;
    }

    const isPier = PIER_CODES.has(item.code);
    const nPts = poly.length;
    const pos = [];
    const idx = [];
    for (let i = 0; i < nPts; i++) {
      const [ax, an] = poly[i];
      const [bx, bn] = poly[(i + 1) % nPts];
      const az = -an;
      const bz = -bn;
      const segLen = Math.hypot(bx - ax, bn - an);
      const steps = Math.max(1, Math.ceil(segLen / 8));
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps;
        const t1 = (s + 1) / steps;
        const x0 = ax + (bx - ax) * t0;
        const z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1;
        const z1 = az + (bz - az) * t1;

        const top0 = tierY(item, x0, z0) + 0.14;
        const top1 = tierY(item, x1, z1) + 0.14;
        const bot0 = isPier ? -2.0 : Math.min(groundAt(x0, z0), top0) - 1.25;
        const bot1 = isPier ? -2.0 : Math.min(groundAt(x1, z1), top1) - 1.25;

        const base = pos.length / 3;
        pos.push(
          x0, top0, z0,
          x1, top1, z1,
          x1, bot1, z1,
          x0, bot0, z0,
        );
        idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      plinthGeos.push(g);
    }
  }

  if (plinthGeos.length) {
    const nonIdx = plinthGeos.map((g) => (g.index ? g.toNonIndexed() : g));
    const merged = mergeGeometries(nonIdx, false);
    plinthGeos.forEach((g) => g.dispose());
    nonIdx.forEach((g) => g.dispose());
    const mat = floodlit(
      std('#6a6c68', { roughness: 0.9, metalness: 0.04, side: THREE.DoubleSide }),
      0.18,
    );
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = 'monaco-stand-foundations';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  if (steelGeos.length) {
    const nonIdx = steelGeos.map((g) => (g.index ? g.toNonIndexed() : g));
    const merged = mergeGeometries(nonIdx, false);
    steelGeos.forEach((g) => g.dispose());
    nonIdx.forEach((g) => g.dispose());
    const mat = floodlit(std('#59626a', { roughness: 0.56, metalness: 0.45 }), 0.22);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = 'monaco-elevated-columns';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
}

/**
 * Grouped stands (MC-B, MC-K, MC-L, MC-O, MC-T) receive an empty Object3D carpet from
 * groupFamilies(); populate a real color-coded low-LOD carpet mesh from seat rows.
 */
function buildGroupedCarpet(scene, stand) {
  const seats = stand.seats || [];
  const baseArr = stand.base;
  const rotArr = stand.rot;
  if (!seats.length || !baseArr?.length || !rotArr?.length) return;

  const pos = [];
  const col = [];
  const idx = [];
  const tmpC = new THREE.Color();

  const emitSpan = (i0, i1, zone) => {
    const zInfo = stand.spec.zones[zone];
    tmpC.set(zInfo?.color || stand.spec.color || TIER.blue).convertSRGBToLinear();

    const r0 = rotArr[i0];
    const r1 = rotArr[i1];
    const o0x = Math.sin(r0);
    const o0z = Math.cos(r0);
    const t0x = Math.cos(r0);
    const t0z = -Math.sin(r0);

    const o1x = Math.sin(r1);
    const o1z = Math.cos(r1);
    const t1x = Math.cos(r1);
    const t1z = -Math.sin(r1);

    const ax = baseArr[i0 * 3] - t0x * 0.28;
    const ay = baseArr[i0 * 3 + 1] + 0.45;
    const az = baseArr[i0 * 3 + 2] - t0z * 0.28;
    const bx = baseArr[i1 * 3] + t1x * 0.28;
    const by = baseArr[i1 * 3 + 1] + 0.45;
    const bz = baseArr[i1 * 3 + 2] + t1z * 0.28;

    const halfD = 0.44;
    const b = pos.length / 3;
    pos.push(
      ax - o0x * halfD, ay, az - o0z * halfD,
      bx - o1x * halfD, by, bz - o1z * halfD,
      bx + o1x * halfD, by, bz + o1z * halfD,
      ax + o0x * halfD, ay, az + o0z * halfD,
    );
    for (let k = 0; k < 4; k++) col.push(tmpC.r, tmpC.g, tmpC.b);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };

  let spanStart = 0;
  let spanCount = 1;
  for (let i = 1; i <= seats.length; i++) {
    let cont = false;
    if (i < seats.length && spanCount < 14) {
      const prev = seats[i - 1];
      const cur = seats[i];
      if (cur.part === prev.part && cur.row === prev.row && cur.zone === prev.zone) {
        const dx = baseArr[i * 3] - baseArr[(i - 1) * 3];
        const dz = baseArr[i * 3 + 2] - baseArr[(i - 1) * 3 + 2];
        if (dx * dx + dz * dz < 9) cont = true;
      }
    }
    if (cont) {
      spanCount++;
    } else {
      emitSpan(spanStart, i - 1, seats[spanStart].zone);
      spanStart = i;
      spanCount = 1;
    }
  }

  if (!pos.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();

  const carpet = new THREE.Mesh(
    g,
    floodlit(std(0xffffff, { vertexColors: true, roughness: 0.88, side: THREE.DoubleSide }), 0.24),
  );
  carpet.name = `${stand.spec.id}-carpet`;
  carpet.visible = false;
  scene.add(carpet);
  stand.carpet = carpet;
}

function distToSegment(px, pn, ax, an, bx, bn) {
  const dx = bx - ax;
  const dn = bn - an;
  const lenSq = dx * dx + dn * dn || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pn - an) * dn) / lenSq));
  return Math.hypot(px - (ax + dx * t), pn - (an + dn * t));
}

/**
 * Le Rocher (MC-ROCHER) hillside General Admission terrace north of Palais Princier:
 * terrain-conforming Mediterranean maquis lawn & limestone viewing ledges (+29..+50 m),
 * trackside steel/timber viewing rail along the cliff rim, viewing benches, and click hitbox.
 */
function buildRocherGA(scene, item) {
  const cat = CAT_BY_CODE[item.code];
  const zones = buildZonesMap(cat);
  const zone = Object.values(zones)[0];
  const acc = accessLabels(cat);
  const poly = item.polygon;

  let x0 = Infinity;
  let x1 = -Infinity;
  let n0 = Infinity;
  let n1 = -Infinity;
  let gMin = Infinity;
  let gMax = -Infinity;
  for (const [px, pn] of poly) {
    if (px < x0) x0 = px;
    if (px > x1) x1 = px;
    if (pn < n0) n0 = pn;
    if (pn > n1) n1 = pn;
  }

  const step = 3.5;
  const gxN = Math.max(1, Math.ceil((x1 - x0) / step));
  const gnN = Math.max(1, Math.ceil((n1 - n0) / step));
  const pos = [];
  const uvs = [];
  const cols = [];
  const idx = [];
  const vertIndex = new Int32Array((gxN + 1) * (gnN + 1)).fill(-1);

  for (let in_ = 0; in_ <= gnN; in_++) {
    const pn = Math.min(n1, n0 + in_ * step);
    const pz = -pn;
    for (let ix = 0; ix <= gxN; ix++) {
      const px = Math.min(x1, x0 + ix * step);
      const gy = groundAt(px, pz);
      if (contains(poly, px, pn) || distToSegment(px, pn, poly[0][0], poly[0][1], poly[1][0], poly[1][1]) < 4) {
        if (gy < gMin) gMin = gy;
        if (gy > gMax) gMax = gy;
      }
      let minEdge = Infinity;
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k];
        const b = poly[(k + 1) % poly.length];
        minEdge = Math.min(minEdge, distToSegment(px, pn, a[0], a[1], b[0], b[1]));
      }
      const inside = contains(poly, px, pn);
      const edgeDist = inside ? minEdge : -minEdge;
      const alpha = THREE.MathUtils.smoothstep(edgeDist, -0.5, 4.5) * 0.72;
      const vi = pos.length / 3;
      vertIndex[in_ * (gxN + 1) + ix] = vi;
      pos.push(px, gy + 0.14, pz);
      uvs.push(px * 0.09, pn * 0.09);
      cols.push(1, 1, 1, alpha);
    }
  }

  for (let in_ = 0; in_ < gnN; in_++) {
    for (let ix = 0; ix < gxN; ix++) {
      const i00 = vertIndex[in_ * (gxN + 1) + ix];
      const i10 = vertIndex[in_ * (gxN + 1) + ix + 1];
      const i01 = vertIndex[(in_ + 1) * (gxN + 1) + ix];
      const i11 = vertIndex[(in_ + 1) * (gxN + 1) + ix + 1];
      idx.push(i00, i10, i01, i10, i11, i01);
    }
  }

  const grp = new THREE.Group();
  grp.name = 'MC-ROCHER-hillside';
  scene.add(grp);

  const turfGeo = new THREE.BufferGeometry();
  turfGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  turfGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  turfGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 4));
  turfGeo.setIndex(idx);
  turfGeo.computeVertexNormals();
  const turfMat = groundDetail(
    floodlit(
      std('#5f834a', {
        roughness: 0.94,
        side: THREE.DoubleSide,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
      0.24,
    ),
    'grass',
    { size: 4.5, k: 0.45, mk: 0.2 },
  );
  const turf = new THREE.Mesh(turfGeo, turfMat);
  turf.receiveShadow = true;
  turf.renderOrder = -1.5;
  grp.add(turf);

  // Two terraced cliffside viewing balconies & wood/steel railings along the north rim
  const railGeos = [];
  const woodGeos = [];
  const stoneGeos = [];
  const railMat = floodlit(std('#767e85', { roughness: 0.56, metalness: 0.42 }), 0.2);
  const woodMat = floodlit(std('#7a5738', { roughness: 0.86 }), 0.2);
  const stoneMat = floodlit(std('#bfb7a3', { roughness: 0.9 }), 0.2);

  for (const rimN of [n1 - 2.0, n1 - 14.0]) {
    const segs = 26;
    const prev = [];
    for (let i = 0; i <= segs; i++) {
      const px = THREE.MathUtils.lerp(x0 + 4, x1 - 4, i / segs);
      const pz = -rimN;
      const py = groundAt(px, pz);
      prev.push([px, py, pz]);
      if (i % 2 === 0) {
        railGeos.push(new THREE.BoxGeometry(0.11, 1.15, 0.11).translate(px, py + 0.54, pz));
      }
    }
    for (let i = 0; i < prev.length - 1; i++) {
      const [ax, ay, az] = prev[i];
      const [bx, by, bz] = prev[i + 1];
      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5;
      const mz = (az + bz) * 0.5;
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const len = Math.hypot(dx, dz) || 1;
      const pitch = Math.atan2(dy, len);
      const yaw = -Math.atan2(dz, dx);
      for (const [ry, rh, rd, targetArr] of [
        [0.98, 0.08, 0.09, woodGeos],
        [0.54, 0.06, 0.07, railGeos],
      ]) {
        const m = new THREE.Matrix4()
          .makeTranslation(mx, my + ry, mz)
          .multiply(new THREE.Matrix4().makeRotationY(yaw))
          .multiply(new THREE.Matrix4().makeRotationZ(pitch));
        targetArr.push(new THREE.BoxGeometry(len + 0.05, rh, rd).applyMatrix4(m));
      }
    }
  }

  // Limestone viewing terrace steps & picnic benches on upper Rocher ledge
  for (let k = 0; k < 6; k++) {
    const bx = THREE.MathUtils.lerp(x0 + 16, x1 - 16, k / 5);
    const bn = n1 - 8.5 - (k % 2) * 11.0;
    const bz = -bn;
    const by = groundAt(bx, bz);
    stoneGeos.push(new THREE.BoxGeometry(9.0, 0.45, 2.4).translate(bx, by + 0.12, bz));
    woodGeos.push(new THREE.BoxGeometry(3.2, 0.1, 0.52).translate(bx, by + 0.72, bz));
    railGeos.push(
      new THREE.BoxGeometry(0.1, 0.45, 0.42).translate(bx - 1.2, by + 0.5, bz),
      new THREE.BoxGeometry(0.1, 0.45, 0.42).translate(bx + 1.2, by + 0.5, bz),
    );
  }

  const flushBatch = (geos, mat, name) => {
    if (!geos.length) return;
    const mesh = new THREE.Mesh(mergeGeometries(geos, false), mat);
    geos.forEach((g) => g.dispose());
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    grp.add(mesh);
  };
  flushBatch(railGeos, railMat, 'monaco-rocher-rails');
  flushBatch(woodGeos, woodMat, 'monaco-rocher-timber');
  flushBatch(stoneGeos, stoneMat, 'monaco-rocher-ledges');

  // Extruded click hitbox covering Le Rocher slope
  const s = new THREE.Shape();
  poly.forEach(([px, pn], i) => (i ? s.lineTo(px, pn) : s.moveTo(px, pn)));
  s.closePath();
  const hitDepth = Math.max(24, gMax - gMin + 14);
  const hitGeo = new THREE.ExtrudeGeometry(s, { depth: hitDepth, bevelEnabled: false });
  hitGeo.rotateX(-Math.PI / 2);
  hitGeo.translate(0, gMin - 5, 0);
  const hitbox = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
  hitbox.name = 'MC-ROCHER-hitbox';
  hitbox.userData.standId = 'MC-ROCHER';
  grp.add(hitbox);

  const cx = item.labelAnchor ? item.labelAnchor[0] : (x0 + x1) * 0.5;
  const cn = item.labelAnchor ? item.labelAnchor[1] : (n0 + n1) * 0.5;
  const cz = -cn;
  const cy = groundAt(cx, cz);
  const tx = item.target[0];
  const tz = -item.target[1];
  const fVec = new THREE.Vector3(tx - cx, 0, tz - cz).normalize();
  const gaL = x1 - x0;
  const gaD = Math.max(24, n1 - n0);
  const gaH = 6;

  const stand = {
    spec: {
      id: 'MC-ROCHER',
      code: 'ROCHER',
      name: cat.name,
      nameEn: cat.nameEn,
      type: 'grass',
      kind: cat.kind,
      turns: cat.turns,
      turnsEn: cat.turnsEn,
      side: cat.side,
      color: zone.color,
      covered: false,
      schematic: true,
      gate: cat.gateZh,
      gateEn: cat.gate,
      access: acc.access,
      accessEn: acc.accessEn,
      priceBasis: cat.priceBasis,
      desc: cat.desc,
      descEn: cat.descEn,
      overviewEye: item.overviewEye,
      viewAt: new THREE.Vector3(tx, groundAt(tx, tz) + 2, tz),
      zones,
    },
    center: new THREE.Vector3(cx, cy + 4, cz),
    labelPos: V(cx, cn, cy + 8),
    radius: Math.hypot(x1 - x0, n1 - n0) * 0.52,
    L: gaL,
    D: gaD,
    H: gaH,
    f: fVec,
    parts: [{ front: V(cx, cn, cy), f: fVec, L: gaL, D: gaD, H: gaH, noLimits: true }],
    mesh: grp,
    carpet: null,
    blocks: [],
    seats: [],
  };

  return { stand, hitbox };
}

export function buildMonacoStands(scene, track, map = mapData) {
  void map;
  const seatItems = layout.filter((item) => item.type === 'seats');
  const seatSpecs = seatItems.map(toSeatSpec);
  const { stands, hitboxes } = buildGrandstands(scene, track, seatSpecs);

  buildStandFoundations(scene, seatItems);

  for (const s of stands) {
    const code = s.spec.code;
    const cat = CAT_BY_CODE[code];
    const lay = layout.find((it) => (it.family || it.code) === code);
    if (cat) {
      const acc = accessLabels(cat);
      s.spec.type = 'seats';
      s.spec.kind = cat.kind;
      s.spec.side = cat.side;
      s.spec.covered = Boolean(cat.roof);
      s.spec.turns = cat.turns;
      s.spec.turnsEn = cat.turnsEn;
      s.spec.access = acc.access;
      s.spec.accessEn = acc.accessEn;
      s.spec.priceBasis = cat.priceBasis;
      s.spec.schematic = true;
      // Preserve logical catalog zone order (K1-K2 -> K3-K6 -> K Gold, Standard -> Gold, etc.)
      if (s.spec.grouped && cat.zones.length > 1) {
        const orderedZones = {};
        for (const z of cat.zones) {
          const k = zoneKeyForCatalogZone(cat.code, z.code);
          if (s.spec.zones[k]) orderedZones[k] = s.spec.zones[k];
        }
        if (Object.keys(orderedZones).length) {
          s.spec.zones = orderedZones;
          if (s.sectionBlocks) {
            s.sectionBlocks = Object.keys(orderedZones)
              .map((k) => s.blocks.find((b) => b.zone === k))
              .filter(Boolean);
          }
        }
      }
    }
    if (lay) {
      if (lay.overviewEye) s.spec.overviewEye = lay.overviewEye;
      if (lay.seatingEye) s.spec.seatingEye = lay.seatingEye;
      if (lay.blockMaxDist) {
        s.spec.blockMaxDist = lay.blockMaxDist;
        for (const b of s.blocks || []) {
          if (lay.blockMaxDist[b.zone] != null) b.maxDist = lay.blockMaxDist[b.zone];
        }
      }
      if (cat?.roof === true) {
        const rb = (s.blocks || []).map((b) => b.roofBottom).find((v) => v != null);
        if (rb != null && s.spec.roofBottom == null) s.spec.roofBottom = rb;
      }
    }
    if (s.spec.grouped || !s.carpet || !s.carpet.isMesh) {
      buildGroupedCarpet(scene, s);
    }
  }

  const rocherItem = layout.find((item) => item.code === 'ROCHER');
  if (rocherItem) {
    const rocher = buildRocherGA(scene, rocherItem);
    stands.push(rocher.stand);
    hitboxes.push(rocher.hitbox);
  }

  const byCode = new Map(stands.map((s) => [s.spec.code, s]));
  const ordered = catalog.stands.map((c) => byCode.get(c.code)).filter(Boolean);
  return { stands: ordered, hitboxes };
}

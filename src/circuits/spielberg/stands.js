// 2026 F1 Austrian Grand Prix (Red Bull Ring, Spielberg) seating, Green Zone GA hillside,
// Paddock Club hospitality, terrain-anchored concrete plinths, and distant carpet LODs.
import * as THREE from 'three';
import clipping from 'polygon-clipping';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildGrandstands } from '../../grandstand-kit.js';
import { contains } from '../../circuit-kit.js';
import { meshBatch } from '../../mesh-kit.js';
import { groundDetail } from '../../textures.js';
import { TIER, tint } from '../../palette.js';
import { floodlit, std, V } from '../../util.js';
import { groundAt } from './terrain.js';
import catalog from './stands-catalog.json';
import layout from './stand-layout.json';

export const GATES = catalog.event.gates;

const ZONE_COLOR = {
  yellow: TIER.gold,
  blue: TIER.blue,
  green: TIER.grass,
  vip: TIER.vip,
};

const ZONE_NAME = {
  yellow: ['黄色票区（Yellow Zone）', 'Yellow Zone'],
  blue: ['蓝色票区（Blue Zone）', 'Blue Zone'],
  green: ['绿色票区（Green Zone）', 'Green Zone'],
  vip: ['围场贵宾区（Paddock Club）', 'Paddock Club Hospitality'],
};

const SUBZONE_COLORS = {
  // Start-Ziel: central D–N premier crimson, end sections warm amber gold
  'SZ-AC': tint(TIER.gold, -0.04),
  'SZ-DN': TIER.premier,
  'SZ-OQ': tint(TIER.gold, -0.04),
  // Red Bull Grandstand: steel-blue lightness gradient from T1 toward T3
  A: tint(TIER.blue, -0.08),
  B: tint(TIER.blue, -0.04),
  CE: TIER.blue,
  FI: tint(TIER.blue, 0.05),
  JN: tint(TIER.blue, 0.09),
};

const CAT_BY_CODE = Object.fromEntries(catalog.stands.map((s) => [s.code, s]));

function zoneKeyForCatalogZone(standCode, zoneCode) {
  if (standCode === 'SZ') return zoneCode.replace(/^SZ-/, '');
  return zoneCode;
}

function buildZonesMap(cat) {
  const baseHex = ZONE_COLOR[cat.accessZone] || '#3b6ea5';
  const out = {};
  for (const z of cat.zones) {
    const key = zoneKeyForCatalogZone(cat.code, z.code);
    const hasPrice = z.price != null;
    out[key] = {
      key,
      code: z.code,
      name: z.name,
      nameEn: z.nameEn,
      color: SUBZONE_COLORS[z.code] || baseHex,
      price: z.price,
      tag: hasPrice ? '2026 官价' : '未公布',
      tagEn: hasPrice ? '2026 official' : 'Not published',
      note: hasPrice
        ? '2026 奥地利大奖赛三日周末票（EUR）'
        : '位于维修楼车房上层，2026 公开挂牌价未列入常规看台价目表',
      noteEn: hasPrice
        ? '2026 Austrian GP 3-day weekend pass (EUR)'
        : 'Upper level above pit garages; 2026 standalone price not published',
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
  if (!cat) throw new Error(`Missing catalog entry for stand "${catCode}"`);
  const zones = buildZonesMap(cat);
  const firstZone = Object.values(zones)[0];
  const acc = accessLabels(cat);
  const isGrouped = Boolean(item.family);

  const spec = {
    id: `AT-${item.code}`,
    code: item.code,
    name: cat.name,
    nameEn: cat.nameEn,
    type: 'seats',
    kind: cat.kind,
    turns: cat.turns,
    turnsEn: cat.turnsEn,
    side: cat.side,
    color: ZONE_COLOR[cat.accessZone] || '#3b6ea5',
    covered: Boolean(item.covered),
    bench: false,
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
    // silverstone/stands.js populates seat.zone = 'g' before groupFamilies() runs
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
    spec.familyId = `AT-${item.family}`;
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

export function standPlans() {
  return layout.filter((item) => item.type === 'seats').map(toSeatSpec);
}

/**
 * Perimeter concrete retaining plinth around each grandstand tier so hillside
 * stands never appear suspended over undulating terrain or clip seats.
 */
function buildStandFoundations(scene, seatItems) {
  const geos = [];
  for (const item of seatItems) {
    const poly = item.polygon;
    if (!poly || poly.length < 3) continue;
    const nPts = poly.length;
    const pos = [];
    const idx = [];
    for (let i = 0; i < nPts; i++) {
      const [ax, an] = poly[i];
      const [bx, bn] = poly[(i + 1) % nPts];
      const az = -an;
      const bz = -bn;
      const segLen = Math.hypot(bx - ax, bn - an);
      const steps = Math.max(1, Math.ceil(segLen / 10));
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps;
        const t1 = (s + 1) / steps;
        const x0 = ax + (bx - ax) * t0;
        const z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1;
        const z1 = az + (bz - az) * t1;

        const top0 = tierY(item, x0, z0) + 0.14;
        const top1 = tierY(item, x1, z1) + 0.14;
        const bot0 = Math.min(groundAt(x0, z0), top0) - 1.15;
        const bot1 = Math.min(groundAt(x1, z1), top1) - 1.15;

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
      geos.push(g);
    }
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  const mat = floodlit(
    std(0x52565c, { roughness: 0.9, metalness: 0.05, side: THREE.DoubleSide }),
    0.16,
  );
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'spielberg-stand-foundations';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

/**
 * Grouped stands (AT-SZ, AT-RB) receive an empty Object3D carpet from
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
    tmpC.set(zInfo?.color || stand.spec.color || '#3b6ea5').convertSRGBToLinear();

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
 * Green Zone (GA) northern hillside lawn above T3–T4 (Stehplatz):
 * terrain-conforming manicured slope, timber viewing fence along trackside edge,
 * timber benches, stepped access path, and slope-tilted picnic blankets.
 */
function buildGreenZoneGA(scene, item, seatItems = []) {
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
  let a2 = 0;
  let sx = 0;
  let sn = 0;
  for (let i = 0; i < poly.length; i++) {
    const [px, pn] = poly[i];
    const [qx, qn] = poly[(i + 1) % poly.length];
    if (px < x0) x0 = px;
    if (px > x1) x1 = px;
    if (pn < n0) n0 = pn;
    if (pn > n1) n1 = pn;
    const gy = groundAt(px, -pn);
    if (gy < gMin) gMin = gy;
    if (gy > gMax) gMax = gy;
    const cross = px * qn - qx * pn;
    a2 += cross;
    sx += (px + qx) * cross;
    sn += (pn + qn) * cross;
  }
  const cx = item.labelAnchor ? item.labelAnchor[0] : (Math.abs(a2) > 1e-3 ? sx / (3 * a2) : (x0 + x1) / 2);
  const cn = item.labelAnchor ? item.labelAnchor[1] : (Math.abs(a2) > 1e-3 ? sn / (3 * a2) : (n0 + n1) / 2);
  const cz = -cn;
  const cy = groundAt(cx, cz);

  const grp = new THREE.Group();
  grp.name = 'AT-GA-hillside';
  scene.add(grp);

  // Carve out nearby structural stands (e.g. SB, NO) with 5 m clearance so lawn wraps cleanly around them
  const closeRing = (pts) => (
    pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
      ? pts : [...pts, pts[0]]
  );
  const closedPoly = closeRing(poly);
  const cutouts = [];
  const cutoutBoxes = [];
  for (const si of seatItems) {
    if (!si.polygon?.length) continue;
    let sx0 = Infinity, sx1 = -Infinity, sn0 = Infinity, sn1 = -Infinity;
    let scx = 0, scn = 0;
    for (const [px, pn] of si.polygon) {
      if (px < sx0) sx0 = px; if (px > sx1) sx1 = px;
      if (pn < sn0) sn0 = pn; if (pn > sn1) sn1 = pn;
      scx += px; scn += pn;
    }
    if (sx1 < x0 - 6 || sx0 > x1 + 6 || sn1 < n0 - 6 || sn0 > n1 + 6) continue;
    scx /= si.polygon.length;
    scn /= si.polygon.length;
    const padPoly = si.polygon.map(([px, pn]) => {
      const d = Math.hypot(px - scx, pn - scn) || 1;
      return [px + ((px - scx) / d) * 5.0, pn + ((pn - scn) / d) * 5.0];
    });
    cutouts.push([closeRing(padPoly)]);
    cutoutBoxes.push([sx0 - 6, sn0 - 6, sx1 + 6, sn1 + 6]);
  }
  let carved = [[closedPoly]];
  if (cutouts.length) {
    try {
      const diff = clipping.difference([[closedPoly]], ...cutouts);
      if (diff?.length) carved = diff;
    } catch {
      carved = [[closedPoly]];
    }
  }
  const allRings = [];
  for (const multi of carved) {
    for (const r of multi) {
      if (r?.length >= 4) allRings.push(r.slice(0, -1));
    }
  }

  // Terrain-conforming manicured grass mesh clipped to carved polygon (smooth slopes, feathered edge)
  const step = 4;
  const pos = [];
  const uvs = [];
  const cols = [];
  const idx = [];
  const gxN = Math.max(1, Math.ceil((x1 - x0) / step));
  const gnN = Math.max(1, Math.ceil((n1 - n0) / step));
  const pushV = (px, pn) => {
    const pz = -pn;
    const vi = pos.length / 3;
    pos.push(px, groundAt(px, pz) + 0.14, pz);
    uvs.push(px * 0.08, pn * 0.08);
    let minEdge = Infinity;
    for (const ring of allRings) {
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k];
        const b = ring[(k + 1) % ring.length];
        minEdge = Math.min(minEdge, distToSegment(px, pn, a[0], a[1], b[0], b[1]));
      }
    }
    const alpha = THREE.MathUtils.smoothstep(minEdge, 0, 5.5) * 0.68;
    cols.push(1, 1, 1, alpha);
    return vi;
  };
  for (let ix = 0; ix < gxN; ix++) {
    const ax = x0 + ix * step;
    const bx = Math.min(x1, ax + step);
    if (bx - ax < 0.05) continue;
    for (let in_ = 0; in_ < gnN; in_++) {
      const an = n0 + in_ * step;
      const bn = Math.min(n1, an + step);
      if (bn - an < 0.05) continue;
      const nearCutout = cutoutBoxes.some(([cx0, cn0, cx1, cn1]) => bx >= cx0 && ax <= cx1 && bn >= cn0 && an <= cn1);
      if (!nearCutout && contains(poly, ax, an) && contains(poly, bx, an) && contains(poly, bx, bn) && contains(poly, ax, bn)) {
        const i00 = pushV(ax, an);
        const i10 = pushV(bx, an);
        const i11 = pushV(bx, bn);
        const i01 = pushV(ax, bn);
        idx.push(i00, i10, i01, i10, i11, i01);
        continue;
      }
      let clipped;
      try {
        clipped = clipping.intersection(carved, [[[[ax, an], [bx, an], [bx, bn], [ax, bn], [ax, an]]]]);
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
  const turfGeo = new THREE.BufferGeometry();
  turfGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  turfGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  turfGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 4));
  turfGeo.setIndex(idx);
  turfGeo.computeVertexNormals();
  const turfMat = groundDetail(
    floodlit(std(0x537d46, {
      roughness: 0.94,
      side: THREE.DoubleSide,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }), 0.25),
    'grass',
    { size: 5, k: 0.5, mk: 0.22 },
  );
  const turf = new THREE.Mesh(turfGeo, turfMat);
  turf.receiveShadow = true;
  turf.renderOrder = -1.5;
  grp.add(turf);

  // Trackside front timber viewing fences following curved southern road edges on both sides of SB
  const fenceRanges = item.fenceRanges || [[0, Math.max(1, (item.frontCount || 2) - 1)]];
  const woodPostMat = floodlit(std(0x6b4b2e, { roughness: 0.88 }), 0.2);
  const decorBatch = meshBatch(grp, { receiveShadow: true, castShadow: true });
  let totalFenceLen = 0;

  for (const [rStart, rEnd] of fenceRanges) {
    const frontPts = poly.slice(rStart, rEnd + 1);
    if (frontPts.length < 2) continue;
    const cum = [0];
    for (let i = 0; i < frontPts.length - 1; i++) {
      cum.push(cum[i] + Math.hypot(frontPts[i + 1][0] - frontPts[i][0], frontPts[i + 1][1] - frontPts[i][1]));
    }
    const segTotal = cum[cum.length - 1] || 1;
    totalFenceLen += segTotal;
    const posts = Math.max(4, Math.floor(segTotal / 6));
    const sampleFront = (sDist) => {
      const s = THREE.MathUtils.clamp(sDist, 0, segTotal);
      let idxSeg = 0;
      while (idxSeg + 1 < cum.length - 1 && cum[idxSeg + 1] < s) idxSeg++;
      const segLen = cum[idxSeg + 1] - cum[idxSeg] || 1;
      const u = (s - cum[idxSeg]) / segLen;
      const [ax, an] = frontPts[idxSeg];
      const [bx, bn] = frontPts[idxSeg + 1];
      return [ax + (bx - ax) * u, an + (bn - an) * u, Math.atan2(-(bn - an), bx - ax)];
    };

    const fenceNodes = [];
    for (let i = 0; i <= posts; i++) {
      const [px, pn, fAng] = sampleFront((i / posts) * segTotal);
      const pz = -pn;
      const py = groundAt(px, pz);
      fenceNodes.push({ px, py, pz, fAng });
      decorBatch.add(woodPostMat, new THREE.BoxGeometry(0.14, 1.15, 0.14).rotateY(fAng).translate(px, py + 0.52, pz));
    }
    for (let i = 0; i < fenceNodes.length - 1; i++) {
      const { px, py, pz } = fenceNodes[i];
      const { px: nx, py: ny, pz: nz } = fenceNodes[i + 1];
      const mx = (px + nx) * 0.5;
      const mz = (pz + nz) * 0.5;
      const my = (py + ny) * 0.5;
      const dx = nx - px;
      const dz = nz - pz;
      const dy = ny - py;
      const seg = Math.hypot(dx, dz);
      const pitch = Math.atan2(dy, seg);
      const yaw = -Math.atan2(dz, dx);
      for (const [ry, rh, rd] of [[0.92, 0.08, 0.09], [0.52, 0.07, 0.08]]) {
        const m = new THREE.Matrix4()
          .makeTranslation(mx, my + ry, mz)
          .multiply(new THREE.Matrix4().makeRotationY(yaw))
          .multiply(new THREE.Matrix4().makeRotationZ(pitch));
        decorBatch.add(woodPostMat, new THREE.BoxGeometry(seg + 0.05, rh, rd).applyMatrix4(m));
      }
    }
  }
  const fLen = totalFenceLen || 1;

  decorBatch.flush();

  // Click hitbox covering carved sloped hillside polygon (with SB hole excluded)
  const hitGeos = [];
  const hitDepth = Math.max(24, gMax - gMin + 14);
  for (const multi of carved) {
    const outer = multi[0]?.slice(0, -1);
    if (!outer || outer.length < 3) continue;
    const s = new THREE.Shape();
    outer.forEach(([px, pn], i) => (i ? s.lineTo(px, pn) : s.moveTo(px, pn)));
    for (const hRing of multi.slice(1)) {
      const hPts = hRing.slice(0, -1);
      if (hPts.length < 3) continue;
      const hole = new THREE.Path();
      hPts.forEach(([px, pn], i) => (i ? hole.lineTo(px, pn) : hole.moveTo(px, pn)));
      s.holes.push(hole);
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: hitDepth, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(0, gMin - 5, 0);
    hitGeos.push(g);
  }
  const hitGeo = hitGeos.length === 1 ? hitGeos[0] : mergeGeometries(hitGeos, false);
  if (hitGeos.length > 1) hitGeos.forEach((g) => g.dispose());
  const hitbox = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
  hitbox.userData.standId = 'AT-GA';
  grp.add(hitbox);

  const tx = item.target[0];
  const tz = -item.target[1];
  const fVec = new THREE.Vector3(tx - cx, 0, tz - cz).normalize();
  const gaL = fLen;
  const gaD = Math.max(24, n1 - n0);
  const gaH = 4;
  const stand = {
    spec: {
      id: 'AT-GA',
      code: 'GA',
      name: cat.name,
      nameEn: cat.nameEn,
      type: 'grass',
      kind: cat.kind,
      turns: cat.turns,
      turnsEn: cat.turnsEn,
      side: cat.side,
      color: zone.color,
      covered: false,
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
    labelPos: V(cx, cn, cy + 7),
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

/**
 * Formula 1 Paddock Club (AT-PAD) above Pit Building (Box, 118364939).
 * Geometry itself is authored in pit.js; here we mount its interactive click volume and stand entry.
 */
function buildPaddockClub(scene, item) {
  const cat = CAT_BY_CODE[item.code];
  const zones = buildZonesMap(cat);
  const zone = Object.values(zones)[0];
  const acc = accessLabels(cat);
  const poly = item.polygon;

  let sx = 0;
  let sn = 0;
  for (const [px, pn] of poly) {
    sx += px;
    sn += pn;
  }
  const cx = sx / poly.length;
  const cz = -(sn / poly.length);
  const baseY = item.baseY ?? groundAt(cx, cz) + 5.0;
  const height = item.height ?? 5.5;

  const s = new THREE.Shape();
  poly.forEach(([px, pn], i) => (i ? s.lineTo(px, pn) : s.moveTo(px, pn)));
  const hitGeo = new THREE.ExtrudeGeometry(s, { depth: height, bevelEnabled: false });
  hitGeo.rotateX(-Math.PI / 2);
  hitGeo.translate(0, baseY, 0);

  const hitbox = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
  hitbox.name = 'AT-PAD-hitbox';
  hitbox.userData.standId = 'AT-PAD';
  scene.add(hitbox);

  let radius = 20;
  let px0 = Infinity, px1 = -Infinity, pn0 = Infinity, pn1 = -Infinity;
  for (const [px, pn] of poly) {
    radius = Math.max(radius, Math.hypot(px - cx, -pn - cz));
    if (px < px0) px0 = px; if (px > px1) px1 = px;
    if (pn < pn0) pn0 = pn; if (pn > pn1) pn1 = pn;
  }

  const tx = item.target[0];
  const tz = -item.target[1];
  const fVec = new THREE.Vector3(tx - cx, 0, tz - cz).normalize();
  const padL = Math.hypot(px1 - px0, pn1 - pn0);
  const padD = 24;
  const stand = {
    spec: {
      id: 'AT-PAD',
      code: 'PAD',
      name: cat.name,
      nameEn: cat.nameEn,
      type: 'club',
      kind: cat.kind,
      turns: cat.turns,
      turnsEn: cat.turnsEn,
      side: cat.side,
      color: zone.color,
      covered: true,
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
    center: new THREE.Vector3(cx, baseY + height * 0.5, cz),
    labelPos: V(cx, -cz, baseY + height + 7),
    radius,
    L: padL,
    D: padD,
    H: height,
    f: fVec,
    parts: [{ front: V(cx, -cz, baseY), f: fVec, L: padL, D: padD, H: height, noLimits: true }],
    mesh: new THREE.Object3D(),
    carpet: null,
    blocks: [],
    seats: [],
  };

  return { stand, hitbox };
}

export function buildSpielbergStands(scene, track, map) {
  const seatItems = layout.filter((item) => item.type === 'seats');
  const seatSpecs = seatItems.map(toSeatSpec);
  const { stands, hitboxes } = buildGrandstands(scene, track, seatSpecs);

  // Add concrete retaining foundations under every structural grandstand
  buildStandFoundations(scene, seatItems);

  // Re-attach full catalog/layout metadata dropped by groupFamilies & build grouped carpets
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
      s.spec.schematic = false;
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
      const rb = (s.blocks || []).map((b) => b.roofBottom).find((v) => v != null);
      if (rb != null && s.spec.roofBottom == null) s.spec.roofBottom = rb;
    }
    if (s.spec.grouped || !s.carpet || !s.carpet.isMesh) {
      buildGroupedCarpet(scene, s);
    }
  }

  // Green Zone GA hillside Stehplatz
  const gaItem = layout.find((item) => item.code === 'GA');
  if (gaItem) {
    const ga = buildGreenZoneGA(scene, gaItem, seatItems);
    stands.push(ga.stand);
    hitboxes.push(ga.hitbox);
  }

  // Paddock Club hospitality deck above Pit Building
  const padItem = layout.find((item) => item.code === 'PAD');
  if (padItem) {
    const pad = buildPaddockClub(scene, padItem);
    stands.push(pad.stand);
    hitboxes.push(pad.hitbox);
  }

  const byCode = new Map(stands.map((s) => [s.spec.code, s]));
  const ordered = catalog.stands.map((c) => byCode.get(c.code)).filter(Boolean);
  return { stands: ordered, hitboxes };
}

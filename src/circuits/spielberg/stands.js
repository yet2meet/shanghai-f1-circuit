// 2026 F1 Austrian Grand Prix (Red Bull Ring, Spielberg) seating, Green Zone GA hillside,
// Paddock Club hospitality, terrain-anchored concrete plinths, and distant carpet LODs.
import * as THREE from 'three';
import clipping from 'polygon-clipping';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { contains } from '../../kits/circuit-kit.js';
import { distToSegSq2D } from '../../kits/geo-kit.js';
import { createStandCatalogHelper } from '../../kits/stand-catalog-kit.js';
import { meshBatch } from '../../kits/mesh-kit.js';
import { groundDetail } from '../../engine/textures.js';
import { TIER, tint } from '../../engine/palette.js';
import { floodlit, std, V } from '../../engine/util.js';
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

const SPIELBERG_MAX_ROWS = { SZ: 19, 'RB-S': 22, 'RB-N': 22, T3: 22, NO: 20, MI: 20, T9: 18 };

const helper = createStandCatalogHelper({
  prefix: 'AT',
  catalog,
  layout,
  groundAt,
  zoneColor: ZONE_COLOR,
  zoneName: ZONE_NAME,
  subzoneColors: SUBZONE_COLORS,
  defaultZoneColor: '#3b6ea5',
  zoneKeyForCatalogZone: (standCode, zoneCode) => (standCode === 'SZ' ? zoneCode.replace(/^SZ-/, '') : zoneCode),
  zoneMeta: (_cat, _z, hasPrice) => ({
    tag: hasPrice ? '2026 官价' : '未公布',
    tagEn: hasPrice ? '2026 official' : 'Not published',
    note: hasPrice
      ? '2026 奥地利大奖赛三日周末票（EUR）'
      : '位于维修楼车房上层，2026 公开挂牌价未列入常规看台价目表',
    noteEn: hasPrice
      ? '2026 Austrian GP 3-day weekend pass (EUR)'
      : 'Upper level above pit garages; 2026 standalone price not published',
  }),
  schematic: false,
  foundations: { name: 'spielberg-stand-foundations', color: 0x52565c, flood: 0.16, segStep: 10, botMargin: 1.15 },
  standTuning: (item) => (SPIELBERG_MAX_ROWS[item.code] ? { maxRows: SPIELBERG_MAX_ROWS[item.code] } : null),
});

const { catByCode: CAT_BY_CODE, buildZonesMap, accessLabels, buildSeatedStands, orderByCatalog } = helper;

export const standPlans = () => helper.standPlans();

const distToSegment = (px, pn, ax, an, bx, bn) => Math.sqrt(distToSegSq2D(px, pn, ax, an, bx, bn));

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

export function buildSpielbergStands(scene, track) {
  const { stands, hitboxes, seatItems } = buildSeatedStands(scene, track);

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

  return { stands: orderByCatalog(stands), hitboxes };
}

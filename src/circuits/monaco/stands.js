// 2026 F1 Grand Prix de Monaco (Circuit de Monaco, Monte Carlo) grandstands,
// Port Hercule pier stands, Le Rocher General Admission cliffside terraces,
// retaining foundations, elevated support columns, and distant carpet LODs.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { contains } from '../../kits/circuit-kit.js';
import { distToSegSq2D } from '../../kits/geo-kit.js';
import { createStandCatalogHelper } from '../../kits/stand-catalog-kit.js';
import { buildHospitalityStand } from '../../kits/stand-catalog-kit.js';
import { groundDetail } from '../../engine/textures.js';
import { TIER, tint } from '../../engine/palette.js';
import { floodlit, lampMat, std, V } from '../../engine/util.js';
import { meshBatch } from '../../kits/mesh-kit.js';
import { groundAt } from './terrain.js';
import catalog from './stands-catalog.json';
import layout from './stand-layout.json';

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

const helper = createStandCatalogHelper({
  prefix: 'MC',
  catalog,
  layout,
  groundAt,
  zoneColor: ZONE_COLOR,
  zoneName: ZONE_NAME,
  subzoneColors: SUBZONE_COLORS,
  defaultZoneColor: TIER.blue,
  zoneMeta: (cat, z, hasPrice) => {
    const isDynamic = cat.code === 'X1' || cat.code === 'X2';
    const isGA = cat.kind === 'general-admission';
    return {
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
    };
  },
  schematic: true,
  preserveZoneOrder: true,
  roofBottomOnlyWhenCatRoof: true,
  foundations: {
    name: 'monaco-stand-foundations',
    columnsName: 'monaco-elevated-columns',
    color: '#6a6c68',
    columnColor: '#59626a',
    metalness: 0.04,
    flood: 0.18,
    segStep: 8,
    botMargin: 1.25,
    pierCodes: new Set(['N', 'O-BASSO', 'P']),
    elevatedCodes: new Set(['O-ALTO', 'T-UPPER']),
    elevatedDeckFloor: (item) => (item.code === 'O-ALTO' ? 2.15 : 2.30),
  },
  standTuning: () => ({ rowDepth: 0.70, seatPitch: 0.50 }),
});

const { catByCode: CAT_BY_CODE, buildZonesMap, accessLabels, buildSeatedStands, orderByCatalog } = helper;

export function standPlans(track, map) {
  void track;
  void map;
  return helper.standPlans();
}

const distToSegment = (px, pn, ax, an, bx, bn) => Math.sqrt(distToSegSq2D(px, pn, ax, an, bx, bn));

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

export function buildMonacoStands(scene, track, map) {
  const { stands, hitboxes } = buildSeatedStands(scene, track);

  const rocherItem = layout.find((item) => item.code === 'ROCHER');
  if (rocherItem) {
    const rocher = buildRocherGA(scene, rocherItem);
    stands.push(rocher.stand);
    hitboxes.push(rocher.hitbox);
  }

  for (const item of layout) {
    if (item.type !== 'club' && item.type !== 'hospitality') continue;
    const cat = CAT_BY_CODE[item.code];
    if (!cat) continue;
    const zones = buildZonesMap(cat);
    const acc = accessLabels(cat);
    const poly = item.code === 'PAD' && map?.pitBuilding?.p?.length >= 3 ? map.pitBuilding.p : item.polygon;
    const res = buildHospitalityStand(scene, {
      spec: {
        id: `MC-${item.code}`,
        code: item.code,
        name: cat.name,
        nameEn: cat.nameEn,
        type: item.type,
        kind: cat.kind,
        turns: cat.turns,
        turnsEn: cat.turnsEn,
        side: cat.side,
        color: TIER.vip,
        covered: Boolean(item.covered),
        schematic: true,
        gate: cat.gateZh,
        gateEn: cat.gate,
        access: acc.access,
        accessEn: acc.accessEn,
        priceBasis: cat.priceBasis,
        desc: cat.desc,
        descEn: cat.descEn,
        zones,
      },
      polygon: poly,
      target: item.target,
      baseY: item.baseY ?? 7.5,
      height: item.height ?? 4.5,
      beforeHitbox: item.code === 'BEL' ? (frame) => addBelvederePavilion(scene, frame, item.baseY ?? 6.2) : null,
    });
    stands.push({ ...res.stand, blocks: [], seats: [] });
    hitboxes.push(res.hitbox);
  }

  return { stands: orderByCatalog(stands), hitboxes };
}

function addBelvederePavilion(scene, { center, f, L, D }, baseY) {
  const up = new THREE.Vector3(0, 1, 0);
  const rear = f.clone().negate();
  const right = new THREE.Vector3().crossVectors(up, rear).normalize();

  const group = new THREE.Group();
  group.name = 'monaco-belvedere';
  group.position.set(center.x, baseY, center.z);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, rear));

  const gy = groundAt(center.x, center.z);
  const colH = Math.max(1.8, baseY - (gy - 0.6));

  const steel = std('#232730', { roughness: 0.45, metalness: 0.55 }, 0.26);
  const concrete = std('#d2ccc2', { roughness: 0.88 }, 0.30);
  const deck = std('#936846', { roughness: 0.78 }, 0.30);
  const canopy = std('#f1f4f7', { roughness: 0.5, metalness: 0.15 }, 0.34);
  const roofCap = std('#4c525c', { roughness: 0.8 }, 0.28);
  const glass = lampMat('#3e556b', '#ffe0a8', 0.85, { roughness: 0.18, metalness: 0.35 });
  const railGlass = std('#7fa8bf', { roughness: 0.15, metalness: 0.25, transparent: true, opacity: 0.42 });
  const linen = std('#f6f3ed', { roughness: 0.75 }, 0.34);

  const mb = meshBatch(group);

  // Elevated deck slab, perimeter fascia & under-deck steel support columns grounded into terrain
  mb.box(concrete, 0, 0.12, 0, L, 0.24, D);
  mb.box(steel, 0, 0.12, -D / 2 - 0.04, L + 0.2, 0.28, 0.08);
  mb.box(deck, 0, 0.27, -D * 0.22, L - 0.6, 0.06, D * 0.48);

  const nCols = 5;
  for (let i = 0; i < nCols; i++) {
    const cx = (i / (nCols - 1) - 0.5) * (L - 1.2);
    mb.box(steel, cx, -colH * 0.5, -D * 0.42, 0.26, colH, 0.26);
    mb.box(steel, cx, -colH * 0.5, D * 0.42, 0.26, colH, 0.26);
    mb.box(steel, cx, -0.14, 0, 0.22, 0.28, D * 0.86);
  }
  mb.box(steel, 0, -0.14, -D * 0.42, L - 0.8, 0.28, 0.24);
  mb.box(steel, 0, -0.14, D * 0.42, L - 0.8, 0.28, 0.24);

  // Rear enclosed glazed VIP lounge overlooking Piscine & Port Hercule
  mb.box(steel, 0, 1.98, D * 0.44, L - 0.5, 3.5, 0.24);
  mb.box(steel, -(L - 0.6) / 2, 1.98, D * 0.22, 0.24, 3.5, D * 0.44);
  mb.box(steel, (L - 0.6) / 2, 1.98, D * 0.22, 0.24, 3.5, D * 0.44);
  mb.box(glass, 0, 1.98, D * 0.02, L - 0.9, 3.4, 0.12);

  // Trackside viewing balcony glass balustrades + cafe tables
  mb.box(railGlass, 0, 0.72, -D * 0.48, L - 0.2, 0.92, 0.05);
  mb.box(steel, 0, 1.2, -D * 0.48, L - 0.1, 0.06, 0.09);
  mb.box(railGlass, -L * 0.49, 0.72, -D * 0.23, 0.05, 0.92, D * 0.5);
  mb.box(railGlass, L * 0.49, 0.72, -D * 0.23, 0.05, 0.92, D * 0.5);
  mb.box(steel, -L * 0.49, 1.2, -D * 0.23, 0.09, 0.06, D * 0.52);
  mb.box(steel, L * 0.49, 1.2, -D * 0.23, 0.09, 0.06, D * 0.52);

  for (let i = 0; i < 4; i++) {
    const tx = ((i + 0.5) / 4 - 0.5) * (L - 4.0);
    const tz = -D * 0.22;
    mb.box(steel, tx, 0.64, tz, 0.1, 0.68, 0.1);
    mb.box(linen, tx, 0.99, tz, 1.0, 0.06, 1.0);
  }

  // Overhanging VIP roof canopy & slender columns
  mb.box(canopy, 0, 3.92, -0.25, L + 1.4, 0.22, D + 1.4);
  mb.box(roofCap, 0, 4.08, -0.25, L + 1.0, 0.1, D + 1.0);
  for (let i = 0; i < nCols; i++) {
    const cx = (i / (nCols - 1) - 0.5) * (L - 0.8);
    mb.box(steel, cx, 2.02, -D * 0.46, 0.16, 3.65, 0.16);
    mb.box(steel, cx, 1.98, D * 0.01, 0.11, 3.45, 0.16);
  }

  mb.flush();
  scene.add(group);
}

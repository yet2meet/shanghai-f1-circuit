import * as THREE from 'three';
import { TIER, tint } from '../../engine/palette.js';
import { groundDetail } from '../../engine/textures.js';
import { std } from '../../engine/util.js';
import { safeMerge } from '../../kits/geo-kit.js';
import { buildGrandstands } from '../../kits/grandstand-kit.js';
import {
  applyArcCurve,
  applyStandLayoutMeta,
  buildGateIndex,
  buildHospitalityStand,
  polygonFrame,
  STAND_TIER_COLORS,
} from '../../kits/stand-catalog-kit.js';
import catalog from './stands-catalog.json';
import layout from './stand-layout.json';

export const GATES = buildGateIndex(catalog.event.gates);

const COLORS = {
  ...STAND_TIER_COLORS,
  vip: TIER.vip,
  grass: TIER.grass,
};

const CATALOG_BY_CODE = new Map(catalog.stands.map(s => [s.code, s]));

function zoneSpec(zone, color, isGA = false) {
  const hasPrice = zone.price != null;
  if (isGA) {
    return {
      name: zone.name,
      nameEn: zone.name,
      color,
      price: zone.price,
      day: { fri: 90, sat: 160, sun: 210 },
      tag: '2026 官价',
      tagEn: '2026 official',
      note: '2026 Park Pass 4 日套票（单日 周四 A$45 / 周五 A$90 / 周六 A$160 / 周日 A$210）',
      noteEn: '2026 Park Pass 4-Day (Single-day: Thu A$45 / Fri A$90 / Sat A$160 / Sun A$210)',
    };
  }
  return {
    name: zone.name,
    nameEn: zone.name,
    color,
    price: zone.price ?? null,
    tag: hasPrice ? '2026 官价' : '未公布',
    tagEn: hasPrice ? '2026 official' : 'Not published',
    note: hasPrice
      ? '2026 澳大利亚大奖赛 4 日套票（AUD）'
      : '2026 高级顶棚分区（未单独公开挂牌价）',
    noteEn: hasPrice
      ? '2026 Australian GP 4-day pass (AUD)'
      : '2026 Premium covered tier (standalone price not published)',
  };
}

function makeSeatSpec(item) {
  const cat = CATALOG_BY_CODE.get(item.code);
  const color = COLORS[cat.color] ?? COLORS.blue;
  const spec = {
    id: `AU-${item.code}`,
    code: item.code,
    name: cat.name,
    nameEn: cat.nameEn,
    type: 'seats',
    schematic: true,
    rowDepth: item.code === 'WEB' ? 0.85 : 0.70,
    seatPitch: item.code === 'WEB' ? 0.55 : ['BRA', 'HIL'].includes(item.code) ? 0.52 : item.code === 'PRO' ? 0.51 : 0.50,
    polygon: item.polygon,
    color,
    viewAt: item.target,
    covered: Boolean(item.covered),
    bench: Boolean(item.bench),
    gate: cat.gateZh,
    gateEn: cat.gate,
    turns: cat.turns,
    turnsEn: cat.turnsEn,
    desc: cat.desc,
    descEn: cat.descEn,
  };
  if (item.overviewEye) spec.overviewEye = item.overviewEye;
  if (item.seatingEye) spec.seatingEye = item.seatingEye;
  if (item.blockMaxDist) spec.blockMaxDist = item.blockMaxDist;

  if (cat.zones.length > 1) {
    const stdZone = zoneSpec(cat.zones[0], color);
    const premZone = zoneSpec(cat.zones[1], tint(color, 0.09));
    spec.family = item.code;
    spec.familyId = `AU-${item.code}`;
    spec.familyCode = item.code;
    spec.familyLabel = [cat.name, cat.nameEn];
    spec.familyTurns = [cat.turns, cat.turnsEn];
    spec.familyZones = { std: stdZone, prem: premZone };
    spec.section = 'std';
    spec.zones = { g: stdZone };
    spec.fractionalSubsectionDepth = true;
    spec.subsectionBounds = [
      { name: 'std', along: [0, 1], depth: [0, 0.52], zoneByName: true },
      { name: 'prem', along: [0, 1], depth: [0.52, 1], zoneByName: true },
    ];
  } else {
    spec.zones = { g: zoneSpec(cat.zones[0], color) };
  }

  return applyArcCurve(spec, item, { buildCurvePlan: true });
}

/** Return the 17 reserved grandstand specs (type: 'seats') for buildGrandstands. */
export function standPlans(track, map) {
  void track;
  void map;
  return layout.filter(item => item.type === 'seats').map(makeSeatSpec);
}

function buildPaddockClub(scene, item) {
  const cat = CATALOG_BY_CODE.get(item.code);
  const color = TIER.vip;
  const spec = {
    id: `AU-${item.code}`,
    code: item.code,
    name: cat.name,
    nameEn: cat.nameEn,
    type: 'hospitality',
    schematic: true,
    color,
    covered: true,
    gate: cat.gateZh,
    gateEn: cat.gate,
    turns: cat.turns,
    turnsEn: cat.turnsEn,
    desc: cat.desc,
    descEn: cat.descEn,
    zones: {
      p: {
        name: cat.zones[0].name,
        nameEn: cat.zones[0].name,
        color,
        price: null,
        tag: '官方预订',
        tagEn: 'Official hospitality',
        note: '位于维修楼车房上层，2026 公开挂牌价未列入常规看台价目表',
        noteEn: 'Upper level above pit garages; standalone 2026 AUD tariff not published in standard list',
      },
    },
  };
  if (item.overviewEye) spec.overviewEye = item.overviewEye;
  return buildHospitalityStand(scene, {
    spec,
    polygon: item.polygon,
    target: item.target,
    baseY: item.baseY ?? 5.5,
    height: item.height ?? 5.0,
  });
}

function buildParkPassGA(scene, item) {
  const cat = CATALOG_BY_CODE.get(item.code);
  const color = TIER.grass;
  const { world, center, front, f, axis, L, D, H } = polygonFrame(item.polygon, item.target, 0, 2.6);
  const spec = {
    id: `AU-${item.code}`,
    code: item.code,
    name: cat.name,
    nameEn: cat.nameEn,
    type: 'grass',
    schematic: true,
    color,
    covered: false,
    gate: cat.gateZh,
    gateEn: cat.gate,
    turns: cat.turns,
    turnsEn: cat.turnsEn,
    desc: cat.desc,
    descEn: cat.descEn,
    zones: { g: zoneSpec(cat.zones[0], color, true) },
  };

  const group = new THREE.Group();
  group.name = 'melbourne-ga-mound';
  const moundGroup = new THREE.Group();
  const up = new THREE.Vector3(0, 1, 0);
  const outward = f.clone().negate(); // points from trackside front toe toward park rear
  moundGroup.position.set(center.x, 0, center.z);
  moundGroup.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(axis, up, outward));
  group.add(moundGroup);

  const halfL = L * 0.5 + 4.5;
  const halfD = D * 0.5 + 4.5;
  const smoothstep = THREE.MathUtils.smoothstep;
  const heightAt = (lx, lz) => {
    const u = lx / halfL;
    const v = lz / halfD;
    const wobble = 0.06 * Math.sin(u * 4.2 + 0.7) + 0.05 * Math.cos(v * 3.6 - 0.4);
    const r2 = (u / (1 + wobble)) ** 2 + (v / (1 - wobble * 0.8)) ** 2;
    const w = 1 - smoothstep(r2, 0.35, 1.0);
    const slope = 0.55 + 0.45 * smoothstep(v, -0.85, 0.45);
    const ripple = 0.12 * Math.sin(lx * 0.14) * Math.cos(lz * 0.18);
    return Math.max(0.03, w * (2.25 * slope + ripple));
  };

  const geo = new THREE.PlaneGeometry(L + 10, D + 10, 32, 18).rotateX(-Math.PI / 2);
  const posAttr = geo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const baseCol = new THREE.Color('#5e8f48');
  const peakCol = new THREE.Color('#7aa95c');
  const trailCol = new THREE.Color('#8f8b67');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const lx = posAttr.getX(i);
    const lz = posAttr.getZ(i);
    const y = heightAt(lx, lz);
    posAttr.setY(i, y);
    const elev = smoothstep(y, 0.05, 2.25);
    tmpCol.copy(baseCol).lerp(peakCol, elev);
    const rearTrail = Math.exp(-(((lz - D * 0.36) / 1.8) ** 2)) * (1 - smoothstep(Math.abs(lx) / (L * 0.48), 0.75, 1.0));
    tmpCol.lerp(trailCol, rearTrail * 0.28);
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const moundMat = groundDetail(
    std('#ffffff', { vertexColors: true, roughness: 0.95 }, 0.16),
    'grass',
    { size: 3.6, k: 0.34 },
  );
  const mound = new THREE.Mesh(geo, moundMat);
  mound.castShadow = mound.receiveShadow = true;
  moundGroup.add(mound);

  // Low subtle front-edge-only timber/dark-steel park spectator rail (sides & rear open to park)
  const frontZ = -D * 0.5 - 1.0;
  const railLeft = -L * 0.5 + 2.0;
  const railRight = L * 0.5 - 2.0;
  const postMat = std('#4c5258', { metalness: 0.35, roughness: 0.62 }, 0.18);
  const timberMat = std('#8a7054', { roughness: 0.85 }, 0.18);
  const propParts = { post: [], timber: [] };
  const railSpan = railRight - railLeft;
  if (railSpan > 2) {
    const yMid = heightAt(0, frontZ);
    propParts.timber.push(new THREE.BoxGeometry(railSpan, 0.07, 0.08).translate(0, yMid + 0.92, frontZ));
    propParts.post.push(new THREE.BoxGeometry(railSpan, 0.04, 0.05).translate(0, yMid + 0.50, frontZ));
    const posts = Math.max(2, Math.ceil(railSpan / 4.2));
    for (let i = 0; i <= posts; i++) {
      const px = THREE.MathUtils.lerp(railLeft, railRight, i / posts);
      const py = heightAt(px, frontZ);
      propParts.post.push(new THREE.BoxGeometry(0.07, 0.95, 0.07).translate(px, py + 0.475, frontZ));
    }
  }

  // Two low wooden park benches near upper path
  for (const bx of [-L * 0.22, L * 0.24]) {
    const bz = D * 0.24;
    const by = heightAt(bx, bz);
    propParts.timber.push(new THREE.BoxGeometry(2.6, 0.10, 0.55).translate(bx, by + 0.42, bz));
    propParts.post.push(
      new THREE.BoxGeometry(0.10, 0.42, 0.45).translate(bx - 1.0, by + 0.21, bz),
      new THREE.BoxGeometry(0.10, 0.42, 0.45).translate(bx + 1.0, by + 0.21, bz),
    );
  }
  if (propParts.post.length) {
    const postMesh = new THREE.Mesh(safeMerge(propParts.post, { dispose: true }), postMat);
    postMesh.castShadow = postMesh.receiveShadow = true;
    moundGroup.add(postMesh);
  }
  if (propParts.timber.length) {
    const timberMesh = new THREE.Mesh(safeMerge(propParts.timber, { dispose: true }), timberMat);
    timberMesh.castShadow = timberMesh.receiveShadow = true;
    moundGroup.add(timberMesh);
  }

  // Natural lawn blankets resting flush on the grassy slope
  const blanketColors = ['#c44d42', '#3e6b89', '#d4a84f', '#e5dfd1', '#4d7c5d', '#b86843'];
  const blankets = [
    [-L * 0.34, -D * 0.14, 0.18],
    [-L * 0.16, D * 0.06, -0.22],
    [0.0, -D * 0.20, 0.08],
    [L * 0.14, D * 0.04, 0.28],
    [L * 0.32, -D * 0.10, -0.15],
    [-L * 0.05, D * 0.14, 0.12],
  ];
  blankets.forEach(([bx, bz, yaw], idx) => {
    const by = heightAt(bx, bz);
    const dyDx = (heightAt(bx + 0.5, bz) - heightAt(bx - 0.5, bz));
    const dyDz = (heightAt(bx, bz + 0.5) - heightAt(bx, bz - 0.5));
    const mat = std(blanketColors[idx % blanketColors.length], { roughness: 0.92 }, 0.20);
    const m = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.045, 1.5), mat);
    m.position.set(bx, by + 0.03, bz);
    m.rotation.set(-Math.atan(dyDz), yaw, Math.atan(dyDx));
    m.receiveShadow = true;
    moundGroup.add(m);
  });

  scene.add(group);

  const shape = new THREE.Shape();
  world.forEach((p, i) => (i ? shape.lineTo(p.x, -p.z) : shape.moveTo(p.x, -p.z)));
  shape.closePath();
  const hitGeo = new THREE.ExtrudeGeometry(shape, { depth: 8, bevelEnabled: false }).rotateX(-Math.PI / 2);
  const hit = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
  hit.userData.standId = spec.id;
  scene.add(hit);

  return {
    stand: {
      spec,
      center,
      labelPos: center.clone().setY(7),
      radius: Math.max(L, D) / 2 + 12,
      L, D, H, f,
      parts: [{ front, f, L, D, H, noLimits: true }],
    },
    hitbox: hit,
  };
}

/** Build all 17 reserved grandstands plus Paddock Club (PAD) and Park Pass GA (GA). */
export function buildMelbourneStands(scene, track, map) {
  const seatSpecs = standPlans(track, map);
  const specById = new Map(seatSpecs.map(s => [s.id, s]));
  const { stands: seatStands, hitboxes } = buildGrandstands(scene, track, seatSpecs);

  for (const s of seatStands) {
    const src = specById.get(s.spec.id);
    if (!src) continue;
    applyStandLayoutMeta(s, {
      covered: src.covered,
      bench: src.bench,
      overviewEye: src.overviewEye,
      seatingEye: src.seatingEye,
      roofBottom: src.roofBottom,
      copyRoofBottom: false,
      blockMaxDist: src.blockMaxDist,
      zoneOrder: (s.spec.zones?.std && s.spec.zones?.prem) ? ['std', 'prem'] : null,
    });
  }

  const standByCode = new Map(seatStands.map(s => [s.spec.code, s]));
  const padItem = layout.find(item => item.code === 'PAD');
  if (padItem) {
    const { stand, hitbox } = buildPaddockClub(scene, padItem);
    standByCode.set('PAD', stand);
    hitboxes.push(hitbox);
  }
  const gaItem = layout.find(item => item.code === 'GA');
  if (gaItem) {
    const { stand, hitbox } = buildParkPassGA(scene, gaItem);
    standByCode.set('GA', stand);
    hitboxes.push(hitbox);
  }

  const stands = layout.map(item => standByCode.get(item.code)).filter(Boolean);
  return { stands, hitboxes };
}

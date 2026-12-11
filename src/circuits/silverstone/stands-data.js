// 2025 赛事图可对应到的 OSM 看台轮廓；平面尺寸及朝向按轮廓投影估计。
// 排数、座位、出入口及高度仍为示意；同名轮廓不等同于官方票区划分。
import * as THREE from 'three';
import { Color } from 'three';
import { TIER, tint } from '../../engine/palette.js';
import { std } from '../../engine/util.js';
import { meshBatch } from '../../kits/mesh-kit.js';
import { loadCircuitJson } from '../../engine/circuit-data.js';
import { buildGrandstands } from '../../kits/grandstand-kit.js';
import { buildHospitalityStand } from '../../kits/stand-catalog-kit.js';

const osm = await loadCircuitJson('gb', 'osm-data.json');

// 两条边各取连续的测绘点。Landostand A 后缘保留四个退台区段。
const outlines = {
  'Landostand A': [[10, 11, 12, 13, 0], [8, 7, 5, 3, 1]],
  'Club Corner': [[6, 7, 8, 9, 10, 11], [5, 4, 3, 2, 1, 0]],
  'Woodcote A': [[3, 2, 1], [4, 5, 0]],
  'Luffield': [[1, 2, 3, 4, 5], [0, 8, 7, 6]],
  'International Paddock': [[0, 6, 5], [1, 2, 3, 4]],
};
const steppedRear = {
  'Landostand A': [[8, 7], [6, 5], [4, 3], [2, 1]],
};

const familyCodes = { Landostand: 'LS', Copse: 'CO', Abbey: 'AB', Village: 'VI', Woodcote: 'WO', Stirling: 'ST', 'Hamilton Straight': 'HS' };

const names = new Set([
  'Hamilton Straight A', 'Farm Curve', 'The View', 'Abbey', 'International Paddock',
  'Luffield Corner', 'Becketts', 'Chapel', 'Village B', 'Woodcote A',
  'National Pit Straight', 'Luffield', 'Woodcote B', 'Copse A', 'Copse B',
  'Copse C', 'Copse D', 'Stirling A', 'Stirling B', 'Village A', 'Vale', 'Club A', 'Club B',
  'Stowe A', 'Stowe B', 'Stowe C',
]);
// 覆盖状态参考银石官网 2026 看台 FAQ；是否与 2025 完全一致仍需照片复核。
const covered2026 = new Set(['Abbey B', 'Village B', 'Luffield Corner', 'Luffield', 'Woodcote A', 'Woodcote B', 'Stirling B', 'Copse A', 'Copse B', 'Copse C', 'Becketts', 'Club Corner', 'Hamilton Straight A', 'Hamilton Straight B']);

// 预览识别色按看台名称固定，各分区以同色系明度区分。
const standColors = {
  'Hamilton Straight': TIER.premier,
  'Farm Curve': TIER.grass,
  'The View': TIER.blue,
  'Abbey': tint(TIER.blue, -0.04),
  'The Loop': TIER.blue,
  'International Paddock': tint(TIER.premier, 0.04),
  'Luffield Corner': TIER.gold,
  'Becketts': TIER.teal,
  'Chapel': TIER.grass,
  'Village': tint(TIER.teal, -0.04),
  'Woodcote': TIER.gold,
  'National Pits Straight': TIER.blue,
  'Luffield': tint(TIER.gold, -0.05),
  'Copse': tint(TIER.blue, 0.04),
  'Stirling': tint(TIER.teal, 0.04),
  'Vale': TIER.teal,
  'Club A': tint(TIER.blue, -0.05),
  'Club Corner': tint(TIER.gold, 0.04),
  'Landostand': TIER.teal,
};
const sectionLightness = { A: 0, B: 0.047, C: 0.094, D: 0.141 };

const standNamesZh = {
  'Hamilton Straight': '汉密尔顿直道',
  'Farm Curve': '农场弯',
  'The View': '全景',
  Abbey: '修道院弯',
  'The Loop': '回环弯',
  'International Paddock': '国际围场',
  'Luffield Corner': '拉菲尔德弯角',
  Luffield: '拉菲尔德',
  Becketts: '贝克茨',
  Chapel: '教堂弯',
  Village: '村落弯',
  Woodcote: '伍德科特',
  'National Pits Straight': '老维修直道',
  Copse: '科普斯',
  Stirling: '斯特林',
  Vale: '山谷弯',
  'Club A': '俱乐部 A',
  'Club Corner': '俱乐部弯角',
  Landostand: '兰多',
};

const standLocations = {
  'Farm Curve': ['2–3 号弯外侧', 'Outside Turns 2–3'],
  'The View': ['1 号弯外侧 · 2 号弯内侧', 'Outside Turn 1 · Inside Turn 2'],
  'The Loop': ['4 号弯（The Loop）外侧', 'Outside Turn 4 (The Loop)'],
  'International Paddock': ['1–2 号弯内侧', 'Inside Turns 1–2'],
  'Luffield Corner': ['7 号弯入口', 'Turn 7 entry'],
  'Luffield': ['7 号弯外侧', 'Outside Turn 7'],
  'National Pits Straight': ['8–9 号弯老维修直道', 'National Pit Straight (Turns 8–9)'],
  'Becketts': ['11–13 号弯外侧', 'Outside Turns 11–13'],
  'Chapel': ['14 号弯外侧', 'Outside Turn 14'],
  'Vale': ['16 号弯', 'Turn 16'],
  'Club A': ['17 号弯', 'Turn 17'],
  'Club Corner': ['17–18 号弯', 'Turns 17–18'],
};
const familyLocations = {
  'Hamilton Straight': ['起终点直道 · 正对维修区', 'Start/finish straight · opposite pits'],
  Abbey: ['1 号弯 · A / B 区', 'Turn 1 · Sections A–B'],
  Village: ['3–4 号弯 · A / B 区', 'Turns 3–4 · Sections A–B'],
  Woodcote: ['8 号弯 · A / B 区', 'Turn 8 · Sections A–B'],
  Stirling: ['9 号弯入口 · A / B 区', 'Turn 9 entry · Sections A–B'],
  Copse: ['9 号弯 · A–D 区', 'Turn 9 · Sections A–D'],
  Landostand: ['15 号弯（Stowe）· A–D 区', 'Turn 15 (Stowe) · Sections A–D'],
};

// 官方图标出分区，未提供测量边界。沿比赛方向按相对比例分割作预览。
function splitAlongTrack(item, track, ratio = 0.5) {
  const p = item.p, center = p.reduce((a, v) => [a[0] + v[0] / p.length, a[1] + v[1] / p.length], [0, 0]);
  let axis = [1, 0], max = 0;
  p.forEach((a, i) => { const b = p[(i + 1) % p.length], d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(...d); if (l > max) { max = l; axis = d.map(v => v / l); } });
  const tangent = track.tan[track.nearest(center[0], -center[1])];
  if (axis[0] * tangent.x - axis[1] * tangent.z < 0) axis = axis.map(v => -v);
  const project = (q) => q[0] * axis[0] + q[1] * axis[1];
  const values = p.map(project), low = Math.min(...values), cut = low + (Math.max(...values) - low) * ratio;
  const half = (lower) => {
    const result = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], va = project(a), vb = project(b);
      const ia = lower ? va <= cut : va >= cut, ib = lower ? vb <= cut : vb >= cut;
      if (ia) result.push(a);
      if (ia !== ib) { const t = (cut - va) / (vb - va); result.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return result;
  };
  return [half(true), half(false)];
}

const MAX_ROWS = { 'Hamilton Straight': 18, Woodcote: 19, 'Club Corner': 20 };

export function silverstoneStandSpecs(track) {
  const sources = [...osm.stands, ...osm.buildings].filter(s => names.has(s.name));
  // 2025 图 37 在弯心外，38 和 39 排在出弯侧。保持原有页面顺序和 ID。
  const exitStand = sources.find(s => s.name === 'Stowe C');
  const [landostandC, landostandD] = splitAlongTrack(exitStand, track, 0.69);
  const items = sources.flatMap((item) => {
    if (item.name === 'Abbey') {
      const labels = ['Abbey A', 'Abbey B'];
      return splitAlongTrack(item, track).map((p, i) => ({ ...item, name: labels[i], p, divided: true }));
    }
    if (item.name === 'Stowe B') return [
      { ...item, name: 'Landostand B', renamed: true },
      { ...exitStand, name: 'Landostand C', p: landostandC, divided: true },
    ];
    if (item === exitStand) return [{ ...item, name: 'Landostand D', p: landostandD, divided: true }];
    const aliases = { 'Stowe A': 'Landostand A', 'Club B': 'Club Corner', 'National Pit Straight': 'National Pits Straight' };
    return [{ ...item, name: aliases[item.name] || item.name, renamed: !!aliases[item.name] }];
  });
  const hsIndex = items.findIndex((it) => it.name === 'Hamilton Straight A');
  if (hsIndex >= 0) {
    items.splice(hsIndex + 1, 0, {
      id: 'gb-hs-b',
      name: 'Hamilton Straight B',
      p: [[-352.51, -147.44], [-307.4, -89.35], [-319.25, -80.15], [-364.36, -138.25]],
      tags: {},
    });
  }
  const abbeyIndex = items.findIndex((it) => it.name === 'Abbey B');
  items.splice(abbeyIndex >= 0 ? abbeyIndex + 1 : items.length, 0, {
    id: 'gb-loop',
    name: 'The Loop',
    p: [[284, 2], [336, 2], [336, -12], [284, -12]],
    tags: {},
  });
  return items.map((item, index) => {
    const match = item.name.match(/^(Landostand|Copse|Abbey|Village|Woodcote|Stirling|Hamilton Straight) ([A-D])$/);
    const baseKey = match ? match[1] : item.name;
    const familyCode = match ? familyCodes[baseKey] : undefined;
    const zhBase = standNamesZh[baseKey] ?? baseKey;
    const color = standColors[baseKey];
    const zoneColor = match ? `#${new Color(color).offsetHSL(0, 0, sectionLightness[match[2]]).getHexString()}` : color;
    const [turns, turnsEn] = standLocations[item.name] ?? familyLocations[match?.[1]] ?? [item.name, item.name];
    return {
      id: `GB${index}`, sourceId: item.id, code: String(index + 1),
      name: match ? `${zhBase} ${match[2]} 看台` : baseKey === 'Club A' ? '俱乐部 A 看台' : `${zhBase}看台`,
      nameEn: baseKey === 'Landostand' ? item.name : `${item.name} Grandstand`,
      family: match ? match[1] : null, section: match ? match[2] : null,
      familyCode, familyId: familyCode ? `GB-${familyCode}` : undefined,
      familyLabel: match ? [`${zhBase}看台`, baseKey === 'Landostand' ? 'Landostand' : `${baseKey} Grandstand`] : undefined,
      familyTurns: match ? familyLocations[match[1]] : undefined,
      groupedDesc: '按看台汇总相邻分区。位置、分段与座位均为示意。',
      groupedDescEn: 'Adjacent sections are grouped into one grandstand. Layout and seating are illustrative.',
      type: 'seats', schematic: true, color,
      maxRows: MAX_ROWS[baseKey],
      seatPitch: baseKey === 'Landostand' ? 0.49 : undefined,
      covered: covered2026.has(item.name),
      roofDirection: item.tags['roof:direction'],
      curveOutline: outlines[item.name], rearBays: steppedRear[item.name], keepCameraLimits: true,
      turns, turnsEn,
      gate: '待核实', gateEn: 'Unverified',
      desc: `以 OSM 看台轮廓定位。${item.divided ? '相邻分区的边界按赛事场地图估算。' : item.renamed ? '名称参考赛事场地图。' : ''}${covered2026.has(item.name) ? '顶棚参考其他年份的官网资料，比赛当年状态待核。' : ''}模型外形、排数、座号和出入口均为示意。`,
      descEn: `Located from an OSM footprint. ${item.divided ? 'Section boundaries are estimated using the event map. ' : item.renamed ? 'The name follows the event map. ' : ''}${covered2026.has(item.name) ? 'The roof follows official information from another year; its event-year status needs verification. ' : ''}Shape, rows, seat numbers and entrances are schematic.`,
      zones: { g: { name: '模型座席', nameEn: 'Model seating', color: zoneColor, price: null, note: '排号、座号为模型计数', noteEn: 'Rows and seats are model numbers', tag: '示意', tagEn: 'Schematic' } },
      polygon: item.p,
    };
  });
}

export function buildSilverstoneStands(scene, track, specs = silverstoneStandSpecs(track)) {
  const { stands, hitboxes } = buildGrandstands(scene, track, specs);

  const pad = buildHospitalityStand(scene, {
    spec: {
      id: 'GB-PAD', code: 'PAD', name: 'F1 围场俱乐部', nameEn: 'Formula 1 Paddock Club',
      type: 'club', color: TIER.vip, covered: true, schematic: true,
      turns: '汉密尔顿直道内侧 · 银石翼楼上层', turnsEn: 'Inside Hamilton Straight · Silverstone Wing upper level',
      gate: 'Paddock Club 贵宾入口', gateEn: 'Paddock Club Entrance',
      desc: '位于银石翼楼（Silverstone Wing）车房上层的 F1 围场俱乐部贵宾区，俯瞰汉密尔顿直道发车格与维修区作业；银石实行官方渠道动态/套票预订。',
      descEn: 'Formula 1 Paddock Club hospitality atop the Silverstone Wing overlooking the Hamilton Straight grid and pit lane; booked through official channels.',
      zones: { p: { name: '围场俱乐部', nameEn: 'Paddock Club', color: TIER.vip, price: null } },
    },
    polygon: osm.wing.p,
    target: [-390, -235],
    baseY: 7.5,
    height: 5.5,
  });
  stands.push({ ...pad.stand, blocks: [], seats: [] });
  hitboxes.push(pad.hitbox);

  const ga = buildHospitalityStand(scene, {
    spec: {
      id: 'GB-GA', code: 'GA', name: '自由草地观赛区', nameEn: 'General Admission',
      type: 'grass', color: TIER.grass, covered: false, schematic: true,
      turns: 'Hangar 直道及赛道外侧草坡', turnsEn: 'Hangar Straight & perimeter grass banks',
      gate: '主入口 / 园区自由通行', gateEn: 'Main Gate / Circuit General Admission',
      desc: '银石赛道自由观赛区（General Admission），不对号入座，可在 Hangar 直道、Maggotts–Becketts 等外围草坡区自由选位观赛。位置与范围为示意。',
      descEn: 'General Admission unreserved viewing along perimeter grass banks including Hangar Straight and Maggotts–Becketts. Location and extent are illustrative.',
      zones: { g: { name: '自由草地观赛区', nameEn: 'General Admission', color: TIER.grass, price: null } },
    },
    polygon: [[119.56, -690.48], [38.98, -815.57], [59.59, -829.72], [141.1, -703.18]],
    target: [59.4, -740.4],
    baseY: 0,
    height: 3.5,
    beforeHitbox: (frame) => addSilverstoneGaBank(scene, frame),
  });
  stands.push({ ...ga.stand, blocks: [], seats: [] });
  hitboxes.push(ga.hitbox);

  return { stands, hitboxes };
}

function addSilverstoneGaBank(scene, { center, f, L, D }) {
  const up = new THREE.Vector3(0, 1, 0);
  const rear = f.clone().negate();
  const right = new THREE.Vector3().crossVectors(up, rear).normalize();

  const group = new THREE.Group();
  group.name = 'silverstone-ga-bank';
  group.position.set(center.x, 0, center.z);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, rear));

  const timber = std('#7c5c3e', { roughness: 0.85 }, 0.30);
  const steel = std('#5c6370', { roughness: 0.55, metalness: 0.4 }, 0.28);
  const mb = meshBatch(group);

  // Trackside viewing fence/rail along front
  mb.box(timber, 0, 1.02, -D * 0.47, L - 4, 0.08, 0.1);
  mb.box(timber, 0, 0.56, -D * 0.47, L - 4, 0.06, 0.08);
  const nPosts = Math.max(8, Math.round(L / 10));
  for (let i = 0; i <= nPosts; i++) {
    const px = (i / nPosts - 0.5) * (L - 5);
    mb.box(steel, px, 0.54, -D * 0.47, 0.1, 1.08, 0.1);
  }

  // Park viewing benches
  const nBenches = 8;
  for (let i = 0; i < nBenches; i++) {
    const bx = ((i + 0.5) / nBenches - 0.5) * (L - 12);
    mb.box(timber, bx, 0.46, -D * 0.14, 2.4, 0.08, 0.55);
    mb.box(timber, bx, 0.78, -D * 0.14 + 0.24, 2.4, 0.34, 0.07);
    mb.box(steel, bx - 0.9, 0.23, -D * 0.14, 0.09, 0.46, 0.48);
    mb.box(steel, bx + 0.9, 0.23, -D * 0.14, 0.09, 0.46, 0.48);
  }

  mb.flush();
  scene.add(group);
}
